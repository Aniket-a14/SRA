import { jest } from '@jest/globals';

// The dashboard list is cached for an hour. Creation was the one mutation that never dropped
// that key, so a new run stayed invisible until the cache aged out. Asserting on the Redis
// DEL rather than on a return value, because the absent call *is* the bug.

const CACHE_KEY = (userId) => `user:analyses:v2:${userId}`;

const redisDel = jest.fn();
const analysisUpdate = jest.fn().mockResolvedValue({ count: 1 });
const findUnique = jest.fn();
const txFindFirst = jest.fn().mockResolvedValue(null);
const txLock = jest.fn().mockResolvedValue(1);

jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: () => ({ del: redisDel })
}));

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        analysis: {
            findFirst: jest.fn().mockResolvedValue(null),
            findUnique,
            updateMany: analysisUpdate
        },
        $transaction: jest.fn(async (fn) => fn({
            $executeRaw: txLock,
            analysis: {
                findFirst: txFindFirst,
                create: jest.fn(async ({ data }) => data)
            }
        }))
    }
}));

jest.unstable_mockModule('../../src/services/versioning.js', () => ({
    createNextVersion: jest.fn(async (_tx, _rootId, build) => build(1))
}));

jest.unstable_mockModule('../../src/services/quotaService.js', () => ({
    assertWithinQuota: jest.fn()
}));

jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderKey: jest.fn().mockResolvedValue({ provider: 'GEMINI', apiKey: 'k', modelName: 'm' })
}));

jest.unstable_mockModule('../../src/services/providers/modelQuotaService.js', () => ({
    isModelExhausted: jest.fn().mockResolvedValue(false)
}));

const publishJSON = jest.fn().mockResolvedValue({ messageId: 'msg-1' });
jest.unstable_mockModule('@upstash/qstash', () => ({
    Client: class { constructor() { this.publishJSON = publishJSON; this.http = { baseUrl: 'https://qstash.upstash.io' }; } }
}));

// Read at module scope by queueService, so it has to exist before the import.
process.env.BACKEND_URL = 'https://backend.test';

const { addAnalysisJob } = await import('../../src/services/queueService.js');

describe('analyses list cache invalidation on create', () => {
    const USER = 'user-1';

    beforeEach(() => {
        jest.clearAllMocks();
        txFindFirst.mockResolvedValue(null);
        publishJSON.mockResolvedValue({ messageId: 'msg-1' });
        findUnique.mockResolvedValue({ id: 'a1', userId: USER, status: 'PENDING', updatedAt: new Date() });
        // Force the real dispatch path rather than the in-process mock queue.
        process.env.MOCK_QSTASH = 'false';
        process.env.NODE_ENV = 'production';
    });

    it('drops the cached list when a run is queued, so it appears while it runs', async () => {
        await addAnalysisJob(USER, 'build a file transfer portal', null, {});

        expect(redisDel).toHaveBeenCalledWith(CACHE_KEY(USER));
    });

    it('invalidates before dispatch, so a slow queue cannot delay the row appearing', async () => {
        let delCalledFirst = false;
        publishJSON.mockImplementation(async () => {
            delCalledFirst = redisDel.mock.calls.length > 0;
            return { messageId: 'msg-1' };
        });

        await addAnalysisJob(USER, 'build a file transfer portal', null, {});

        expect(delCalledFirst).toBe(true);
    });

    it('also drops the cache when dispatch fails and the row is marked FAILED', async () => {
        // The row flips to FAILED here; if the list stays cached the user sees no change at all.
        publishJSON.mockImplementation(async ({ body }) => {
            findUnique.mockResolvedValue({
                id: body.analysisId, userId: USER, status: 'PENDING', updatedAt: new Date(),
                metadata: { workerDispatchId: body.dispatchId, workerDispatchClaimed: false }
            });
            throw new Error('QStash unreachable');
        });

        await expect(addAnalysisJob(USER, 'build a file transfer portal', null, {})).resolves.toMatchObject({ status: 'FAILED', id: expect.any(String) });

        expect(analysisUpdate).toHaveBeenCalled();
        expect(redisDel).toHaveBeenCalledWith(CACHE_KEY(USER));
    });
    it('leaves a claimed job alone when the publish response is lost', async () => {
        publishJSON.mockRejectedValue(new Error('QStash response lost'));
        findUnique.mockResolvedValue({ status: 'IN_PROGRESS' });

        await expect(addAnalysisJob(USER, 'build a file transfer portal', null, {}))
            .resolves.toMatchObject({ status: 'IN_PROGRESS' });
        expect(analysisUpdate).not.toHaveBeenCalled();
    });

    it('reuses a matching active job created by a concurrent tab after acquiring the lock', async () => {
        txFindFirst.mockResolvedValue({ id: 'existing', status: 'IN_PROGRESS' });
        await expect(addAnalysisJob(USER, 'build a file transfer portal', null, {}))
            .resolves.toEqual({ id: 'existing', status: 'IN_PROGRESS' });
        expect(txLock).toHaveBeenCalledTimes(1);
        expect(txFindFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ status: { in: ['PENDING', 'IN_PROGRESS'] } })
        }));
        expect(publishJSON).not.toHaveBeenCalled();
    });

    it('uses different identities for different document formats but ignores transient reuse data', async () => {
        await addAnalysisJob(USER, 'build a file transfer portal', null, { format: 'ieee830', reuseMetadata: { found: true } });
        const first = txFindFirst.mock.calls.at(-1)[0].where.AND[1].metadata.equals;
        await addAnalysisJob(USER, 'build a file transfer portal', null, { format: 'agile-prd' });
        const different = txFindFirst.mock.calls.at(-1)[0].where.AND[1].metadata.equals;
        await addAnalysisJob(USER, 'build a file transfer portal', null, { reuseMetadata: { found: false }, format: 'ieee830' });
        const same = txFindFirst.mock.calls.at(-1)[0].where.AND[1].metadata.equals;
        expect(different).not.toBe(first);
        expect(same).toBe(first);
    });

});
