import { jest, describe, it, expect, beforeEach } from '@jest/globals';

// Regression: the Personal cap must be enforced where a run is created, after the duplicate
// check (a retried identical submit is not refused) and under a per-user lock (two different
// submits arriving together cannot both read "2 of 3 used"). Real planService, mocked database.

const txCreate = jest.fn(async ({ data }) => data);
const txFindFirst = jest.fn();
const txFindMany = jest.fn();
const txLock = jest.fn().mockResolvedValue([]);
const txUserFind = jest.fn();
const txOrgFirst = jest.fn();

jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => ({ del: jest.fn() }) }));
jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        analysis: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn(), updateMany: jest.fn() },
        $transaction: jest.fn(async (fn) => fn({
            $queryRaw: txLock,
            user: { findUnique: txUserFind },
            organization: { findFirst: txOrgFirst },
            analysis: { findFirst: txFindFirst, findMany: txFindMany, create: txCreate }
        }))
    }
}));
jest.unstable_mockModule('../../src/services/versioning.js', () => ({
    createNextVersion: jest.fn(async (_tx, _rootId, build) => build(1))
}));
jest.unstable_mockModule('../../src/services/quotaService.js', () => ({ assertWithinQuota: jest.fn() }));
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

process.env.BACKEND_URL = 'https://backend.test';
process.env.ENFORCE_PLAN_LIMITS_IN_TEST = 'true';

const { addAnalysisJob } = await import('../../src/services/queueService.js');

// findMany serves two readers: the legacy duplicate lookup (filters on inputHash) and the plan
// counter (filters on trigger "initial"). Answer each on its own terms.
let counted = [];
const answerFindMany = async ({ where }) => (where?.metadata?.path?.[0] === 'trigger' ? counted : []);
const recent = (n) => Array.from({ length: n }, (_, i) => ({ createdAt: new Date(Date.now() - (i + 1) * 3600 * 1000) }));

describe('Personal daily cap at job creation', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        txFindFirst.mockResolvedValue(null);
        counted = [];
        txFindMany.mockImplementation(answerFindMany);
        txUserFind.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null });
        txOrgFirst.mockResolvedValue(null);
        process.env.MOCK_QSTASH = 'false';
    });

    it('queues the third analysis of the day', async () => {
        counted = recent(2);
        await expect(addAnalysisJob('u1', 'build a booking portal for a library', null, {})).resolves.toBeDefined();
        expect(txCreate).toHaveBeenCalledTimes(1);
    });

    it('refuses the fourth, creates no row and queues nothing', async () => {
        counted = recent(3);
        const err = await addAnalysisJob('u1', 'build a booking portal for a library', null, {}).catch((e) => e);
        expect(err.statusCode).toBe(429);
        expect(err.code).toBe('PLAN_001');
        expect(txCreate).not.toHaveBeenCalled();
        expect(publishJSON).not.toHaveBeenCalled();
    });

    it('takes a per-user lock before counting', async () => {
        counted = recent(1);
        await addAnalysisJob('u1', 'build a booking portal for a library', null, {});
        const lockCalls = txLock.mock.calls.map((c) => c.flat().join(' '));
        expect(lockCalls.some((s) => s.includes('pg_advisory_xact_lock'))).toBe(true);
        const keys = txLock.mock.calls.map((c) => c.slice(1)).flat();
        expect(keys).toContain('plan-allowance:u1');
    });

    it('does not refuse Team, however many ran today', async () => {
        txUserFind.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: null });
        counted = recent(40);
        await expect(addAnalysisJob('u1', 'build a booking portal for a library', null, {})).resolves.toBeDefined();
    });

    it('hands back an identical active job instead of refusing it at the cap', async () => {
        const existing = { id: 'job-1', status: 'IN_PROGRESS', userId: 'u1', metadata: {} };
        // First lookup (outside the transaction) finds the active duplicate.
        const prisma = (await import('../../src/config/prisma.js')).default;
        prisma.analysis.findFirst.mockResolvedValueOnce(existing);
        counted = recent(3);
        const job = await addAnalysisJob('u1', 'build a booking portal for a library', null, {});
        expect(job.id).toBe('job-1');
        expect(txCreate).not.toHaveBeenCalled();
    });
});
