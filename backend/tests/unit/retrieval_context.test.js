import { describe, it, expect } from '@jest/globals';
import {
    borrowFromWorkspace,
    deduplicateRetrievalChunks
} from '../../src/services/knowledge/retrievalContext.js';

describe('deduplicateRetrievalChunks', () => {
    it('keeps the authoritative row when similarity retrieval returned the same chunk first', () => {
        const similar = { id: 'chunk-1', sourceAnalysisId: 'previous-analysis', content: { id: 'URS-001' } };
        const previous = { ...similar, contextCategory: 'previous' };

        const result = deduplicateRetrievalChunks([similar, previous]);

        expect(result).toEqual([previous]);
        expect(deduplicateRetrievalChunks([previous, similar])).toEqual([previous]);
    });

    it('marks similarity hits from previous and linked source documents authoritative', () => {
        const previousHit = { id: 'similar-prev', sourceAnalysisId: 'previous-analysis' };
        const linkedHit = { id: 'similar-linked', sourceAnalysisId: 'linked-analysis' };

        const result = deduplicateRetrievalChunks([
            previousHit,
            linkedHit,
            { id: 'previous-row', sourceAnalysisId: 'previous-analysis', contextCategory: 'previous' },
            { id: 'linked-row', sourceAnalysisId: 'linked-analysis', contextCategory: 'linked' }
        ]);

        expect(result.find((chunk) => chunk.id === 'similar-prev').contextCategory).toBe('previous');
        expect(result.find((chunk) => chunk.id === 'similar-linked').contextCategory).toBe('linked');
    });

    it('keeps what an earlier lookup knew when a later search returns the same row', () => {
        const named = { id: 'r1', exactRequirementMatch: true, sameProject: true };
        const plain = { id: 'r1', similarity: 0.7 };

        expect(deduplicateRetrievalChunks([named, plain])[0]).toMatchObject({ exactRequirementMatch: true, sameProject: true, similarity: 0.7 });
    });

    it('keeps a linked row linked when a search also finds it', () => {
        const linked = { id: 'r2', contextCategory: 'depends' };

        expect(deduplicateRetrievalChunks([linked, { id: 'r2' }])[0].contextCategory).toBe('depends');
        expect(deduplicateRetrievalChunks([{ id: 'r2' }, linked])[0].contextCategory).toBe('depends');
    });
});

describe('borrowFromWorkspace', () => {
    const rows = (prefix, count, similarity) => Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}`, similarity: similarity - i * 0.01 }));
    const ids = (list) => list.map((row) => row.id);

    it('keeps this project\'s results when the others match no better', () => {
        const own = rows('own', 10, 0.8);
        expect(borrowFromWorkspace(own, rows('other', 3, 0.5), 10)).toEqual(own);
    });

    it('gives at most a fifth of the places to better matches from other projects', () => {
        const out = borrowFromWorkspace(rows('own', 10, 0.6), rows('other', 5, 0.95), 10);
        expect(ids(out)).toEqual(['own0', 'own1', 'own2', 'own3', 'own4', 'own5', 'own6', 'own7', 'other0', 'other1']);
    });

    it('drops the worst match, not the last in line', () => {
        const own = [0.6, 0.53, 0.64, 0.62, 0.598].map((similarity, i) => ({ id: `own${i}`, similarity }));
        expect(ids(borrowFromWorkspace(own, [{ id: 'other0', similarity: 0.68 }], 5))).toEqual(['own0', 'own2', 'own3', 'own4', 'other0']);
    });

    it('fills places this project cannot', () => {
        expect(ids(borrowFromWorkspace(rows('own', 1, 0.9), rows('other', 5, 0.3), 4))).toEqual(['own0', 'other0', 'other1', 'other2']);
    });

    it('never swaps in a small result set', () => {
        expect(ids(borrowFromWorkspace(rows('own', 4, 0.3), rows('other', 2, 0.9), 4))).toEqual(['own0', 'own1', 'own2', 'own3']);
    });

    it('lets keyword-only hits fill empty places but never displace', () => {
        const lexical = Array.from({ length: 5 }, (_, i) => ({ id: `own${i}`, lexicalRank: 0.2 }));
        const other = [{ id: 'other0', lexicalRank: 0.9 }];
        expect(ids(borrowFromWorkspace(lexical, other, 5))).toEqual(ids(lexical));
        expect(ids(borrowFromWorkspace(lexical, other, 6))).toEqual([...ids(lexical), 'other0']);
    });

    it('does not displace a keyword-only result with a closer-in-meaning one', () => {
        const own = [{ id: 'own0', similarity: 0.6 }, ...Array.from({ length: 4 }, (_, i) => ({ id: `kw${i}`, lexicalRank: 0.2 }))];
        expect(ids(borrowFromWorkspace(own, [{ id: 'other0', similarity: 0.9 }], 5))).toEqual(['kw0', 'kw1', 'kw2', 'kw3', 'other0']);
    });

    it.each([0, undefined])('returns nothing for a limit of %p', (limit) => {
        expect(borrowFromWorkspace(rows('own', 2, 0.5), rows('other', 2, 0.9), limit)).toEqual([]);
    });
});
