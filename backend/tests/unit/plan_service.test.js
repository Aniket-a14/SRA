import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals';

// assertWithinPlanAllowance short-circuits under NODE_ENV=test so the rest of the suite is not
// affected. This file turns enforcement on explicitly.
const ORIGINAL_ENV = { ...process.env };
process.env.ENFORCE_PLAN_LIMITS_IN_TEST = 'true';

const userFindUnique = jest.fn();
const orgFindFirst = jest.fn();
const analysisFindMany = jest.fn();
const db = {
    user: { findUnique: userFindUnique },
    organization: { findFirst: orgFindFirst },
    analysis: { findMany: analysisFindMany }
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: db }));

const {
    PERSONAL_DAILY_ANALYSES,
    PLAN_WINDOW_MS,
    TEAM_GRACE_MS,
    resolveAnalysisAllowance,
    assertWithinPlanAllowance,
    getPlanUsage
} = await import('../../src/services/planService.js');
const { ErrorCodes } = await import('../../src/utils/errorCodes.js');

const NOW = new Date('2026-12-09T12:00:00.000Z');
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3600 * 1000);
const rows = (...hours) => hours.map((h) => ({ createdAt: hoursAgo(h) }));

describe('plan allowance', () => {
    beforeEach(() => {
        jest.resetAllMocks();
        userFindUnique.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null });
        orgFindFirst.mockResolvedValue(null);
        analysisFindMany.mockResolvedValue([]);
    });

    afterAll(() => {
        process.env = ORIGINAL_ENV;
    });

    it('caps Personal at 3 analyses per day', () => {
        expect(PERSONAL_DAILY_ANALYSES).toBe(3);
    });

    describe('resolveAnalysisAllowance', () => {
        it('treats a plain account as limited', async () => {
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toEqual({ unlimited: false, source: null });
        });

        it('lets an active Team subscriber through', async () => {
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: new Date(NOW.getTime() + 86400000) });
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toEqual({ unlimited: true, source: 'team' });
        });

        it('lets a Team account with no recorded end through (granted by ops)', async () => {
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: null });
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toMatchObject({ unlimited: true });
        });

        it('keeps Team through the grace window after the paid period, then drops it', async () => {
            const justEnded = new Date(NOW.getTime() - TEAM_GRACE_MS + 60000);
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: justEnded });
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toMatchObject({ unlimited: true });

            const longEnded = new Date(NOW.getTime() - TEAM_GRACE_MS - 60000);
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: longEnded });
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toMatchObject({ unlimited: false });
        });

        it('lets organization owners and members through, trial organizations included', async () => {
            orgFindFirst.mockResolvedValue({ id: 'org-1' });
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toEqual({ unlimited: true, source: 'organization' });
        });

        it('asks for owner or member, and excludes only cancelled or suspended organizations', async () => {
            await resolveAnalysisAllowance('u1', { db, now: NOW });
            const where = orgFindFirst.mock.calls[0][0].where;
            expect(where.AND[0]).toEqual({ OR: [{ ownerId: 'u1' }, { members: { some: { userId: 'u1' } } }] });
            expect(where.AND[1].NOT.billing.is.OR).toEqual([{ status: 'CANCELED' }, { onboardingStatus: 'SUSPENDED' }]);
        });
    });

    describe('assertWithinPlanAllowance', () => {
        it('allows a Personal user below the cap', async () => {
            analysisFindMany.mockResolvedValue(rows(5, 3));
            await expect(assertWithinPlanAllowance('u1', { db, now: NOW })).resolves.toBeUndefined();
        });

        it('refuses the 4th analysis in 24 hours with a 429 and the plan error code', async () => {
            analysisFindMany.mockResolvedValue(rows(20, 10, 2));
            const err = await assertWithinPlanAllowance('u1', { db, now: NOW }).catch((e) => e);
            expect(err.statusCode).toBe(429);
            expect(err.code).toBe(ErrorCodes.PLAN_LIMIT_REACHED);
            expect(err.message).toMatch(/3 analyses for today on the Personal plan/);
            expect(err.message).toMatch(/Upgrade to Team for unlimited analyses/);
            // The oldest of the three (20 hours ago) frees a slot in 4 hours.
            expect(err.retryAfter).toBe(4 * 3600);
            expect(err.message).toMatch(/about 4 hours/);
        });

        it('reports minutes when the next slot is less than an hour away', async () => {
            analysisFindMany.mockResolvedValue(rows(23.5, 10, 2));
            const err = await assertWithinPlanAllowance('u1', { db, now: NOW }).catch((e) => e);
            expect(err.message).toMatch(/about 30 minutes/);
            expect(err.retryAfter).toBe(1800);
        });

        it('waits for the right row when more than the cap sit inside the window', async () => {
            // 5 analyses (made before the cap existed). Back under 3 only after the 3rd oldest leaves.
            analysisFindMany.mockResolvedValue(rows(22, 18, 12, 6, 1));
            const err = await assertWithinPlanAllowance('u1', { db, now: NOW }).catch((e) => e);
            expect(err.retryAfter).toBe(12 * 3600);
        });

        it('never refuses Team, or an organization member, and does not even count', async () => {
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: null });
            await assertWithinPlanAllowance('u1', { db, now: NOW });
            userFindUnique.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null });
            orgFindFirst.mockResolvedValue({ id: 'org-1' });
            await assertWithinPlanAllowance('u1', { db, now: NOW });
            expect(analysisFindMany).not.toHaveBeenCalled();
        });

        it('counts only generation starts: not drafts, failed runs, edits, imports or refinements', async () => {
            await assertWithinPlanAllowance('u1', { db, now: NOW });
            const where = analysisFindMany.mock.calls[0][0].where;
            expect(where.userId).toBe('u1');
            expect(where.status).toEqual({ notIn: ['DRAFT', 'FAILED'] });
            expect(where.metadata).toEqual({ path: ['trigger'], equals: 'initial' });
            expect(where.createdAt.gte).toEqual(new Date(NOW.getTime() - PLAN_WINDOW_MS));
        });

        it('is a no-op under the test environment unless enforcement is switched on', async () => {
            delete process.env.ENFORCE_PLAN_LIMITS_IN_TEST;
            analysisFindMany.mockResolvedValue(rows(1, 2, 3));
            await expect(assertWithinPlanAllowance('u1', { db, now: NOW })).resolves.toBeUndefined();
            expect(userFindUnique).not.toHaveBeenCalled();
            process.env.ENFORCE_PLAN_LIMITS_IN_TEST = 'true';
        });
    });

    describe('getPlanUsage', () => {
        it('reports used, remaining and the reset time for Personal', async () => {
            analysisFindMany.mockResolvedValue(rows(20, 10, 2));
            const usage = await getPlanUsage('u1', { db, now: NOW });
            expect(usage).toMatchObject({ plan: 'PERSONAL', unlimited: false, limit: 3, used: 3, remaining: 0 });
            expect(usage.resetsAt).toBe(new Date(hoursAgo(20).getTime() + PLAN_WINDOW_MS).toISOString());
        });

        it('has no reset time while a slot is free', async () => {
            analysisFindMany.mockResolvedValue(rows(2));
            await expect(getPlanUsage('u1', { db, now: NOW })).resolves.toMatchObject({ used: 1, remaining: 2, resetsAt: null });
        });

        it('reports unlimited for Team and Organization', async () => {
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: null });
            await expect(getPlanUsage('u1', { db, now: NOW })).resolves.toMatchObject({ plan: 'TEAM', unlimited: true, limit: null });
            userFindUnique.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null });
            orgFindFirst.mockResolvedValue({ id: 'o' });
            await expect(getPlanUsage('u1', { db, now: NOW })).resolves.toMatchObject({ plan: 'ORGANIZATION', unlimited: true });
        });
    });
});
