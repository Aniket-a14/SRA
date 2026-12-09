import { jest } from '@jest/globals';

// The dashboard list is cached for an hour. Creation was the one mutation that never dropped
// that key, so a new run stayed invisible until the cache aged out. Asserting on the Redis
// DEL rather than on a return value, because the absent call *is* the bug.

const CACHE_KEY = (userId) => `user:analyses:v2:${userId}`;

const redisDel = jest.fn();
const analysisUpdate = jest.fn().mockResolvedValue({ count: 1 });
const findFirst = jest.fn().mockResolvedValue(null);
const findMany = jest.fn().mockResolvedValue([]);
const findUnique = jest.fn();
const txFindFirst = jest.fn().mockResolvedValue(null);
const txFindMany = jest.fn().mockResolvedValue([]);
const txLock = jest.fn().mockResolvedValue([]);

jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: () => ({ del: redisDel })
}));

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        analysis: {
            findFirst,
            findMany,
            findUnique,
            updateMany: analysisUpdate
        },
        $transaction: jest.fn(async (fn) => fn({
            $queryRaw: txLock,
            analysis: {
                findFirst: txFindFirst,
                findMany: txFindMany,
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

// Plan cap has its own tests (plan_service, plan_allowance_queue). This file runs with
// NODE_ENV=production, so stub it to keep these cases about cache invalidation.
jest.unstable_mockModule('../../src/services/planService.js', () => ({
    assertWithinPlanAllowance: jest.fn().mockResolvedValue({ limited: false }),
    recordAllowanceUse: jest.fn()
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

const { addAnalysisJob, enqueueContinuation, resumeAnalysisJob } = await import('../../src/services/queueService.js');

describe('analyses list cache invalidation on create', () => {
    const USER = 'user-1';

    beforeEach(() => {
        jest.clearAllMocks();
        findFirst.mockResolvedValue(null);
        findMany.mockResolvedValue([]);
        txFindFirst.mockResolvedValue(null);
        txFindMany.mockResolvedValue([]);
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

    it('normalizes undefined projectId to null in the active-job lookup', async () => {
        await addAnalysisJob(USER, 'build a file transfer portal', undefined, { format: 'ieee830' });
        expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ projectId: null, parentId: null })
        }));
    });

    it('reuses a matching legacy active row lacking settingsHash, without collapsing mismatched settings', async () => {
        findMany.mockResolvedValueOnce([{
            id: 'legacy-different',
            status: 'IN_PROGRESS',
            rootId: 'legacy-different',
            metadata: { promptSettings: { format: 'agile-prd' } }
        }]);
        await addAnalysisJob(USER, 'build a file transfer portal', null, { format: 'ieee830' });
        expect(publishJSON).toHaveBeenCalledTimes(1);

        jest.clearAllMocks();
        findFirst.mockResolvedValue(null);
        findMany.mockResolvedValueOnce([{
            id: 'legacy-match',
            status: 'PENDING',
            rootId: 'legacy-match',
            metadata: { promptSettings: { format: 'ieee830', reuseMetadata: { found: true } } }
        }]);
        await expect(addAnalysisJob(USER, 'build a file transfer portal', null, { format: 'ieee830' }))
            .resolves.toEqual({ id: 'legacy-match', status: 'PENDING' });
        expect(publishJSON).not.toHaveBeenCalled();
    });

    it('recomputes settingsHash when resuming with a replacement model so old-model submits do not match it', async () => {
        await addAnalysisJob(USER, 'build a file transfer portal', null, { modelProvider: 'GEMINI', modelName: 'old-model' });
        const originalHash = txFindFirst.mock.calls.at(-1)[0].where.AND[1].metadata.equals;

        await addAnalysisJob(USER, 'build a file transfer portal', null, { modelProvider: 'GEMINI', modelName: 'new-model' });
        const newModelHash = txFindFirst.mock.calls.at(-1)[0].where.AND[1].metadata.equals;

        findUnique.mockResolvedValueOnce({
            id: 'failed-1',
            userId: USER,
            status: 'FAILED',
            inputText: 'build a file transfer portal',
            projectId: null,
            parentId: null,
            rootId: 'failed-1',
            updatedAt: new Date(),
            resultQuality: 'NONE',
            metadata: {
                inputHash: 'existing-input-hash',
                settingsHash: originalHash,
                promptSettings: { modelProvider: 'GEMINI', modelName: 'old-model' },
                failureReason: 'quota exceeded'
            }
        });

        await resumeAnalysisJob(USER, 'failed-1', { modelProvider: 'GEMINI', modelName: 'new-model' });

        expect(analysisUpdate).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                status: 'PENDING',
                metadata: expect.objectContaining({
                    settingsHash: newModelHash,
                    promptSettings: { modelProvider: 'GEMINI', modelName: 'new-model' }
                })
            })
        }));
        expect(newModelHash).not.toBe(originalHash);
    });

});

it('does not queue a fallback if a different execution owns the dispatch by handoff time', async () => {
    findUnique.mockResolvedValue({
        id: 'a1', status: 'IN_PROGRESS', metadata: { workerDispatchId: 'dispatch-1', workerExecutionToken: 'owner-2' }
    });

    await expect(enqueueContinuation({
        analysisId: 'a1',
        userId: 'user-1',
        expectedWorker: { dispatchId: 'dispatch-1', executionToken: 'owner-1' }
    }, 'quota_fallback')).rejects.toMatchObject({ code: 'LEASE_ABORTED', statusCode: 409 });
    expect(analysisUpdate).not.toHaveBeenCalled();
    expect(publishJSON).not.toHaveBeenCalled();
});
