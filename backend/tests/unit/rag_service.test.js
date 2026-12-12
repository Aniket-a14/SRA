import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockQueryRaw = jest.fn();
const mockEmbedText = jest.fn();
const mockTraverseGraph = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $queryRaw: mockQueryRaw
    }
}));

jest.unstable_mockModule('../../src/services/knowledge/embeddingService.js', () => ({
    embedText: mockEmbedText
}));

jest.unstable_mockModule('../../src/services/knowledge/graphService.js', () => ({
    traverseGraph: mockTraverseGraph
}));

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: {
        error: jest.fn(),
        warn: jest.fn(),
        info: jest.fn()
    }
}));

const { retrieveContext, formatRagContext } = await import('../../src/services/knowledge/ragService.js');
const logger = (await import('../../src/config/logger.js')).default;

describe('RAG Service retrieveContext', () => {
    const originalMockAi = process.env.MOCK_AI;

    beforeEach(() => {
        process.env.MOCK_AI = 'false';
        mockEmbedText.mockResolvedValue([0.1, 0.2, 0.3]);
        mockTraverseGraph.mockResolvedValue(null);
        mockQueryRaw.mockReset();
    });

    afterEach(() => {
        process.env.MOCK_AI = originalMockAi;
    });

    it('falls back to the default limit when limit is non-numeric', async () => {
        mockQueryRaw.mockResolvedValue([]);

        await retrieveContext('query', { userId: 'u1', limit: 'abc' });

        expect(mockQueryRaw).toHaveBeenCalledTimes(2); // Dense + Sparse queries
        const queryArgs = mockQueryRaw.mock.calls[0];
        expect(queryArgs[queryArgs.length - 1]).toBe(15); // safeLimit (5) * 3 over-fetch
    });

    it('floors positive decimals and clamps non-positive limits to 1', async () => {
        mockQueryRaw.mockResolvedValue([]);

        await retrieveContext('query', { userId: 'u1', limit: 3.9 });
        let queryArgs = mockQueryRaw.mock.calls[0];
        expect(queryArgs[queryArgs.length - 1]).toBe(9); // safeLimit (3) * 3 over-fetch

        mockQueryRaw.mockClear();
        await retrieveContext('query', { userId: 'u1', limit: -4 });
        queryArgs = mockQueryRaw.mock.calls[0];
        expect(queryArgs[queryArgs.length - 1]).toBe(3); // safeLimit (1) * 3 over-fetch
    });

    it('keeps only matches at or above the similarity threshold', async () => {
        mockQueryRaw.mockResolvedValue([
            { id: '1', type: 'REQ', content: 'low', similarity: 0.2, qualityScore: 0.9, tags: [], source_title: 'A' },
            { id: '2', type: 'REQ', content: 'edge', similarity: 0.25, qualityScore: 0.9, tags: [], source_title: 'Edge' },
            { id: '3', type: 'REQ', content: 'high', similarity: 0.3, qualityScore: 0.9, tags: [], source_title: 'B' }
        ]);

        const result = await retrieveContext('query', { userId: 'u1' });

        expect(result.some(r => r.content === 'high')).toBe(true);
        expect(result.every(r => r.similarity >= 0.25)).toBe(true);
        expect(logger.info).toHaveBeenCalledWith(expect.objectContaining({
            msg: '[RAG Service] Retrieval telemetry',
            userId: 'u1',
            returnedCount: expect.any(Number)
        }));
    });

    it('admits sparse-only lexical matches with similarity: null and survives embedding failure', async () => {
        mockEmbedText.mockRejectedValueOnce(new Error('Embedding API timeout'));
        mockQueryRaw.mockResolvedValueOnce([
            { id: 'lex-1', hash: 'h-lex', sourceAnalysisId: 'a1', type: 'FEATURE', content: { name: 'IEEE-830 Auth' }, lexicalRank: 0.72, qualityScore: 0.8, tags: [], source_title: 'AuthSpec' }
        ]);

        const result = await retrieveContext('IEEE-830 Auth', { userId: 'u1' });

        expect(result).toHaveLength(1);
        expect(result[0].id).toBe('lex-1');
        expect(result[0].similarity).toBeNull();
        expect(result[0].lexicalRank).toBe(0.72);
        expect(result[0].sourceAnalysisId).toBe('a1');
    });

    it('preserves relevance rank-1 ahead of lower-relevance high-quality distractor and emits [REF] citations in formatRagContext', async () => {
        // Dense call then sparse call return overlapping items; c1 is rank 1 with quality 0.70, c2 is rank 3 with quality 0.99
        mockQueryRaw
            .mockResolvedValueOnce([
                { id: 'c1-abcd1234', hash: 'h1', type: 'FEATURE', content: { name: 'Primary Payment Flow' }, similarity: 0.91, qualityScore: 0.70, tags: [], source_title: 'FinCore' },
                { id: 'c2-spacer', hash: 'h2', type: 'FEATURE', content: { name: 'Ledger' }, similarity: 0.78, qualityScore: 0.65, tags: [], source_title: 'FinCore' },
                { id: 'c3-99998888', hash: 'h3', type: 'FEATURE', content: { name: 'Legacy Notice' }, similarity: 0.60, qualityScore: 98, tags: [], source_title: 'OldApp' }
            ])
            .mockResolvedValueOnce([]);

        const result = await retrieveContext('payment flow', { userId: 'u1', limit: 3 });
        expect(result.map(r => r.id)).toEqual(['c1-abcd1234', 'c2-spacer', 'c3-99998888']);

        const formatted = await formatRagContext(result);
        expect(formatted.indexOf('Primary Payment Flow')).toBeLessThan(formatted.indexOf('Legacy Notice'));
        expect(formatted).toContain('[REF c1-abcd1]');
        expect(formatted).toContain('[REF c3-99998] (FEATURE (from OldApp)) [GOLD STANDARD]');
    });

    it('separates authoritative version rows from similar work and renders compact source-capped lines', async () => {
        const chunks = [
            { id: 'prev-1', sourceAnalysisId: 'old-doc', sourceTitle: 'Old SRS', contextCategory: 'previous', type: 'FEATURE', content: { id: 'URS-014', description: 'Existing ID' } },
            ...Array.from({ length: 10 }, (_, index) => ({
                id: `similar-${index}`, sourceAnalysisId: 'similar-doc', sourceTitle: 'Similar SRS', type: 'FEATURE',
                content: { id: `FR-${index}`, description: 'Reusable pattern' }, similarity: 0.9 - index * 0.1
            }))
        ];

        const formatted = await formatRagContext(chunks);

        expect(formatted).toContain('[PREVIOUS VERSION OF THIS DOCUMENT — keep these IDs unchanged]');
        expect(formatted).toContain('[SIMILAR WORK — borrow patterns only; do not reuse its IDs]');
        expect(formatted.indexOf('URS-014')).toBeLessThan(formatted.indexOf('FR-0'));
        expect(formatted.match(/Reusable pattern/g)).toHaveLength(8);
        expect(formatted).toContain('{"id":"URS-014","description":"Existing ID"}');
        expect(formatted).not.toContain('"id": "URS-014"');
    });

    it('puts an exact requirement-ID match before a stronger semantic result', async () => {
        mockQueryRaw
            .mockResolvedValueOnce([
                { id: 'semantic', type: 'FEATURE', content: { description: 'related' }, similarity: 0.98, qualityScore: 0.8, tags: [], source_title: 'Other' }
            ])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
                { id: 'exact', type: 'FEATURE', content: { id: 'URS-014' }, similarity: null, lexicalRank: 1, exact_req: true, from_pool: false, source_title: 'Current' }
            ]);

        const results = await retrieveContext('Revise URS-014', { userId: 'u1', limit: 2 });

        expect(results.map((result) => result.id)).toEqual(['exact', 'semantic']);
        expect(results[0].exactRequirementMatch).toBe(true);
    });

    it('reserves result slots for similarity hits when several exact IDs match', async () => {
        mockQueryRaw
            .mockResolvedValueOnce([
                { id: 'semantic-1', type: 'FEATURE', content: { description: 'related one' }, similarity: 0.98, qualityScore: 0.8, tags: [], source_title: 'Other' },
                { id: 'semantic-2', type: 'FEATURE', content: { description: 'related two' }, similarity: 0.95, qualityScore: 0.8, tags: [], source_title: 'Other' }
            ])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
                { id: 'exact-1', type: 'FEATURE', content: { id: 'URS-001' }, exact_req: true },
                { id: 'exact-2', type: 'FEATURE', content: { id: 'URS-002' }, exact_req: true },
                { id: 'exact-3', type: 'FEATURE', content: { id: 'URS-003' }, exact_req: true },
                { id: 'exact-4', type: 'FEATURE', content: { id: 'URS-004' }, exact_req: true }
            ]);

        const results = await retrieveContext('URS-001 URS-002 URS-003 URS-004', { userId: 'u1', limit: 4 });

        expect(results.map((result) => result.id)).toEqual(['exact-1', 'exact-2', 'semantic-1', 'semantic-2']);
    });

    it('gives a limit of one to the requirement named by ID', async () => {
        mockQueryRaw
            .mockResolvedValueOnce([
                { id: 'semantic', type: 'FEATURE', content: { description: 'related' }, similarity: 0.98, qualityScore: 0.8, tags: [], source_title: 'Other' }
            ])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([
                { id: 'exact', type: 'FEATURE', content: { id: 'URS-001' }, exact_req: true }
            ]);

        const results = await retrieveContext('URS-001', { userId: 'u1', limit: 1 });

        expect(results.map((result) => result.id)).toEqual(['exact']);
    });

    it('keeps every named requirement in the results when only half can be placed first', async () => {
        const rows = [1, 2, 3, 4, 5].map((n) => ({ id: `fr${n}`, type: 'FEATURE', content: { id: `FR-${n}` }, similarity: 0.9 - n / 100, qualityScore: 0.8 }));
        mockQueryRaw
            .mockResolvedValueOnce([...rows, { id: 'weak', type: 'FEATURE', content: {}, similarity: 0.26, qualityScore: 0.8 }])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce(rows.map((row) => ({ ...row, similarity: null, exact_req: true })));

        const results = await retrieveContext('change FR-1 FR-2 FR-3 FR-4 FR-5', { userId: 'u1', limit: 5 });

        expect(results.map((result) => result.id)).toEqual(['fr1', 'fr2', 'fr3', 'fr4', 'fr5']);
        expect(results.every((result) => result.exactRequirementMatch)).toBe(true);
    });

    const reference = (id, extra = {}) => ({
        id, sourceAnalysisId: `doc-${id}`, type: 'FEATURE', content: { id, description: 'x'.repeat(600) }, ...extra
    });

    it('keeps a requirement named by ID even when its document has many stronger hits', async () => {
        const hits = Array.from({ length: 12 }, (_, i) => reference(`R${i}`, { sourceAnalysisId: 'same-doc', finalScore: 1 }));
        const named = reference('URS-014', { sourceAnalysisId: 'same-doc', exactRequirementMatch: true, similarity: null });

        const formatted = await formatRagContext([...hits, named]);

        expect(formatted).toContain('[REQUIREMENTS NAMED IN THE REQUEST — keep these IDs]');
        expect(formatted).toContain('"id":"URS-014"');
    });

    it('never limits the current project\'s own documents', async () => {
        const hits = Array.from({ length: 12 }, (_, i) => reference(`R${i}`, { sourceAnalysisId: 'own-doc', sameProject: true }));

        expect((await formatRagContext(hits)).match(/--- REFERENCE/g)).toHaveLength(12);
    });

    it('keeps each row under its own heading and the graph first', async () => {
        const formatted = await formatRagContext([
            reference('PREV-1', { contextCategory: 'previous', finalScore: 4 }),
            reference('LINK-1', { contextCategory: 'linked', finalScore: 3 }),
            reference('PREV-2', { contextCategory: 'previous', finalScore: 2 }),
            { id: 'graph:p', type: 'GRAPH_RELATIONSHIPS', content: 'GRAPH-EDGES' }
        ]);

        const at = (text) => formatted.indexOf(text);
        expect(at('GRAPH-EDGES')).toBeLessThan(at('[PREVIOUS VERSION'));
        expect(at('"id":"PREV-2"')).toBeLessThan(at('[LINKED SUITE'));
        expect(at('"id":"LINK-1"')).toBeGreaterThan(at('[LINKED SUITE'));
    });

    it('leaves room for linked and similar work when the previous version is huge', async () => {
        const previous = Array.from({ length: 300 }, (_, i) => reference(`P${i}`, { contextCategory: 'previous' }));

        const formatted = await formatRagContext([
            ...previous,
            reference('LINK-1', { contextCategory: 'linked' }),
            reference('SIM-1')
        ]);

        expect(formatted).toContain('"id":"LINK-1"');
        expect(formatted).toContain('"id":"SIM-1"');
        expect(formatted).toContain('TOKEN BUDGET REACHED');
        expect(formatted.length / 4).toBeLessThan(33000);
    });

    it('puts this project before borrowed work, whatever their scores', async () => {
        const formatted = await formatRagContext([
            reference('OTHER-1', { finalScore: 9 }),
            reference('OWN-1', { finalScore: 1, sameProject: true })
        ]);

        expect(formatted.indexOf('"id":"OWN-1"')).toBeLessThan(formatted.indexOf('"id":"OTHER-1"'));
    });

    it('lists linked rows under their own heading, after the named ones', async () => {
        const formatted = await formatRagContext([
            reference('FRS-9', { contextCategory: 'depends' }),
            reference('URS-9', { exactRequirementMatch: true })
        ]);

        const at = (text) => formatted.indexOf(text);
        expect(at('[REQUIREMENTS NAMED IN THE REQUEST')).toBeLessThan(at('"id":"URS-9"'));
        expect(at('[ROWS LINKED TO THE NAMED REQUIREMENTS')).toBeLessThan(at('"id":"FRS-9"'));
        expect(at('"id":"URS-9"')).toBeLessThan(at('[ROWS LINKED'));
        expect(formatted).not.toContain('[SIMILAR WORK');
    });

    it('counts the parts of one long requirement as one place', async () => {
        const part = (id, reqId, n) => ({ id, type: 'FEATURE', content: { id: reqId, part: n }, exact_req: true, req_id: reqId, lineage: 'urs' });
        mockQueryRaw
            .mockResolvedValueOnce([
                { id: 'hit-1', type: 'FEATURE', content: {}, similarity: 0.9, qualityScore: 0.8 },
                { id: 'hit-2', type: 'FEATURE', content: {}, similarity: 0.8, qualityScore: 0.8 }
            ])
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([part('a1', 'URS-1', 1), part('a2', 'URS-1', 2), part('a3', 'URS-1', 3), part('b1', 'URS-2', 1)]);

        const results = await retrieveContext('URS-1 and URS-2', { userId: 'u1', limit: 4 });

        expect(results.map((result) => result.id)).toEqual(['a1', 'a2', 'a3', 'b1', 'hit-1', 'hit-2']);
    });
});
