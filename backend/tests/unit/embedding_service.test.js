import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockEmbedContent = jest.fn();
const mockBatchEmbedContents = jest.fn();
const mockGetGenerativeModel = jest.fn(() => ({
    embedContent: mockEmbedContent,
    batchEmbedContents: mockBatchEmbedContents
}));

const mockRedisGet = jest.fn();
const mockRedisMget = jest.fn();
const mockRedisSet = jest.fn().mockResolvedValue('OK');

const mockQueryRaw = jest.fn();
const mockExecuteRaw = jest.fn();

jest.unstable_mockModule('../../src/config/gemini.js', () => ({
    genAI: { getGenerativeModel: mockGetGenerativeModel }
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

const { embedText, embedBatch, backfillMissingChunkVectors } = await import('../../src/services/knowledge/embeddingService.js');

describe('embeddingService batching, mget cache, input cap & vector backfill', () => {
    const prevEnv = { ...process.env };

    beforeEach(() => {
        process.env = {
            ...prevEnv,
            MOCK_AI: 'false',
            GEMINI_EMBEDDING_MODEL: 'gemini-embedding-001',
            GEMINI_EMBEDDING_DIMENSIONS: '768'
        };
        mockEmbedContent.mockReset();
        mockBatchEmbedContents.mockReset();
        mockGetGenerativeModel.mockClear();
        mockRedisGet.mockReset().mockResolvedValue(null);
        mockRedisMget.mockReset();
        mockRedisSet.mockReset().mockResolvedValue('OK');
        mockQueryRaw.mockReset();
        mockExecuteRaw.mockReset().mockResolvedValue(1);
    });

    afterEach(() => {
        process.env = prevEnv;
    });

    it('truncates inputs beyond 24,000 characters before embedding', async () => {
        mockEmbedContent.mockResolvedValue({ embedding: { values: [0.5, 0.5] } });
        const longInput = 'x'.repeat(30000);

        await embedText(longInput);

        const sentText = mockEmbedContent.mock.calls[0][0].content.parts[0].text;
        expect(sentText).toHaveLength(24000);
    });

    it('uses redis.mget and splits >100 cache misses into <=100 batchEmbedContents slices', async () => {
        const inputs = Array.from({ length: 150 }, (_, i) => `Requirement chunk ${i}`);
        // Cache hit on index 0 only
        const cachedFloat = Buffer.from(new Float32Array([0.9, 0.1]).buffer).toString('base64');
        const mgetRow = Array(150).fill(null);
        mgetRow[0] = cachedFloat;
        mockRedisMget.mockResolvedValue(mgetRow);

        // 149 uncached items => slice 1 of 100 + slice 2 of 49
        mockBatchEmbedContents
            .mockResolvedValueOnce({ embeddings: Array.from({ length: 100 }, () => ({ values: [0.1, 0.2] })) })
            .mockResolvedValueOnce({ embeddings: Array.from({ length: 49 }, () => ({ values: [0.3, 0.4] })) });

        const vectors = await embedBatch(inputs);

        expect(vectors).toHaveLength(150);
        expect(vectors[0][0]).toBeCloseTo(0.9, 5);
        expect(vectors[149][0]).toBeCloseTo(0.3, 5);
        expect(mockRedisMget).toHaveBeenCalledTimes(1);
        expect(mockBatchEmbedContents).toHaveBeenCalledTimes(2);
        expect(mockBatchEmbedContents.mock.calls[0][0].requests).toHaveLength(100);
        expect(mockBatchEmbedContents.mock.calls[1][0].requests).toHaveLength(49);
    });

    it('backfillMissingChunkVectors embeds NULL active finalized chunks and updates embedding + embeddingModel', async () => {
        mockRedisMget.mockResolvedValue([null, null]);
        mockQueryRaw.mockResolvedValue([
            { id: 'c-null-1', textToEmbed: 'Feature: Auth' },
            { id: 'c-null-2', textToEmbed: 'Feature: Audit' }
        ]);
        mockBatchEmbedContents.mockResolvedValue({
            embeddings: [{ values: [0.11, 0.22] }, { values: [0.33, 0.44] }]
        });

        const summary = await backfillMissingChunkVectors({ analysisId: 'a-1', limit: 25 });

        expect(summary).toEqual({ scanned: 2, updated: 2 });
        expect(mockQueryRaw).toHaveBeenCalledTimes(1);
        expect(mockExecuteRaw).toHaveBeenCalledTimes(1);
        const updateSql = mockExecuteRaw.mock.calls[0][0].join('?');
        expect(updateSql).toContain('"embeddingModel"');
        expect(updateSql).toContain('"isActive" = true');
    });
});
