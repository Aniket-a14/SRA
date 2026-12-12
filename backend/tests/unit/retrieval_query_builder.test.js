import { describe, expect, it } from '@jest/globals';
import {
    BRIEF_RETRIEVAL_PIECE_CHARS,
    buildBriefRetrievalQueries,
    buildFeatureRetrievalQueries,
    MAX_BRIEF_RETRIEVAL_PIECES,
    MAX_FEATURE_DESCRIPTION_CHARS,
    MAX_RETRIEVAL_FEATURES,
    RETRIEVAL_CONCURRENCY,
    searchInGroups
} from '../../src/services/knowledge/retrievalQueryBuilder.js';

describe('retrieval query builder', () => {
    it('gives every bounded feature its own query of name and description', () => {
        const features = Array.from({ length: MAX_RETRIEVAL_FEATURES + 3 }, (_, index) => ({
            name: `Feature ${index}`, description: `Description ${index}`
        }));

        const queries = buildFeatureRetrievalQueries(features);

        expect(queries).toHaveLength(MAX_RETRIEVAL_FEATURES);
        expect(queries[0]).toBe('Feature 0. Description 0');
        expect(queries.at(-1)).toBe(`Feature ${MAX_RETRIEVAL_FEATURES - 1}. Description ${MAX_RETRIEVAL_FEATURES - 1}`);
    });

    it('accepts plain strings, bounds long descriptions and skips empty features', () => {
        const queries = buildFeatureRetrievalQueries(['Login', {}, { title: 'Export', description: 'x'.repeat(5000) }]);

        expect(queries).toEqual(['Login', `Export. ${'x'.repeat(MAX_FEATURE_DESCRIPTION_CHARS)}`]);
    });

    it('splits the whole brief into pieces the search model can read, up to a limit', () => {
        const brief = `${'opening context '.repeat(250)} FINAL SENTENCE: preserve this requirement`;

        const pieces = buildBriefRetrievalQueries(brief);

        expect(pieces.length).toBeGreaterThan(1);
        expect(pieces.join(' ')).toContain('FINAL SENTENCE: preserve this requirement');
        expect(pieces.every((piece) => piece.length <= BRIEF_RETRIEVAL_PIECE_CHARS)).toBe(true);
        expect(buildBriefRetrievalQueries('word '.repeat(100000))).toHaveLength(MAX_BRIEF_RETRIEVAL_PIECES);
    });

    it('runs no more than a group of searches at a time and keeps query order', async () => {
        let running = 0;
        let peak = 0;
        const queries = Array.from({ length: RETRIEVAL_CONCURRENCY * 2 + 1 }, (_, index) => `q${index}`);

        const results = await searchInGroups(queries, async (query, index) => {
            peak = Math.max(peak, ++running);
            await Promise.resolve();
            running -= 1;
            return [`${index}:${query}`];
        });

        expect(peak).toBe(RETRIEVAL_CONCURRENCY);
        expect(results).toEqual(queries.map((query, index) => `${index}:${query}`));
    });
});
