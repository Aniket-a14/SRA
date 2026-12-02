import { describe, test, expect, jest } from '@jest/globals';
import { Prisma } from '../../src/generated/prisma/index.js';

const mockPublishProgress = jest.fn().mockResolvedValue(undefined);
jest.unstable_mockModule('../../src/services/progressService.js', () => ({
    publishProgress: mockPublishProgress
}));
const { estimateCallCostUsd, recordTokenUsage, getTokenUsageSummary } = await import('../../src/services/tokenUsageService.js');
const {
    resolveQueueDriver,
    enqueuePostgresWorkerJob,
    claimNextPostgresWorkerJob,
    extendPostgresWorkerJobLease,
    completePostgresWorkerJob,
    failPostgresWorkerJob,
    failDeadLetteredAnalyses
} = await import('../../src/services/postgresWorkerQueue.js');

describe('Phase 3: Postgres SKIP LOCKED Worker Queue & Token Observatory', () => {
    test('estimateCallCostUsd computes zero for OLLAMA/LOCAL and static rates for BYOK models', () => {
        expect(estimateCallCostUsd({ provider: 'OLLAMA', modelName: 'qwen2.5:14b', inputTokens: 50000, outputTokens: 10000 })).toBe(0);
        expect(estimateCallCostUsd({ provider: 'GEMINI', modelName: 'gemini-2.5-flash', inputTokens: 1000000, outputTokens: 1000000 })).toBe(2.8);
        expect(estimateCallCostUsd({ provider: 'GEMINI', modelName: 'gemini-2.0-flash', inputTokens: 1000000, outputTokens: 1000000 })).toBe(0.5);
        expect(estimateCallCostUsd({ provider: 'GEMINI', modelName: 'gemini-2.5-flash', usageSource: 'UNAVAILABLE' })).toBeNull();
    });

    test('recordTokenUsage and getTokenUsageSummary aggregate provider/model metrics cleanly without prompts', async () => {
        const stored = [];
        const fakeClient = {
            tokenUsageEvent: {
                create: async ({ data }) => {
                    stored.push({ ...data, createdAt: new Date() });
                    return data;
                },
                findMany: async () => stored
            },
            semanticPipelineCache: {
                aggregate: async () => ({ _sum: { hitCount: 3 } })
            }
        };

        await recordTokenUsage({
            userId: 'u-1',
            provider: 'GROQ',
            modelName: 'llama-3.3-70b-versatile',
            usage: { inputTokens: 1000, outputTokens: 500, cachedTokens: 0, usageSource: 'PROVIDER' },
            latencyMs: 220,
            client: fakeClient
        });

        expect(stored).toHaveLength(1);
        expect(stored[0].prompt).toBeUndefined();

        const summary = await getTokenUsageSummary({ userId: 'u-1', days: 30, client: fakeClient });
        expect(summary.totals.calls).toBe(1);
        expect(summary.totals.inputTokens).toBe(1000);
        expect(summary.totals.outputTokens).toBe(500);
        expect(summary.totals.cacheHits).toBe(0);
        expect(summary.totals.activeSemanticCacheLifetimeHits).toBe(3);
    });

    test('resolveQueueDriver honors QUEUE_DRIVER=postgres without requiring Redis or QStash', () => {
        const prevDriver = process.env.QUEUE_DRIVER;
        const prevMock = process.env.MOCK_QSTASH;
        try {
            delete process.env.MOCK_QSTASH;
            process.env.QUEUE_DRIVER = 'postgres';
            expect(resolveQueueDriver()).toBe('postgres');
            process.env.QUEUE_DRIVER = 'qstash';
            expect(resolveQueueDriver()).toBe('qstash');
        } finally {
            if (prevDriver === undefined) delete process.env.QUEUE_DRIVER;
            else process.env.QUEUE_DRIVER = prevDriver;
            if (prevMock === undefined) delete process.env.MOCK_QSTASH;
            else process.env.MOCK_QSTASH = prevMock;
        }
    });

    test('enqueuePostgresWorkerJob issues pg_notify and claimNextPostgresWorkerJob executes FOR UPDATE SKIP LOCKED transaction', async () => {
        const queries = [];
        const fakeClient = {
            workerJob: {
                upsert: async ({ create }) => ({ id: 'job-1', ...create }),
                findUnique: async () => ({ id: 'job-1', attempts: 3, maxAttempts: 3, availableAt: new Date() }),
                update: async ({ data }) => ({ id: 'job-1', ...data })
            },
            $executeRaw: async () => {
                throw new Error('pg_notify must use $queryRaw because SELECT pg_notify returns a row');
            },
            $queryRaw: async (strings, ...values) => {
                queries.push({ sql: strings.join('?'), values });
                return [{ pg_notify: '' }];
            },
            $transaction: async (fn) => fn({
                $queryRaw: async (strings) => {
                    const sql = strings.join('');
                    expect(sql).toContain('FOR UPDATE SKIP LOCKED');
                    expect(sql).toContain('"status" = \'DEAD\'');
                    expect(sql).toContain('"attempts" >= "maxAttempts"');
                    return [{ id: 'job-1', status: 'CLAIMED' }];
                }
            })
        };

        const enqueued = await enqueuePostgresWorkerJob({
            idempotencyKey: 'disp-1',
            analysisId: 'a-1',
            payload: { analysisId: 'a-1' },
            client: fakeClient
        });
        expect(enqueued.id).toBe('job-1');
        expect(queries.length).toBe(1);
        expect(queries[0].sql).toContain('SELECT pg_notify');

        const claimed = await claimNextPostgresWorkerJob({ workerId: 'w-1', client: fakeClient });
        expect(claimed.status).toBe('CLAIMED');

        const dead = await failPostgresWorkerJob('job-1', 'boom', fakeClient);
        expect(dead.status).toBe('DEAD');
        expect(dead.deadLetterReason).toBe('boom');
    });

    test('getTokenUsageSummary uses Prisma groupBy across all rows and scopes cache hits to window', async () => {
        const groupByCalls = [];
        const cacheAggCalls = [];
        const fakeClient = {
            tokenUsageEvent: {
                groupBy: async (args) => {
                    groupByCalls.push(args);
                    return [{
                        provider: 'OLLAMA',
                        modelName: 'qwen2.5:14b',
                        _count: { _all: 5000 },
                        _sum: { inputTokens: 100000, outputTokens: 50000, cachedTokens: 10000, estimatedCostUsd: 0 }
                    }];
                },
                count: async ({ where }) => (where.status === 'CACHE_HIT' ? 42 : 0)
            },
            semanticPipelineCache: {
                aggregate: async (args) => {
                    cacheAggCalls.push(args);
                    return { _sum: { hitCount: 14 } };
                }
            }
        };

        const summary = await getTokenUsageSummary({ userId: 'u-1', days: 7, client: fakeClient });
        expect(groupByCalls).toHaveLength(1);
        expect(summary.totals.calls).toBe(5000);
        expect(summary.totals.cacheHits).toBe(42);
        expect(summary.totals.activeSemanticCacheLifetimeHits).toBe(14);
        expect(cacheAggCalls[0].where.lastHitAt.gte).toBeInstanceOf(Date);
    });

    test('extendPostgresWorkerJobLease and completePostgresWorkerJob fence by lockedBy workerId', async () => {
        const updateManyCalls = [];
        const fakeClient = {
            workerJob: {
                updateMany: async (args) => {
                    updateManyCalls.push(args);
                    return { count: args.where.lockedBy === 'w-owner' ? 1 : 0 };
                }
            }
        };

        expect(await extendPostgresWorkerJobLease({ jobId: 'job-1', workerId: 'w-owner', client: fakeClient })).toEqual({ count: 1 });
        expect(await extendPostgresWorkerJobLease({ jobId: 'job-1', workerId: 'w-stale', client: fakeClient })).toEqual({ count: 0 });
        expect(await completePostgresWorkerJob('job-1', 'w-owner', fakeClient)).toEqual({ count: 1 });
        expect(await completePostgresWorkerJob('job-1', 'w-stale', fakeClient)).toEqual({ count: 0 });
        expect(updateManyCalls[2].where).toMatchObject({ id: 'job-1', status: 'CLAIMED', lockedBy: 'w-owner' });

        // Stale worker cannot mark a reclaimed job FAILED/DEAD
        const fencedClient = {
            workerJob: {
                findUnique: async () => ({ id: 'job-1', status: 'CLAIMED', lockedBy: 'w-owner', attempts: 1, maxAttempts: 3 }),
                updateMany: async ({ where }) => ({ count: where.lockedBy === 'w-owner' ? 1 : 0 })
            }
        };
        expect(await failPostgresWorkerJob('job-1', 'timeout', { claimToken: 'w-stale', client: fencedClient })).toBeNull();
        const failed = await failPostgresWorkerJob('job-1', 'boom', { claimToken: 'w-owner', client: fencedClient });
        expect(failed.status).toBe('FAILED');
    });

    test('estimateCallCostUsd prices normalized Claude input + cacheWrite + cacheRead tokens without undercounting uncached input', () => {
        // 100k uncached + 100k cacheRead + 100k cacheWrite -> normalized inputTokens=300k
        const claudeCost = estimateCallCostUsd({
            provider: 'CLAUDE',
            modelName: 'claude-sonnet-4-6',
            inputTokens: 300000,
            cacheWriteTokens: 100000,
            cachedTokens: 100000,
            outputTokens: 0
        });
        expect(claudeCost).toBeGreaterThan(0);
        const uncachedOnly = estimateCallCostUsd({
            provider: 'CLAUDE',
            modelName: 'claude-sonnet-4-6',
            inputTokens: 100000,
            outputTokens: 0
        });
        expect(claudeCost).toBeGreaterThan(uncachedOnly);
    });

    test('failDeadLetteredAnalyses selects only current dead analysis jobs before limiting its batch', async () => {
        const queryRaw = jest.fn(async (parts, ...values) => {
            const { text: sql } = Prisma.sql(parts, ...values);
            expect(sql).toMatch(/JOIN\s+LATERAL[\s\S]*workerDispatchId[\s\S]*status" = 'DEAD'[\s\S]*LIMIT 500/);
            return [{
                id: 'a-stuck', status: 'IN_PROGRESS', stateVersion: 2,
                metadata: { workerDispatchId: 'disp-current' }, deadLetterReason: 'current crash'
            }];
        });
        const updateMany = jest.fn().mockResolvedValue({ count: 1 });
        const fakeClient = {
            $queryRaw: queryRaw,
            analysis: { updateMany }
        };

        await expect(failDeadLetteredAnalyses(fakeClient)).resolves.toBe(1);
        expect(queryRaw).toHaveBeenCalledTimes(1);
        expect(updateMany).toHaveBeenCalledTimes(1);
        expect(updateMany).toHaveBeenCalledWith({
            where: { id: 'a-stuck', status: 'IN_PROGRESS', stateVersion: 2 },
            data: expect.objectContaining({
                status: 'FAILED', metadata: expect.objectContaining({ failureReason: 'current crash' })
            })
        });
        expect(updateMany).not.toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ id: 'a-resumed' })
        }));
    });

    test('counts committed dead-letter failures even if progress publication rejects', async () => {
        const updateMany = jest.fn()
            .mockRejectedValueOnce(new Error('database disconnected'))
            .mockResolvedValueOnce({ count: 0 })
            .mockResolvedValueOnce({ count: 1 });
        const fakeClient = {
            $queryRaw: jest.fn().mockResolvedValue(
                ['write-failed', 'superseded', 'committed'].map((id) => ({ id, status: 'PENDING', stateVersion: 0 }))
            ),
            analysis: { updateMany }
        };
        mockPublishProgress.mockRejectedValueOnce(new Error('progress disconnected'));

        await expect(failDeadLetteredAnalyses(fakeClient)).resolves.toBe(1);
        expect(updateMany).toHaveBeenCalledTimes(3);
        expect(mockPublishProgress).toHaveBeenCalledTimes(1);
        expect(mockPublishProgress).toHaveBeenCalledWith('committed', expect.objectContaining({ status: 'FAILED' }));
    });
});
