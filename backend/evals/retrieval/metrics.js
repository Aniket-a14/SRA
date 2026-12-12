/** Scoring for the retrieval eval. Pure, so it is tested with the unit suite. */

/** Everything a model would be shown for one result. */
export const resultText = (result) => `${result.chunkText || ''} ${JSON.stringify(result.content ?? '')}`;

/** Which wanted statements appear in the first `k` results. */
const found = (results, wanted, k) => {
    const texts = results.slice(0, k).map(resultText);
    return wanted.filter((statement) => texts.some((text) => text.includes(statement)));
};

export const recallAt = (results, wanted, k) => (wanted.length ? found(results, wanted, k).length / wanted.length : 0);

/**
 * Recall within a fixed amount of context. Comparing top-k alone would favour whoever puts the most
 * text into one chunk; a character budget does not.
 */
export function recallWithin(results, wanted, budget) {
    let used = 0;
    let k = 0;
    while (k < results.length && used + JSON.stringify(results[k].content ?? '').length <= budget) {
        used += JSON.stringify(results[k].content ?? '').length;
        k += 1;
    }
    return recallAt(results, wanted, k);
}

/** 1 / rank of the first result holding any wanted statement; 0 when none does. */
export function reciprocalRank(results, wanted) {
    const index = results.findIndex((result) => wanted.some((statement) => resultText(result).includes(statement)));
    return index === -1 ? 0 : 1 / (index + 1);
}

/** How many of `forbidden` appear anywhere in the results. */
export const countPresent = (results, forbidden) => found(results, forbidden, results.length).length;

export const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);

/**
 * The pass line, frozen on 12 December 2026 after the first measured run and before any tuning.
 * Keyword-only search has a lower line because it is the measured level, not a goal.
 */
export const MINIMUM_RECALL_AT_10 = Object.freeze({ platform_hybrid: 0.85, lexical_only: 0.45 });

/** Why this run fails, or an empty list when it passes. */
export function failures(report) {
    const out = [];
    for (const key of ['supersededReturned', 'foreignReturned', 'ourStatementsLeaked', 'organizationChunksPooled', 'contactsInIndex']) {
        if (report[key] !== 0) out.push(`${key} is ${report[key]}, must be 0`);
    }
    if (report.indexed < 1) out.push(`only ${Math.round(report.indexed * 100)}% of the wanted statements are indexed`);
    const floor = MINIMUM_RECALL_AT_10[report.mode];
    const recall = report.scores.inProject.recall10;
    if (!(recall >= floor)) out.push(`recall@10 ${recall.toFixed(2)} is under ${floor}`);
    return out;
}

/** The eval deletes and writes rows, so it only ever runs against a database on this machine. */
export function assertLocalDatabase(url) {
    const host = URL.canParse(url) ? new URL(url).hostname : '';
    if (!['localhost', '127.0.0.1'].includes(host)) {
        throw new Error('The retrieval eval needs EVAL_DATABASE_URL to point at a database on this machine.');
    }
    return url;
}
