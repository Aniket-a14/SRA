import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockRouteEmbeddingBatch = jest.fn();
const mockResolveOrgDriverChain = jest.fn();
const mockRedisGet = jest.fn();
const mockRedisMget = jest.fn();
const mockRedisSet = jest.fn().mockResolvedValue('OK');
const mockQueryRaw = jest.fn();
const mockExecuteRaw = jest.fn();

jest.unstable_mockModule('../../src/services/knowledge/embeddings/router.js', () => ({
    BGE_CANONICAL_MODEL: 'bge-base-en-v1.5',
    OPENAI_CANONICAL_MODEL: 'openai/text-embedding-3-small-768',
    VOYAGE_CANONICAL_MODEL: 'voyage/voyage-4-lite-768',
    resolveOrgDriverChain: mockResolveOrgDriverChain,
    routeEmbeddingBatch: mockRouteEmbeddingBatch
}));

jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: jest.fn(() => ({
        get: mockRedisGet,
        mget: mockRedisMget,
        set: mockRedisSet
    }))
}));

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $queryRaw: mockQueryRaw,
        $executeRaw: mockExecuteRaw
    }
}));

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}));

const { embedText, embedBatch, backfillMissingChunkVectors, buildEmbedCacheKey } = await import('../../src/services/knowledge/embeddingService.js');

