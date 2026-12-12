import { describe, expect, it } from '@jest/globals';
import { BRIEFS, CONTACTS, DOCUMENTS, POOLED, PRIVATE, S, SUPERSEDED } from '../../evals/retrieval/corpus.js';
import { assertLocalDatabase, countPresent, failures, recallAt, recallWithin, reciprocalRank } from '../../evals/retrieval/metrics.js';
import { buildChunks } from '../../src/services/knowledge/chunkBuilder.js';
import { redactPersonalData } from '../../src/services/knowledge/redactPersonalData.js';
import { getFormatSpec } from '../../src/formats/index.js';

const hit = (statement) => ({ content: { description: statement } });

describe('retrieval eval scoring', () => {
    const results = [hit('alpha'), hit('noise'), hit('beta')];

    it('counts wanted statements in the top k', () => {
        expect(recallAt(results, ['alpha', 'beta'], 1)).toBe(0.5);
        expect(recallAt(results, ['alpha', 'beta'], 3)).toBe(1);
        expect(recallAt(results, [], 3)).toBe(0);
    });

    it('stops at the character budget', () => {
        const size = JSON.stringify(results[0].content).length;
        expect(recallWithin(results, ['alpha', 'beta'], size)).toBe(0.5);
        expect(recallWithin(results, ['alpha', 'beta'], 1000)).toBe(1);
        expect(recallWithin(results, ['alpha'], 1)).toBe(0);
    });

    it('ranks by the first wanted result and counts forbidden ones', () => {
        expect(reciprocalRank(results, ['beta'])).toBeCloseTo(1 / 3);
        expect(reciprocalRank(results, ['gamma'])).toBe(0);
        expect(countPresent(results, ['noise', 'gamma'])).toBe(1);
    });

    it.each(['', 'postgresql://u:p@db.example.com:5432/x', 'postgresql://u:p@localhost.evil.com/x', 'not a url'])(
        'refuses to run against %p', (url) => expect(() => assertLocalDatabase(url)).toThrow('on this machine'),
    );

    it('accepts a local database', () => {
        expect(assertLocalDatabase('postgresql://u:p@127.0.0.1:55439/eval')).toContain('127.0.0.1');
    });
});

describe('retrieval eval pass line', () => {
    const report = (over = {}) => ({
        mode: 'platform_hybrid', indexed: 1, supersededReturned: 0, foreignReturned: 0, ourStatementsLeaked: 0,
        organizationChunksPooled: 0, contactsInIndex: 0, personalWorkspaceLeak: 0, organizationWorkspaceLeak: 0,
        previousVersionMissing: 0, linkedDocumentMissing: 0, personalSentinelMissing: 0, dependentRecall: 1,
        ...over,
        scores: {
            inProject: { recall10: 0.9, ...over.scores?.inProject },
            cross: { recall10: 0.8, ...over.scores?.cross },
            byKind: { id: { recall10: 1, mrr: 0.9, ...over.scores?.byKind?.id } }
        }
    });

    it('passes a clean run at or above the line', () => {
        expect(failures(report())).toEqual([]);
        expect(failures(report({ mode: 'lexical_only', scores: { inProject: { recall10: 0.48 } } }))).toEqual([]);
    });

    it.each([
        ['supersededReturned'], ['foreignReturned'], ['ourStatementsLeaked'], ['organizationChunksPooled'], ['contactsInIndex'],
        ['personalWorkspaceLeak'], ['organizationWorkspaceLeak'], ['personalSentinelMissing'], ['previousVersionMissing'], ['linkedDocumentMissing']
    ])('fails on a single %s', (key) => expect(failures(report({ [key]: 1 }))).toEqual([`${key} is 1, must be 0`]));

    it('fails when recall or coverage drops, or the mode is unknown', () => {
        expect(failures(report({ scores: { inProject: { recall10: 0.84 } } }))).toHaveLength(1);
        expect(failures(report({ indexed: 0.99 }))).toHaveLength(1);
        expect(failures(report({ mode: 'other' }))).toHaveLength(1);
    });

    it('fails when a dependent row is missed, in either mode', () => {
        expect(failures(report({ dependentRecall: 8 / 9 }))).toEqual(['dependent rows returned 0.89 is under 1']);
        expect(failures(report({ mode: 'lexical_only', dependentRecall: 0 }))).toHaveLength(1);
    });

    it('gates vector cross-project recall and exact-ID recall and MRR at the fixed targets', () => {
        expect(failures(report({ scores: {
            inProject: { recall10: 0.9 }, cross: { recall10: 0.79 }, byKind: { id: { recall10: 0.9, mrr: 0.8 } }
        } }))).toEqual([
            'cross-project recall@10 0.79 is under 0.8',
            'requirement-ID recall@10 0.90 is under 1',
            'requirement-ID MRR 0.80 is under 0.9'
        ]);
    });
});

describe('retrieval eval corpus', () => {
    const chunkTextOf = (entry) => buildChunks(redactPersonalData(entry.doc).doc,
        getFormatSpec(entry.doc.formatId), { analysisId: 'a' }).map((c) => c.chunkText).join('\n');
    const latest = [...new Map(DOCUMENTS.map((d) => [d.lineage, d])).values()];
    const current = latest.map(chunkTextOf).join('\n');

    it('asks only for statements that the latest versions still hold after redaction', () => {
        const wanted = [...new Set(BRIEFS.flatMap((b) => b.gold))];
        expect(wanted.filter((key) => !S[key] || !current.includes(S[key]))).toEqual([]);
    });

    it('has superseded statements that really are gone from the latest versions', () => {
        const earlier = DOCUMENTS.map(chunkTextOf).join('\n');
        for (const key of SUPERSEDED) {
            expect(earlier).toContain(S[key]);
            expect(current).not.toContain(S[key]);
        }
    });

    it('keeps other accounts\' statements out of every brief and every one of our documents', () => {
        const foreign = [...POOLED, ...PRIVATE];
        expect(BRIEFS.flatMap((b) => b.gold).filter((key) => foreign.includes(key))).toEqual([]);
        const ours = latest.filter((d) => !['outsider', 'rival'].includes(d.project)).map(chunkTextOf).join('\n');
        for (const key of foreign) expect(ours).not.toContain(S[key]);
    });

    it('plants contact details that redaction removes', () => {
        const raw = JSON.stringify(DOCUMENTS);
        for (const value of CONTACTS) {
            expect(raw).toContain(value);
            expect(current).not.toContain(value);
        }
    });
});
