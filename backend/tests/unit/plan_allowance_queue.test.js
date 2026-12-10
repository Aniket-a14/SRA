import { jest, describe, it, expect, beforeEach } from '@jest/globals';

// Regression: the plan gate must run where a run is created, after the duplicate check (a
// retried identical submit is not refused) and under a per-user lock (two different submits
// arriving together cannot both read "2 of 3 used"), and the ledger row must be written in the
// same transaction as the document. Real planService, mocked database.

const txCreate = jest.fn(async ({ data }) => data);
const txFindFirst = jest.fn();
const txFindMany = jest.fn();
const txLock = jest.fn().mockResolvedValue([]);
const txUserFind = jest.fn();
const txOrgMany = jest.fn();
const txOrgUnique = jest.fn();
const txProjectUnique = jest.fn();
const txTeamMemberMany = jest.fn();
const txUseMany = jest.fn();
const txUseCreate = jest.fn();

jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => ({ del: jest.fn() }) }));
jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        analysis: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), findUnique: jest.fn(), updateMany: jest.fn() },
        $transaction: jest.fn(async (fn) => fn({
            $queryRaw: txLock,
            user: { findUnique: txUserFind },
            organization: { findMany: txOrgMany, findUnique: txOrgUnique },
            project: { findUnique: txProjectUnique },
            teamMember: { findMany: txTeamMemberMany },
            analysisAllowanceUse: { findMany: txUseMany, create: txUseCreate },
            analysis: { findFirst: txFindFirst, findMany: txFindMany, create: txCreate }
        }))
    }
}));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    analysisAccessWhere: jest.fn(),
    assertAnalysisAccess: jest.fn(),
    assertProjectAccess: jest.fn(),
    invalidateProjectMembersCaches: jest.fn()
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

const TEXT = 'build a booking portal for a library';
const recent = (n) => Array.from({ length: n }, (_, i) => ({ analysisId: `old-${i}`, createdAt: new Date(Date.now() - (i + 1) * 3600 * 1000) }));
const day = 24 * 3600 * 1000;
const orgRow = (endsInDays, billing = {}) => ({
    id: 'org-1',
    createdAt: new Date(Date.now() - 2 * day),
    billing: { status: 'TRIALING', onboardingStatus: 'NEEDS_SETUP', trialEndsAt: new Date(Date.now() + endsInDays * day), ...billing }
});