describe('embeddingService batching, mget cache, input cap & org-isolated vector backfill', () => {
    const prevEnv = { ...process.env };

    beforeEach(() => {
        process.env = {
            ...prevEnv,
            MOCK_AI: 'false',
            EMBEDDING_DIMENSIONS: '768',
            CLOUDFLARE_ACCOUNT_ID: 'cf-acc',
            CLOUDFLARE_AI_API_TOKEN: 'cf-tok'
        };
        mockRouteEmbeddingBatch.mockReset();
        mockResolveOrgDriverChain.mockReset().mockResolvedValue({
            isolated: false,
            drivers: [{ id: 'cloudflare', embeddingModel: 'bge-base-en-v1.5' }]
        });
        mockRedisGet.mockReset().mockResolvedValue(null);
        mockRedisMget.mockReset();
        mockRedisSet.mockReset().mockResolvedValue('OK');
        mockQueryRaw.mockReset();
        mockExecuteRaw.mockReset().mockResolvedValue(1);
    });

    afterEach(() => {
        process.env = prevEnv;
    });

    it('truncates inputs beyond 24,000 characters before routing to drivers', async () => {
        mockRouteEmbeddingBatch.mockResolvedValue({
            vectors: [[0.5, 0.5]],
            embeddingModel: 'bge-base-en-v1.5',
            driverId: 'cloudflare'
        });
        const longInput = 'x'.repeat(30000);

        await embedText(longInput);

        expect(mockRouteEmbeddingBatch).toHaveBeenCalledTimes(1);
        expect(mockRouteEmbeddingBatch.mock.calls[0][0].texts[0]).toHaveLength(24000);
    });

    it('uses redis.mget and splits >100 cache misses into <=100 router batches', async () => {
        const inputs = Array.from({ length: 150 }, (_, i) => `Requirement chunk ${i}`);
        const cachedFloat = Buffer.from(new Float32Array([0.9, 0.1]).buffer).toString('base64');
        const mgetRow = Array(150).fill(null);
        mgetRow[0] = cachedFloat;
        mockRedisMget.mockResolvedValue(mgetRow);

        mockRouteEmbeddingBatch
            .mockResolvedValueOnce({
                vectors: Array.from({ length: 100 }, () => [0.1, 0.2]),
                embeddingModel: 'bge-base-en-v1.5',
                driverId: 'cloudflare'
            })
            .mockResolvedValueOnce({
                vectors: Array.from({ length: 49 }, () => [0.3, 0.4]),
                embeddingModel: 'bge-base-en-v1.5',
                driverId: 'cloudflare'
            });

        const vectors = await embedBatch(inputs);

        expect(vectors).toHaveLength(150);
        expect(vectors[0][0]).toBeCloseTo(0.9, 5);
        expect(vectors[149][0]).toBeCloseTo(0.3, 5);
        expect(mockRedisMget).toHaveBeenCalledTimes(1);
        expect(mockRouteEmbeddingBatch).toHaveBeenCalledTimes(2);
        expect(mockRouteEmbeddingBatch.mock.calls[0][0].texts).toHaveLength(100);
        expect(mockRouteEmbeddingBatch.mock.calls[1][0].texts).toHaveLength(49);
    });

    it('backfillMissingChunkVectors groups rows by organizationId and updates embedding + embeddingModel', async () => {
        mockRedisMget.mockResolvedValue([null, null]);
        mockQueryRaw.mockResolvedValue([
            { id: 'c-null-1', organizationId: 'org-1', textToEmbed: 'Feature: Auth' },
            { id: 'c-null-2', organizationId: null, textToEmbed: 'Feature: Audit' }
        ]);
        mockRouteEmbeddingBatch
            .mockResolvedValueOnce({
                vectors: [[0.11, 0.22]],
                embeddingModel: 'bge-base-en-v1.5',
                driverId: 'enterprise_tei:org-1'
            })
            .mockResolvedValueOnce({
                vectors: [[0.33, 0.44]],
                embeddingModel: 'bge-base-en-v1.5',
                driverId: 'cloudflare'
            });

        const summary = await backfillMissingChunkVectors({ analysisId: 'a-1', limit: 25 });

        expect(summary).toEqual({ scanned: 2, updated: 2 });
        expect(mockQueryRaw).toHaveBeenCalledTimes(1);
        const selectSql = mockQueryRaw.mock.calls[0][0].join('?');
        expect(selectSql).toContain('"isActive" = true');
        expect(selectSql).toContain('LEFT JOIN "teams" t');
        expect(selectSql).toContain('COALESCE(p."organizationId", t."organizationId")');
        expect(mockRouteEmbeddingBatch).toHaveBeenCalledTimes(2);
        expect(mockRouteEmbeddingBatch.mock.calls[0][0].organizationId).toBe('org-1');
        expect(mockRouteEmbeddingBatch.mock.calls[1][0].organizationId).toBeNull();
        expect(mockExecuteRaw).toHaveBeenCalledTimes(1);
        const updateSql = mockExecuteRaw.mock.calls[0][0].join('?');
        expect(updateSql).toContain('"embeddingModel"');
    });

    it('backfill leaves out documents whose author indexes with their own key', async () => {
        mockQueryRaw.mockResolvedValue([]);
        await backfillMissingChunkVectors({ limit: 25 });
        const selectSql = mockQueryRaw.mock.calls[0][0].join('?');
        // Organization rows stay in; personal rows are dropped when the author has a choice.
        expect(selectSql).toContain('COALESCE(p."organizationId", t."organizationId") IS NOT NULL');
        const flat = selectSql.replace(/\s+/g, ' ');
        // The whole condition, so an extra `OR TRUE` or a dropped branch cannot slip past a substring check.
        expect(flat).toContain('AND ( COALESCE(p."organizationId", t."organizationId") IS NOT NULL OR COALESCE(r."userId", a."userId") IS NULL OR NOT EXISTS ( SELECT 1 FROM "User" u WHERE u.id = COALESCE(r."userId", a."userId") AND u."indexingProvider" IS NOT NULL ) )');
        expect(flat).toContain('COALESCE(r."userId", a."userId") AS "ownerId"');
        expect(flat).toContain('LEFT JOIN "Analysis" r ON r.id = a."rootId"');
    });

    it('backfill names each author on shared-platform rows so the router can re-check their choice', async () => {
        mockRedisMget.mockResolvedValue([null]);
        mockQueryRaw.mockResolvedValue([
            { id: 'c-a', ownerId: 'u-a', organizationId: null, textToEmbed: 'A' },
            { id: 'c-b', ownerId: 'u-b', organizationId: null, textToEmbed: 'B' },
            { id: 'c-org', ownerId: 'u-a', organizationId: 'org-1', textToEmbed: 'Org doc' }
        ]);
        mockRouteEmbeddingBatch.mockImplementation(async ({ texts }) => ({
            vectors: texts.map(() => [0.1, 0.2]),
            embeddingModel: 'bge-base-en-v1.5',
            driverId: 'cloudflare'
        }));

        const summary = await backfillMissingChunkVectors({ limit: 25 });

        expect(summary).toEqual({ scanned: 3, updated: 3 });
        const calls = mockRouteEmbeddingBatch.mock.calls.map(([a]) => a);
        const a = calls.find((c) => c.texts.includes('A'));
        expect(a).toMatchObject({ userId: 'u-a', organizationId: null, preferredModel: 'bge-base-en-v1.5' });
        expect(calls.find((c) => c.texts.includes('B')).userId).toBe('u-b');
        const org = calls.find((c) => c.texts.includes('Org doc'));
        expect(org.organizationId).toBe('org-1');
        expect(org.preferredModel).toBeNull();
    });

    it('a choice made after the read fails closed: nothing is written to the chunk', async () => {
        mockRedisMget.mockResolvedValue([null]);
        mockQueryRaw.mockResolvedValue([{ id: 'c-a', ownerId: 'u-a', organizationId: null, textToEmbed: 'A' }]);
        // The router sees the new choice and refuses the platform model.
        mockResolveOrgDriverChain.mockResolvedValue({ isolated: true, drivers: [], skippedReason: 'USER_MODEL_MISMATCH' });
        mockRouteEmbeddingBatch.mockResolvedValue({ vectors: null, embeddingModel: null, driverId: null, skippedReason: 'USER_MODEL_MISMATCH' });

        const summary = await backfillMissingChunkVectors({ limit: 25 });

        expect(summary).toEqual({ scanned: 1, updated: 0 });
        expect(mockExecuteRaw).not.toHaveBeenCalled();
    });

    describe('embedding cache key', () => {
        it('keeps query and passage vectors apart for Gemini and Jina, which embed them differently', () => {
            for (const model of ['gemini/gemini-embedding-001-768', 'jina/jina-embeddings-v3-768']) {
                const query = buildEmbedCacheKey('same text', model, 'rag_query');
                const reuse = buildEmbedCacheKey('same text', model, 'reuse_check');
                const passage = buildEmbedCacheKey('same text', model, 'chunk_index');
                const backfill = buildEmbedCacheKey('same text', model, 'backfill_free_only');
                expect(query).not.toBe(passage);
                expect(query).toBe(reuse);
                expect(passage).toBe(backfill);
            }
        });

        it('leaves models that ignore the task untouched, so their warm cache stays valid', () => {
            expect(buildEmbedCacheKey('t', 'bge-base-en-v1.5', 'rag_query'))
                .toBe(buildEmbedCacheKey('t', 'bge-base-en-v1.5', 'chunk_index'));
            expect(buildEmbedCacheKey('t', 'bge-base-en-v1.5', 'rag_query')).toMatch(/^cache:embed:bin:bge-base-en-v1\.5:768:[0-9a-f]{64}$/);
        });
    });

    it('never reads Redis cache when organization is isolated in lexical_only / zero-driver mode', async () => {
        mockResolveOrgDriverChain.mockResolvedValueOnce({
            isolated: true,
            drivers: [],
            skippedReason: 'ORG_LEXICAL_ONLY'
        });

        const res = await embedText('Confidential text', { organizationId: 'org-lex' });
        expect(res).toBeNull();
        expect(mockRedisMget).not.toHaveBeenCalled();
        expect(mockRouteEmbeddingBatch).not.toHaveBeenCalled();
    });

    it('clears cached probeModel vectors instead of mixing spaces when overflow re-fetch fails', async () => {
        const cachedFloat = Buffer.from(new Float32Array([0.9, 0.1]).buffer).toString('base64');
        mockRedisMget.mockResolvedValue([cachedFloat, null]);
        mockRouteEmbeddingBatch
            .mockResolvedValueOnce({
                vectors: [[0.2, 0.8]],
                embeddingModel: 'voyage/voyage-4-lite-768',
                driverId: 'voyage'
            })
            .mockResolvedValueOnce({
                vectors: null,
                embeddingModel: null,
                driverId: null
            });

        const { vectors, embeddingModel } = await (await import('../../src/services/knowledge/embeddingService.js'))
            .embedBatchWithMeta(['Cached A', 'Uncached B'], { purpose: 'rag_query' });

        expect(embeddingModel).toBe('voyage/voyage-4-lite-768');
        expect(vectors[0]).toBeNull();
        expect(vectors[1]).toEqual([0.2, 0.8]);
    });
});
