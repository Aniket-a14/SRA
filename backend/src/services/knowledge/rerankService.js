/**
 * Deterministic Reciprocal Rank Fusion (RRF) Reranker with Quality Prior.
 * Combines dense pgvector cosine similarity ranks with sparse Postgres tsvector lexical
 * ranks and merges item metadata without external API calls.
 */

const RRF_K = 60;
// Calibrated strictly below the top RRF rank-1 -> rank-2 step (1/61 - 1/62 = ~0.000264)
// so quality acts as a gentle prior / tie-breaker rather than overriding relevance rank.
const MAX_QUALITY_BOOST = 0.0002;

/**
 * Normalize qualityScore into [0, 1], accepting both 0..1 floats and 0..100 percentages.
 * Negative, NaN, or non-numeric scores clamp to 0.
 */
export function normalizeQualityScore(raw) {
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return 0;
    const scaled = raw > 1 ? raw / 100 : raw;
    return Math.min(1, Math.max(0, scaled));
}

function mergeCandidateMetadata(existing, incoming) {
    if (!existing) return { ...incoming };
    const merged = { ...existing };
    for (const [key, value] of Object.entries(incoming || {})) {
        if (value !== undefined && value !== null && (merged[key] === undefined || merged[key] === null)) {
            merged[key] = value;
        }
    }
    if (typeof incoming?.lexicalRank === 'number' && Number.isFinite(incoming.lexicalRank)) {
        merged.lexicalRank = Math.max(
            typeof merged.lexicalRank === 'number' && Number.isFinite(merged.lexicalRank) ? merged.lexicalRank : -Infinity,
            incoming.lexicalRank
        );
    }
    if (typeof incoming?.similarity === 'number' && Number.isFinite(incoming.similarity)) {
        merged.similarity = Math.max(
            typeof merged.similarity === 'number' && Number.isFinite(merged.similarity) ? merged.similarity : -Infinity,
            incoming.similarity
        );
    }
    const existingQ = normalizeQualityScore(merged.qualityScore);
    const incomingQ = normalizeQualityScore(incoming?.qualityScore);
    if (incomingQ > existingQ) {
        merged.qualityScore = incoming.qualityScore;
    }
    return merged;
}

/**
 * Calculates Reciprocal Rank Fusion scores across dense and sparse ranked lists.
 * @param {Array<{id: string, similarity?: number, lexicalRank?: number, qualityScore?: number}>} denseList
 * @param {Array<{id: string, similarity?: number, lexicalRank?: number, qualityScore?: number}>} sparseList
 */
export function reciprocalRankFusion(denseList = [], sparseList = [], weights = { dense: 1.0, sparse: 0.8 }) {
    const scores = new Map();
    const itemMap = new Map();
    const denseWeight = typeof weights?.dense === 'number' && Number.isFinite(weights.dense) ? weights.dense : 1.0;
    const sparseWeight = typeof weights?.sparse === 'number' && Number.isFinite(weights.sparse) ? weights.sparse : 0.8;

    denseList.forEach((item, rank) => {
        if (!item?.id) return;
        itemMap.set(item.id, mergeCandidateMetadata(itemMap.get(item.id), item));
        const currentScore = scores.get(item.id) || 0;
        scores.set(item.id, currentScore + denseWeight / (RRF_K + rank + 1));
    });

    sparseList.forEach((item, rank) => {
        if (!item?.id) return;
        itemMap.set(item.id, mergeCandidateMetadata(itemMap.get(item.id), item));
        const currentScore = scores.get(item.id) || 0;
        scores.set(item.id, currentScore + sparseWeight / (RRF_K + rank + 1));
    });

    const results = [];
    scores.forEach((rrfScore, id) => {
        const item = itemMap.get(id);
        const normalizedQuality = normalizeQualityScore(item.qualityScore);
        const qualityBoost = normalizedQuality * MAX_QUALITY_BOOST;
        results.push({
            ...item,
            normalizedQualityScore: normalizedQuality,
            finalScore: rrfScore + qualityBoost,
        });
    });

    return results.sort((a, b) => {
        if (b.finalScore !== a.finalScore) return b.finalScore - a.finalScore;
        const simDiff = (b.similarity ?? 0) - (a.similarity ?? 0);
        if (simDiff !== 0) return simDiff;
        return String(a.id).localeCompare(String(b.id));
    });
}

/**
 * Optional two-stage listwise reranker over top hybrid RRF candidates.
 * Strictly feature-flagged (`ENABLE_LLM_RERANKER=true`) and falls back deterministically
 * to the calibrated RRF ordering whenever disabled, mocked, timed out, or unconfigured.
 */
export async function rerankWithModelOrFallback(queryText, candidates = [], options = {}) {
    const {
        limit = 5,
        timeoutMs = 2500,
        enabled = process.env.ENABLE_LLM_RERANKER === 'true'
    } = options;

    if (!Array.isArray(candidates) || candidates.length === 0) return [];
    const safeLimit = Math.max(1, Number(limit) || 5);
    if (!enabled || process.env.MOCK_AI === 'true' || candidates.length <= 2) {
        return candidates.slice(0, safeLimit);
    }

    try {
        const [{ BaseAgent }, { getUtilityModel }] = await Promise.all([
            import('../../agents/BaseAgent.js'),
            import('../../config/models.js')
        ]);
        const apiKey = process.env.GEMINI_API_KEY?.trim();
        if (!apiKey) return candidates.slice(0, safeLimit);

        const pool = candidates.slice(0, 15);
        const prompt = [
            'Rank these candidate SRS knowledge snippets by relevance to the query.',
            'Return strictly JSON: {"orderedIds":["id1","id2",...]} containing only IDs from the list.',
            `Query: ${String(queryText || '').slice(0, 400)}`,
            'Candidates:',
            ...pool.map((c) => {
                const snippet = (typeof c.chunkText === 'string' && c.chunkText.trim())
                    ? c.chunkText.slice(0, 260)
                    : JSON.stringify(c.content ?? '').slice(0, 260);
                return `- [${c.id}] (${c.type}) ${snippet}`;
            })
        ].join('\n');

        const agent = new BaseAgent('RAG Reranker', {
            provider: 'GEMINI',
            apiKey,
            modelName: getUtilityModel()
        });

        const rerankResult = await Promise.race([
            agent.callLLM(prompt, 0.0, true),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Reranker timeout')), timeoutMs))
        ]);

        const orderedIds = Array.isArray(rerankResult?.orderedIds) ? rerankResult.orderedIds : [];
        if (orderedIds.length === 0) return candidates.slice(0, safeLimit);

        const byId = new Map(pool.map(c => [String(c.id), c]));
        const seen = new Set();
        const reordered = [];

        for (const id of orderedIds) {
            const key = String(id);
            const item = byId.get(key);
            if (item && !seen.has(key)) {
                seen.add(key);
                reordered.push(item);
            }
        }
        for (const item of candidates) {
            const key = String(item.id);
            if (!seen.has(key)) {
                seen.add(key);
                reordered.push(item);
            }
        }
        return reordered.slice(0, safeLimit);
    } catch {
        return candidates.slice(0, safeLimit);
    }
}