describe('plan gate at job creation', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        txFindFirst.mockResolvedValue(null);
        txFindMany.mockResolvedValue([]); // duplicate lookup and failed-run lookup find nothing
        txUserFind.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null });
        txOrgMany.mockResolvedValue([]);
        txOrgUnique.mockResolvedValue(null);
        txProjectUnique.mockResolvedValue(null);
        txTeamMemberMany.mockResolvedValue([]);
        txUseMany.mockResolvedValue([]);
        process.env.MOCK_QSTASH = 'false';
    });

    describe('Personal cap', () => {
        it('queues the third analysis of the day and writes its ledger row in the same transaction', async () => {
            txUseMany.mockResolvedValue(recent(2));
            await expect(addAnalysisJob('u1', TEXT, null, {})).resolves.toBeDefined();
            expect(txCreate).toHaveBeenCalledTimes(1);
            const createdId = txCreate.mock.calls[0][0].data.id;
            expect(txUseCreate).toHaveBeenCalledWith({ data: { userId: 'u1', analysisId: createdId } });
        });

        it('refuses the fourth, creates no row, writes no ledger row and queues nothing', async () => {
            txUseMany.mockResolvedValue(recent(3));
            const err = await addAnalysisJob('u1', TEXT, null, {}).catch((e) => e);
            expect(err.statusCode).toBe(429);
            expect(err.code).toBe('PLAN_001');
            expect(txCreate).not.toHaveBeenCalled();
            expect(txUseCreate).not.toHaveBeenCalled();
            expect(publishJSON).not.toHaveBeenCalled();
        });

        it('takes a per-user lock before counting', async () => {
            txUseMany.mockResolvedValue(recent(1));
            await addAnalysisJob('u1', TEXT, null, {});
            expect(txLock.mock.calls.map((c) => c.slice(1)).flat()).toContain('plan-allowance:u1');
        });

        it('does not refuse Team, and writes no ledger row for it', async () => {
            txUserFind.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: null });
            txUseMany.mockResolvedValue(recent(40));
            await expect(addAnalysisJob('u1', TEXT, null, {})).resolves.toBeDefined();
            expect(txUseCreate).not.toHaveBeenCalled();
        });

        it('hands back an identical active job instead of refusing it at the cap', async () => {
            const existing = { id: 'job-1', status: 'IN_PROGRESS', userId: 'u1', metadata: {} };
            const prisma = (await import('../../src/config/prisma.js')).default;
            prisma.analysis.findFirst.mockResolvedValueOnce(existing);
            txUseMany.mockResolvedValue(recent(3));
            const job = await addAnalysisJob('u1', TEXT, null, {});
            expect(job.id).toBe('job-1');
            expect(txCreate).not.toHaveBeenCalled();
            expect(txUseCreate).not.toHaveBeenCalled();
        });
    });

    describe('suite runs count once', () => {
        it('skips the check, the lock and the ledger when the run was already accepted', async () => {
            txUseMany.mockResolvedValue(recent(3)); // would be refused if it were checked
            await expect(addAnalysisJob('u1', TEXT, null, {}, null, null, { chargeAllowance: false })).resolves.toBeDefined();
            expect(txCreate).toHaveBeenCalledTimes(1);
            expect(txUseCreate).not.toHaveBeenCalled();
            expect(txLock.mock.calls.map((c) => c.slice(1)).flat()).not.toContain('plan-allowance:u1');
        });

        it('still skips a spent organization check for later documents of an accepted run', async () => {
            txOrgUnique.mockResolvedValue(orgRow(-1));
            await expect(addAnalysisJob('u1', TEXT, null, { organizationId: 'org-1' }, null, null, { chargeAllowance: false })).resolves.toBeDefined();
        });
    });

    describe('organization trial', () => {
        it('queues work in an organization that is inside its trial, with no ledger row', async () => {
            txOrgUnique.mockResolvedValue(orgRow(3));
            await expect(addAnalysisJob('u1', TEXT, null, { organizationId: 'org-1' })).resolves.toBeDefined();
            expect(txUseCreate).not.toHaveBeenCalled();
        });

        it('refuses new analyses in an organization whose trial ended, even for a Team subscriber', async () => {
            txUserFind.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: null });
            txOrgUnique.mockResolvedValue(orgRow(-1));
            const err = await addAnalysisJob('u1', TEXT, null, { organizationId: 'org-1' }).catch((e) => e);
            expect(err.statusCode).toBe(402);
            expect(err.code).toBe('PLAN_002');
            expect(txCreate).not.toHaveBeenCalled();
            expect(publishJSON).not.toHaveBeenCalled();
        });

        it('lets the organization become paid and work again with no code change', async () => {
            txOrgUnique.mockResolvedValue(orgRow(-5, { status: 'MANUAL' }));
            await expect(addAnalysisJob('u1', TEXT, null, { organizationId: 'org-1' })).resolves.toBeDefined();
        });
    });

    describe('team shared workspace gating', () => {
        it('passes the team owner to planService for non-org team projects and covers seated members without charging their Personal quota', async () => {
            txProjectUnique.mockResolvedValue({ team: { ownerId: 'owner-1', organizationId: null } });
            txUserFind.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
            txTeamMemberMany.mockResolvedValue([{ userId: 'u2', role: 'EDITOR' }]);
            txUseMany.mockResolvedValue(recent(3)); // requester's own Personal quota is spent

            await expect(addAnalysisJob('u2', TEXT, 'proj-team', {})).resolves.toBeDefined();
            expect(txUserFind).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'owner-1' } }));
            expect(txUseCreate).not.toHaveBeenCalled();
        });

        it('refuses with 402 when the team owner has Pro, Personal, or lapsed Team', async () => {
            txProjectUnique.mockResolvedValue({ team: { ownerId: 'owner-1', organizationId: null } });
            txUserFind.mockResolvedValue({ plan: 'PRO', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });

            const err = await addAnalysisJob('u2', TEXT, 'proj-team', {}).catch((e) => e);
            expect(err.statusCode).toBe(402);
            expect(err.code).toBe('PLAN_002');
            expect(txCreate).not.toHaveBeenCalled();
            expect(publishJSON).not.toHaveBeenCalled();
        });

        it('does not treat an organization team as a personal Team workspace', async () => {
            txProjectUnique.mockResolvedValue({ team: { ownerId: 'owner-1', organizationId: 'org-1' } });
            txUserFind.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0 });
            txOrgUnique.mockResolvedValue(orgRow(3));

            await expect(addAnalysisJob('u2', TEXT, 'proj-org-team', { organizationId: 'org-1' })).resolves.toBeDefined();
        });
    });
});
