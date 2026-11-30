/**
 * Deterministic Reciprocal Rank Fusion (RRF) Reranker with Quality Prior.
 * Combines dense pgvector cosine similarity ranks with sparse Postgres tsvector lexical
 * ranks and merges item metadata without external API calls.
 */

const RRF_K = 60;
const MAX_QUALITY_BOOST = 0.1;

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
