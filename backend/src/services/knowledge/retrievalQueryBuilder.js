/**
 * Search queries for a new analysis. One query per feature: the search model reads about 512 tokens
 * and keyword search uses the first few words, so features packed together would be ignored.
 */
export const MAX_RETRIEVAL_FEATURES = 24;
export const MAX_FEATURE_DESCRIPTION_CHARS = 600;
export const BRIEF_RETRIEVAL_PIECE_CHARS = 1500;
export const MAX_BRIEF_RETRIEVAL_PIECES = 24;
export const RETRIEVAL_RESULTS_PER_QUERY = 5;
export const RETRIEVAL_CONCURRENCY = 8;

export function buildFeatureRetrievalQueries(features = []) {
    return features.slice(0, MAX_RETRIEVAL_FEATURES).map((feature) => {
        if (typeof feature === 'string') return feature.trim().slice(0, MAX_FEATURE_DESCRIPTION_CHARS);
        const description = feature?.description && typeof feature.description === 'object'
            ? JSON.stringify(feature.description)
            : String(feature?.description || '');
        return [
            String(feature?.name || feature?.title || '').trim().slice(0, 200),
            description.trim().slice(0, MAX_FEATURE_DESCRIPTION_CHARS)
        ].filter(Boolean).join('. ');
    }).filter(Boolean);
}

export function buildBriefRetrievalQueries(text) {
    const brief = String(text || '').replace(/\s+/g, ' ').trim();
    const pieces = [];
    let start = 0;
    while (start < brief.length && pieces.length < MAX_BRIEF_RETRIEVAL_PIECES) {
        const end = Math.min(start + BRIEF_RETRIEVAL_PIECE_CHARS, brief.length);
        const boundary = end < brief.length ? brief.lastIndexOf(' ', end) : end;
        const next = boundary > start ? boundary : end;
        pieces.push(brief.slice(start, next).trim());
        start = next;
    }
    return pieces.filter(Boolean);
}

/** Run one search per query, a few at a time, and return the results in query order. */
export async function searchInGroups(queries, search) {
    const results = [];
    for (let index = 0; index < queries.length; index += RETRIEVAL_CONCURRENCY) {
        const group = queries.slice(index, index + RETRIEVAL_CONCURRENCY);
        results.push(...await Promise.all(group.map((query, offset) => search(query, index + offset))));
    }
    return results.flat();
}
