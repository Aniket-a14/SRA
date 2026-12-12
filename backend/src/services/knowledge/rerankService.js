/**
 * Deterministic relevance-first fusion of pgvector and tsvector results, with no external calls.
 *
 * score = z(cosine similarity) + 1.5 * keyword score / best keyword score
 *
 * Scores are compared, not just positions, so a clearly closer match is not traded for one that
 * merely appears in both lists (measured in the PALabs brain research, ADR-001, and on the SRA
 * retrieval eval: recall@5 69% to 74%).
 */

const KEYWORD_WEIGHT = 1.5;
// With fewer similarities than this, their spread is noise: a tiny gap would outweigh an exact
// keyword match, so a minimum spread applies.
const MIN_RESULTS_FOR_SPREAD = 5;
const MIN_SPREAD = 0.1;
// `finalScore` is by position, so results of different queries can be merged.
const POSITION_OFFSET = 60;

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
 * Merge and order one query's dense and keyword results.
 * @param {Array<{id: string, similarity?: number, lexicalRank?: number, qualityScore?: number}>} denseList
 * @param {Array<{id: string, similarity?: number, lexicalRank?: number, qualityScore?: number}>} sparseList
 */
export function fuseByRelevance(denseList = [], sparseList = []) {
    const itemMap = new Map();
    for (const item of [...denseList, ...sparseList]) {
        if (item?.id) itemMap.set(item.id, mergeCandidateMetadata(itemMap.get(item.id), item));
    }
    const items = [...itemMap.values()];

    const similarities = items.map((item) => item.similarity).filter(Number.isFinite);
    const count = similarities.length;
    const mean = similarities.reduce((sum, value) => sum + value, 0) / (count || 1);
    const deviation = Math.sqrt(similarities.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (count || 1));
    const spread = Math.max(deviation, count < MIN_RESULTS_FOR_SPREAD ? MIN_SPREAD : 0) || 1;
    // A keyword-only result ranks with the least similar one on the similarity side.
    const floor = count ? (Math.min(...similarities) - mean) / spread : 0;
    const bestKeyword = items.reduce((best, item) => (Number.isFinite(item.lexicalRank) ? Math.max(best, item.lexicalRank) : best), 0);

    const scored = items.map((item) => ({
        item,
        normalizedQualityScore: normalizeQualityScore(item.qualityScore),
        score: (Number.isFinite(item.similarity) ? (item.similarity - mean) / spread : floor)
            + (bestKeyword > 0 && item.lexicalRank > 0 ? (KEYWORD_WEIGHT * item.lexicalRank) / bestKeyword : 0)
    }));
    scored.sort((a, b) => (
        (Math.abs(b.score - a.score) > 1e-9 ? b.score - a.score : 0)
        || b.normalizedQualityScore - a.normalizedQualityScore
        || (b.item.similarity ?? 0) - (a.item.similarity ?? 0)
        || String(a.item.id).localeCompare(String(b.item.id))
    ));

    return scored.map(({ item, normalizedQualityScore }, index) => ({
        ...item,
        normalizedQualityScore,
        finalScore: 1 / (POSITION_OFFSET + index + 1)
    }));
}

/**
 * Optional two-stage listwise reranker over top hybrid RRF candidates.
 * Strictly feature-flagged (`ENABLE_LLM_RERANKER=true`) and runs ONLY on a caller-supplied
 * BYOK `providerConfig` — never consumes a platform key, falling back deterministically to
 * the fused ordering whenever disabled, mocked, timed out, or unconfigured.
 */
export async function rerankWithModelOrFallback(queryText, candidates = [], options = {}) {
    const {
        limit = 5,
        timeoutMs = 2500,
        enabled = process.env.ENABLE_LLM_RERANKER === 'true',
        providerConfig = null
    } = options;

    if (!Array.isArray(candidates) || candidates.length === 0) return [];
    const safeLimit = Math.max(1, Number(limit) || 5);
    if (!enabled || process.env.MOCK_AI === 'true' || candidates.length <= 2 || !providerConfig?.apiKey) {
        return candidates.slice(0, safeLimit);
    }

    try {
        const { BaseAgent } = await import('../../agents/BaseAgent.js');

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
            provider: providerConfig.provider || 'GEMINI',
            apiKey: providerConfig.apiKey,
            modelName: providerConfig.modelName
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
