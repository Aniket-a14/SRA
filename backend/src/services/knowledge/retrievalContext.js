const isAuthoritative = (chunk) => ['previous', 'linked'].includes(chunk?.contextCategory);

/**
 * This project's results, plus other projects of the workspace. A borrowed hit fills an empty place,
 * or, for at most a fifth of the places, replaces this project's worst match when it is closer in
 * meaning. Keyword ranks bunch too closely across projects to displace anything.
 */
export const borrowFromWorkspace = (own = [], others = [], limit = 0) => {
    const kept = own.slice(0, limit);
    const borrowed = [];
    let swaps = Math.floor(limit / 5);
    for (const other of others) {
        if (kept.length + borrowed.length < limit) { borrowed.push(other); continue; }
        const scored = kept.filter((row) => Number.isFinite(row.similarity));
        if (swaps === 0 || scored.length === 0) break;
        // On equal scores the later one goes: it ranked lower.
        const worst = scored.reduce((low, row) => (row.similarity <= low.similarity ? row : low));
        if (!(other.similarity > worst.similarity)) continue;
        kept.splice(kept.indexOf(worst), 1);
        borrowed.push(other);
        swaps -= 1;
    }
    return [...kept, ...borrowed];
};

/** Preserve authoritative versions and linked inputs when retrieval returns them twice. */
export const deduplicateRetrievalChunks = (chunks = []) => {
    const authoritativeSources = new Map();
    for (const chunk of chunks) {
        if (isAuthoritative(chunk) && chunk.sourceAnalysisId) {
            const current = authoritativeSources.get(chunk.sourceAnalysisId);
            if (!current || chunk.contextCategory === 'previous') {
                authoritativeSources.set(chunk.sourceAnalysisId, chunk.contextCategory);
            }
        }
    }

    // A later copy of the same row must not lose what an earlier lookup knew about it.
    const unique = new Map();
    for (const chunk of chunks) {
        const sourceCategory = authoritativeSources.get(chunk.sourceAnalysisId);
        const directAuthority = isAuthoritative(chunk);
        const category = directAuthority ? chunk.contextCategory : (sourceCategory || chunk.contextCategory);
        const priority = directAuthority ? 3 : (sourceCategory ? 2 : (chunk.contextCategory === 'depends' ? 1 : 0));
        const key = chunk.id || chunk.hash || JSON.stringify(chunk.content);
        const current = unique.get(key);
        const winner = !current || priority >= current.priority ? { chunk, category, priority } : current;
        unique.set(key, {
            ...winner,
            named: Boolean(chunk.exactRequirementMatch || current?.named),
            own: Boolean(chunk.sameProject || current?.own)
        });
    }
    return [...unique.values()].map(({ chunk, category, named, own }) => ({
        ...chunk,
        ...(category ? { contextCategory: category } : {}),
        ...(named ? { exactRequirementMatch: true } : {}),
        ...(own ? { sameProject: true } : {})
    }));
};
