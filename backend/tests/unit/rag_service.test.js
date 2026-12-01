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

jest.unstable_mockModule('../../src/config/gemini.js', () => ({
    genAI: {}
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
});
