import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals';

// assertWithinPlanAllowance short-circuits under NODE_ENV=test so the rest of the suite is not
// affected. This file turns enforcement on explicitly.
const ORIGINAL_ENV = { ...process.env };
process.env.ENFORCE_PLAN_LIMITS_IN_TEST = 'true';

const userFindUnique = jest.fn();
const orgFindMany = jest.fn();
const orgFindUnique = jest.fn();
const teamMemberFindMany = jest.fn();
const useFindMany = jest.fn();
const useCreate = jest.fn();
const useDeleteMany = jest.fn();
const analysisFindMany = jest.fn();
const db = {
    user: { findUnique: userFindUnique },
    organization: { findMany: orgFindMany, findUnique: orgFindUnique },
    teamMember: { findMany: teamMemberFindMany },
    analysisAllowanceUse: { findMany: useFindMany, create: useCreate, deleteMany: useDeleteMany },
    analysis: { findMany: analysisFindMany }
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: db }));

const {
    PERSONAL_DAILY_ANALYSES,
    PLAN_WINDOW_MS,
    TEAM_BASE_SEATS,
    TEAM_GRACE_MS,
    TEAM_VIEWER_CAP,
    TRIAL_DAYS,
    countTeamSeatsUsed,
    evaluateOrgAccess,
    getTeamRoster,
    resolveAnalysisAllowance,
    assertWithinPlanAllowance,
    assertSuiteAllowance,
    SUITE_PLAN_MESSAGE,
    recordAllowanceUse,
    getPlanUsage,
    pruneAllowanceUses,
    isTeamActive,
    isTeamPlanActive,
    teamSeatHolders
} = await import('../../src/services/planService.js');
const { ErrorCodes } = await import('../../src/utils/errorCodes.js');

const NOW = new Date('2026-12-09T12:00:00.000Z');
const DAY = 24 * 3600 * 1000;
const hoursAgo = (h) => new Date(NOW.getTime() - h * 3600 * 1000);
const uses = (...hours) => hours.map((h, i) => ({ analysisId: `a${i}`, createdAt: hoursAgo(h) }));
const org = (billing, createdDaysAgo = 1) => ({ id: 'org-1', createdAt: new Date(NOW.getTime() - createdDaysAgo * DAY), billing });
const trialing = (endsInDays) => ({ status: 'TRIALING', onboardingStatus: 'NEEDS_SETUP', trialEndsAt: new Date(NOW.getTime() + endsInDays * DAY) });

describe('plan allowance', () => {
    beforeEach(() => {
        jest.resetAllMocks();
        userFindUnique.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null });
        orgFindMany.mockResolvedValue([]);
        orgFindUnique.mockResolvedValue(null);
        teamMemberFindMany.mockResolvedValue([]);
        useFindMany.mockResolvedValue([]);
        analysisFindMany.mockResolvedValue([]);
    });

    afterAll(() => {
        process.env = ORIGINAL_ENV;
    });

    it('caps Personal at 3 a day and trials last 7 days', () => {
        expect(PERSONAL_DAILY_ANALYSES).toBe(3);
        expect(TRIAL_DAYS).toBe(7);
    });

    describe('isTeamActive', () => {
        it('is active for PRO and TEAM while paid, through grace, and with no end date; never for Personal', () => {
            expect(isTeamActive({ plan: 'TEAM', planPeriodEnd: new Date(NOW.getTime() + DAY) }, NOW)).toBe(true);
            expect(isTeamActive({ plan: 'PRO', planPeriodEnd: new Date(NOW.getTime() + DAY) }, NOW)).toBe(true);
            expect(isTeamActive({ plan: 'TEAM', planPeriodEnd: hoursAgo(47) }, NOW)).toBe(true);
            expect(isTeamActive({ plan: 'PRO', planPeriodEnd: hoursAgo(47) }, NOW)).toBe(true);
            expect(isTeamActive({ plan: 'TEAM', planPeriodEnd: hoursAgo(49) }, NOW)).toBe(false);
            expect(isTeamActive({ plan: 'PRO', planPeriodEnd: hoursAgo(49) }, NOW)).toBe(false);
            expect(isTeamActive({ plan: 'TEAM', planPeriodEnd: null }, NOW)).toBe(true);
            expect(isTeamActive({ plan: 'PRO', planPeriodEnd: null }, NOW)).toBe(true);
            expect(isTeamActive({ plan: 'PERSONAL', planPeriodEnd: null }, NOW)).toBe(false);
            expect(isTeamActive(null, NOW)).toBe(false);
        });

        it('isTeamPlanActive is true only for TEAM, never for PRO or PERSONAL', () => {
            expect(isTeamPlanActive({ plan: 'TEAM', planPeriodEnd: new Date(NOW.getTime() + DAY) }, NOW)).toBe(true);
            expect(isTeamPlanActive({ plan: 'PRO', planPeriodEnd: new Date(NOW.getTime() + DAY) }, NOW)).toBe(false);
            expect(isTeamPlanActive({ plan: 'PERSONAL', planPeriodEnd: null }, NOW)).toBe(false);
        });
    });

    describe('evaluateOrgAccess', () => {
        it('lets a trial run until its end date, then stops', () => {
            expect(evaluateOrgAccess(org(trialing(2)), NOW)).toMatchObject({ entitled: true, reason: 'trial' });
            expect(evaluateOrgAccess(org(trialing(-0.01)), NOW)).toMatchObject({ entitled: false, reason: 'trial_ended' });
        });

        it('counts a trial from creation when there is no billing row or no end date', () => {
            expect(evaluateOrgAccess(org(null, 6), NOW)).toMatchObject({ entitled: true, reason: 'trial' });
            expect(evaluateOrgAccess(org(null, 8), NOW)).toMatchObject({ entitled: false, reason: 'trial_ended' });
            expect(evaluateOrgAccess(org({ status: 'TRIALING', onboardingStatus: 'ACTIVE', trialEndsAt: null }, 8), NOW)).toMatchObject({ entitled: false });
        });

        it('treats ACTIVE, MANUAL and PAST_DUE as paid, whatever the trial date says', () => {
            for (const status of ['ACTIVE', 'MANUAL', 'PAST_DUE']) {
                expect(evaluateOrgAccess(org({ status, onboardingStatus: 'ACTIVE', trialEndsAt: hoursAgo(500) }), NOW)).toMatchObject({ entitled: true, reason: 'paid' });
            }
        });

        it('refuses cancelled and suspended organizations even inside a trial', () => {
            expect(evaluateOrgAccess(org({ ...trialing(5), status: 'CANCELED' }), NOW)).toMatchObject({ entitled: false, reason: 'canceled' });
            expect(evaluateOrgAccess(org({ ...trialing(5), onboardingStatus: 'SUSPENDED' }), NOW)).toMatchObject({ entitled: false, reason: 'suspended' });
            expect(evaluateOrgAccess(org({ status: 'ACTIVE', onboardingStatus: 'SUSPENDED', trialEndsAt: null }), NOW)).toMatchObject({ entitled: false, reason: 'suspended' });
        });
    });

    describe('resolveAnalysisAllowance', () => {
        it('treats a plain account as limited', async () => {
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toMatchObject({ unlimited: false, blocked: null });
        });

        it('lets an active Team subscriber through, and keeps them through the grace window', async () => {
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: new Date(NOW.getTime() + DAY) });
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toMatchObject({ unlimited: true, source: 'team' });
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: new Date(NOW.getTime() - TEAM_GRACE_MS + 60000) });
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toMatchObject({ unlimited: true });
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: new Date(NOW.getTime() - TEAM_GRACE_MS - 60000) });
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toMatchObject({ unlimited: false });
        });

        it('lets a member of a trial or paid organization through for personal work', async () => {
            orgFindMany.mockResolvedValue([org(trialing(3))]);
            const trial = await resolveAnalysisAllowance('u1', { db, now: NOW });
            expect(trial).toMatchObject({ unlimited: true, source: 'organization' });
            expect(trial.trialEndsAt).toEqual(new Date(NOW.getTime() + 3 * DAY));

            orgFindMany.mockResolvedValue([org(trialing(3)), org({ status: 'ACTIVE', onboardingStatus: 'ACTIVE', trialEndsAt: null })]);
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toMatchObject({ unlimited: true, trialEndsAt: null });
        });

        it('falls back to Personal when every organization the user belongs to has ended', async () => {
            orgFindMany.mockResolvedValue([org(trialing(-1)), org({ status: 'CANCELED', onboardingStatus: 'ACTIVE', trialEndsAt: null })]);
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW })).resolves.toMatchObject({ unlimited: false, blocked: null });
        });

        it('lets the organization alone decide work inside it', async () => {
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: null });
            orgFindUnique.mockResolvedValue(org(trialing(-1)));
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW, organizationId: 'org-1' }))
                .resolves.toMatchObject({ unlimited: false, blocked: { reason: 'trial_ended' } });
            orgFindUnique.mockResolvedValue(org(trialing(2)));
            await expect(resolveAnalysisAllowance('u1', { db, now: NOW, organizationId: 'org-1' }))
                .resolves.toMatchObject({ unlimited: true, source: 'organization' });
        });
    });

    describe('assertWithinPlanAllowance: Personal cap', () => {
        it('allows a Personal user below the cap and asks for a ledger row', async () => {
            useFindMany.mockResolvedValue(uses(5, 3));
            await expect(assertWithinPlanAllowance('u1', { db, now: NOW })).resolves.toEqual({ limited: true });
        });

        it('refuses the 4th analysis in 24 hours with a 429 and the plan error code', async () => {
            useFindMany.mockResolvedValue(uses(20, 10, 2));
            const err = await assertWithinPlanAllowance('u1', { db, now: NOW }).catch((e) => e);
            expect(err.statusCode).toBe(429);
            expect(err.code).toBe(ErrorCodes.PLAN_LIMIT_REACHED);
            expect(err.message).toMatch(/3 analyses for today on the Personal plan/);
            expect(err.message).toMatch(/Upgrade to Pro for unlimited analyses, or to Team to work with others\./);
            expect(err.retryAfter).toBe(4 * 3600);
            expect(err.message).toMatch(/about 4 hours/);
        });

        it('reports minutes when the next slot is less than an hour away', async () => {
            useFindMany.mockResolvedValue(uses(23.5, 10, 2));
            const err = await assertWithinPlanAllowance('u1', { db, now: NOW }).catch((e) => e);
            expect(err.message).toMatch(/about 30 minutes/);
            expect(err.retryAfter).toBe(1800);
        });

        it('waits for the right row when more than the cap sit inside the window', async () => {
            useFindMany.mockResolvedValue(uses(22, 18, 12, 6, 1));
            const err = await assertWithinPlanAllowance('u1', { db, now: NOW }).catch((e) => e);
            expect(err.retryAfter).toBe(12 * 3600);
        });

        it('counts from the ledger, so a deleted document still holds its slot', async () => {
            // The three analyses were deleted: nothing in Analysis, three rows in the ledger.
            useFindMany.mockResolvedValue(uses(3, 2, 1));
            analysisFindMany.mockResolvedValue([]);
            const err = await assertWithinPlanAllowance('u1', { db, now: NOW }).catch((e) => e);
            expect(err.code).toBe(ErrorCodes.PLAN_LIMIT_REACHED);
        });

        it('gives the slot back when the run FAILED', async () => {
            useFindMany.mockResolvedValue(uses(3, 2, 1));
            analysisFindMany.mockResolvedValue([{ id: 'a1' }]);
            await expect(assertWithinPlanAllowance('u1', { db, now: NOW })).resolves.toEqual({ limited: true });
            expect(analysisFindMany.mock.calls[0][0].where).toEqual({ id: { in: ['a0', 'a1', 'a2'] }, status: 'FAILED' });
        });

        it('reads only the last 24 hours of one user\'s ledger', async () => {
            await assertWithinPlanAllowance('u1', { db, now: NOW });
            const where = useFindMany.mock.calls[0][0].where;
            expect(where.userId).toBe('u1');
            expect(where.createdAt.gte).toEqual(new Date(NOW.getTime() - PLAN_WINDOW_MS));
        });

        it('never refuses Team or an entitled organization member, and does not read the ledger', async () => {
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: null });
            await expect(assertWithinPlanAllowance('u1', { db, now: NOW })).resolves.toEqual({ limited: false });
            userFindUnique.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null });
            orgFindMany.mockResolvedValue([org(trialing(3))]);
            await expect(assertWithinPlanAllowance('u1', { db, now: NOW })).resolves.toEqual({ limited: false });
            expect(useFindMany).not.toHaveBeenCalled();
        });

        it('is a no-op under the test environment unless enforcement is switched on', async () => {
            delete process.env.ENFORCE_PLAN_LIMITS_IN_TEST;
            useFindMany.mockResolvedValue(uses(1, 2, 3));
            await expect(assertWithinPlanAllowance('u1', { db, now: NOW })).resolves.toEqual({ limited: false });
            expect(userFindUnique).not.toHaveBeenCalled();
            process.env.ENFORCE_PLAN_LIMITS_IN_TEST = 'true';
        });
    });

    describe('assertWithinPlanAllowance: organization trial', () => {
        it('allows new analyses in an organization that is inside its trial, with no ledger row', async () => {
            orgFindUnique.mockResolvedValue(org(trialing(2)));
            await expect(assertWithinPlanAllowance('u1', { db, now: NOW, organizationId: 'org-1' })).resolves.toEqual({ limited: false });
        });

        it.each([
            ['trial_ended', org(trialing(-1)), /7 day trial has ended/],
            ['canceled', org({ status: 'CANCELED', onboardingStatus: 'ACTIVE', trialEndsAt: null }), /plan has been cancelled/],
            ['suspended', org({ status: 'ACTIVE', onboardingStatus: 'SUSPENDED', trialEndsAt: null }), /is suspended/]
        ])('blocks with a 402 when the organization is %s', async (_reason, row, message) => {
            orgFindUnique.mockResolvedValue(row);
            const err = await assertWithinPlanAllowance('u1', { db, now: NOW, organizationId: 'org-1' }).catch((e) => e);
            expect(err.statusCode).toBe(402);
            expect(err.code).toBe(ErrorCodes.PLAN_TRIAL_ENDED);
            expect(err.message).toMatch(message);
            expect(err.message).toMatch(/stays available to read, edit and export/);
        });
    });

    describe('ledger and usage', () => {
        it('writes one ledger row for the accepted analysis', async () => {
            await recordAllowanceUse('u1', 'an-1', { db });
            expect(useCreate).toHaveBeenCalledWith({ data: { userId: 'u1', analysisId: 'an-1' } });
        });

        it('reports used, remaining and the reset time for Personal', async () => {
            useFindMany.mockResolvedValue(uses(20, 10, 2));
            const usage = await getPlanUsage('u1', { db, now: NOW });
            expect(usage).toMatchObject({ plan: 'PERSONAL', unlimited: false, limit: 3, used: 3, remaining: 0, trialEndsAt: null });
            expect(usage.resetsAt).toBe(new Date(hoursAgo(20).getTime() + PLAN_WINDOW_MS).toISOString());
        });

        it('has no reset time while a slot is free', async () => {
            useFindMany.mockResolvedValue(uses(2));
            await expect(getPlanUsage('u1', { db, now: NOW })).resolves.toMatchObject({ used: 1, remaining: 2, resetsAt: null });
        });

        it('reports when a paid individual plan runs to, and null where there is no such date', async () => {
            const end = new Date(NOW.getTime() + 20 * DAY);
            userFindUnique.mockResolvedValue({ plan: 'PRO', planPeriodEnd: end, planSubscriptionId: 'sub_pro', teamExtraSeats: 0 });
            await expect(getPlanUsage('u1', { db, now: NOW })).resolves.toMatchObject({ plan: 'PRO', periodEnd: end.toISOString() });

            userFindUnique.mockResolvedValue({ plan: 'PRO', planPeriodEnd: null, planSubscriptionId: null, teamExtraSeats: 0 });
            await expect(getPlanUsage('u1', { db, now: NOW })).resolves.toMatchObject({ plan: 'PRO', periodEnd: null });

            userFindUnique.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null });
            orgFindMany.mockResolvedValue([]);
            useFindMany.mockResolvedValue(uses(2));
            await expect(getPlanUsage('u1', { db, now: NOW })).resolves.toMatchObject({ plan: 'PERSONAL', periodEnd: null });
        });

        it('reports unlimited for Pro and Team (with seat/viewer counts), and the trial end for a trial organization', async () => {
            userFindUnique.mockResolvedValue({ plan: 'PRO', planPeriodEnd: new Date(NOW.getTime() + DAY), planSubscriptionId: 'sub_pro', teamExtraSeats: 0 });
            await expect(getPlanUsage('u1', { db, now: NOW })).resolves.toMatchObject({
                plan: 'PRO', unlimited: true, limit: null, hasBillingPortal: true, teamSeats: null
            });

            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: null, planSubscriptionId: null, teamExtraSeats: 0 });
            await expect(getPlanUsage('u1', { db, now: NOW })).resolves.toMatchObject({
                plan: 'TEAM', unlimited: true, limit: null, hasBillingPortal: false,
                teamSeats: { used: 1, limit: 5, extraSeats: 0, viewersUsed: 0, viewersLimit: 20 }
            });
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: new Date(NOW.getTime() + DAY), planSubscriptionId: 'sub_1', teamExtraSeats: 2 });
            teamMemberFindMany.mockResolvedValue([
                { userId: 'u2', role: 'EDITOR' },
                { userId: 'u3', role: 'VIEWER' }
            ]);
            await expect(getPlanUsage('u1', { db, now: NOW })).resolves.toMatchObject({
                plan: 'TEAM', unlimited: true, hasBillingPortal: true,
                teamSeats: { used: 2, limit: 7, extraSeats: 2, viewersUsed: 1, viewersLimit: 20 }
            });
            teamMemberFindMany.mockResolvedValue([]);

            // Team revoked by a refund or dispute: the subscription is still tracked and may renew,
            // so the customer keeps the way to cancel it.
            userFindUnique.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: 'sub_1' });
            orgFindMany.mockResolvedValue([]);
            await expect(getPlanUsage('u1', { db, now: NOW })).resolves.toMatchObject({ plan: 'PERSONAL', unlimited: false, hasBillingPortal: true });
            userFindUnique.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null });
            orgFindMany.mockResolvedValue([org(trialing(3))]);
            const usage = await getPlanUsage('u1', { db, now: NOW });
            expect(usage).toMatchObject({ plan: 'ORGANIZATION', unlimited: true, hasBillingPortal: false });
            expect(usage.trialEndsAt).toBe(new Date(NOW.getTime() + 3 * DAY).toISOString());
        });

        it('prunes ledger rows older than two windows', async () => {
            useDeleteMany.mockResolvedValue({ count: 4 });
            await expect(pruneAllowanceUses({ db, now: NOW })).resolves.toBe(4);
            expect(useDeleteMany.mock.calls[0][0].where.createdAt.lt).toEqual(new Date(NOW.getTime() - 2 * PLAN_WINDOW_MS));
        });
    });

    describe('Team shared workspace seats, viewers and join-date ordering', () => {
        it('counts mixed roles across teams, keeps Viewer+Editor as one seat, and counts distinct Viewers once', async () => {
            teamMemberFindMany.mockResolvedValue([
                { userId: 'u2', role: 'VIEWER' },
                { userId: 'u3', role: 'ADMIN' },
                { userId: 'u2', role: 'EDITOR' }, // u2 is Viewer in team 1 and Editor in team 2 -> takes a seat (at u2's first join position), not a viewer place
                { userId: 'u4', role: 'VIEWER' },
                { userId: 'u4', role: 'VIEWER' }, // u4 is Viewer in two teams -> counted once
                { userId: 'u5', role: 'EDITOR' }
            ]);

            const roster = await getTeamRoster('owner-1', { db });
            expect(TEAM_BASE_SEATS).toBe(5);
            expect(TEAM_VIEWER_CAP).toBe(20);
            expect(roster.seatHolders).toEqual(['owner-1', 'u2', 'u3', 'u5']);
            expect(roster.viewers).toEqual(['u4']);
            expect(roster.seatsUsed).toBe(4);
            expect(roster.viewersUsed).toBe(1);
            await expect(countTeamSeatsUsed('owner-1', { db })).resolves.toBe(4);
            expect(teamMemberFindMany).toHaveBeenCalledWith(expect.objectContaining({
                where: { team: { ownerId: 'owner-1', organizationId: null }, userId: { not: 'owner-1' } },
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
            }));
        });

        it('orders seat holders by join date and unlocks extra seats when paid', async () => {
            teamMemberFindMany.mockResolvedValue([
                { userId: 'u2', role: 'EDITOR' },
                { userId: 'u3', role: 'ADMIN' },
                { userId: 'u4', role: 'EDITOR' },
                { userId: 'u5', role: 'EDITOR' },
                { userId: 'u6', role: 'EDITOR' },
                { userId: 'u7', role: 'EDITOR' }
            ]);

            // Base 5 seats: owner + u2..u5 are covered; u6 is 6th -> refused 402
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: new Date(NOW.getTime() + DAY), teamExtraSeats: 0, deletedAt: null });
            await expect(assertWithinPlanAllowance('u5', { db, now: NOW, teamWorkspace: { ownerId: 'owner-1' } }))
                .resolves.toEqual({ limited: false });
            const denied6 = await assertWithinPlanAllowance('u6', { db, now: NOW, teamWorkspace: { ownerId: 'owner-1' } }).catch((e) => e);
            expect(denied6.statusCode).toBe(402);
            expect(denied6.code).toBe(ErrorCodes.PLAN_TRIAL_ENDED);
            expect(denied6.message).toMatch(/5 seats/);

            // With 1 extra seat (limit 6): u6 is covered, u7 is refused 402
            userFindUnique.mockResolvedValue({ plan: 'TEAM', planPeriodEnd: new Date(NOW.getTime() + DAY), teamExtraSeats: 1, deletedAt: null });
            await expect(assertWithinPlanAllowance('u6', { db, now: NOW, teamWorkspace: { ownerId: 'owner-1' } }))
                .resolves.toEqual({ limited: false });
            const denied7 = await assertWithinPlanAllowance('u7', { db, now: NOW, teamWorkspace: { ownerId: 'owner-1' } }).catch((e) => e);
            expect(denied7.statusCode).toBe(402);
            expect(denied7.message).toMatch(/6 seats/);

            await expect(teamSeatHolders('owner-1', { db, limit: 6 })).resolves.toEqual(['owner-1', 'u2', 'u3', 'u4', 'u5', 'u6']);
        });

        it('refuses new analyses in a shared workspace when owner is lapsed, Pro, Personal, or deleted', async () => {
            teamMemberFindMany.mockResolvedValue([{ userId: 'u2', role: 'EDITOR' }]);
            for (const ownerRow of [
                null,
                { plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null },
                { plan: 'PRO', planPeriodEnd: new Date(NOW.getTime() + DAY), teamExtraSeats: 0, deletedAt: null },
                { plan: 'TEAM', planPeriodEnd: hoursAgo(49), teamExtraSeats: 0, deletedAt: null },
                { plan: 'TEAM', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: NOW }
            ]) {
                userFindUnique.mockResolvedValue(ownerRow);
                const err = await assertWithinPlanAllowance('u2', { db, now: NOW, teamWorkspace: { ownerId: 'owner-1' } }).catch((e) => e);
                expect(err.statusCode).toBe(402);
                expect(err.code).toBe(ErrorCodes.PLAN_TRIAL_ENDED);
                expect(err.message).toMatch(/Team plan is not active/);
            }
        });

        it('lets Pro cover the buyer for personal work, while blocking Pro as a team workspace owner', async () => {
            userFindUnique.mockResolvedValue({ plan: 'PRO', planPeriodEnd: new Date(NOW.getTime() + DAY), teamExtraSeats: 0, deletedAt: null });
            await expect(assertWithinPlanAllowance('u1', { db, now: NOW })).resolves.toEqual({ limited: false });
            const err = await assertWithinPlanAllowance('u1', { db, now: NOW, teamWorkspace: { ownerId: 'u1' } }).catch((e) => e);
            expect(err.statusCode).toBe(402);
        });
    });

    describe('assertSuiteAllowance: multi-document suites are a paid feature', () => {
        it('refuses a Personal account with 403 PLAN_003 and says what to do', async () => {
            const err = await assertSuiteAllowance('u1', { db, now: NOW }).catch((e) => e);
            expect(err.statusCode).toBe(403);
            expect(err.code).toBe(ErrorCodes.PLAN_REQUIRED);
            expect(err.message).toBe(SUITE_PLAN_MESSAGE);
            expect(err.message).toMatch(/Upgrade to Pro/);
        });

        it('lets Pro and Team through, including the grace window', async () => {
            for (const plan of ['PRO', 'TEAM']) {
                userFindUnique.mockResolvedValue({ plan, planPeriodEnd: new Date(NOW.getTime() - DAY), teamExtraSeats: 0 });
                await expect(assertSuiteAllowance('u1', { db, now: NOW })).resolves.toBeUndefined();
            }
        });

        it('refuses a lapsed Pro whose grace window is over', async () => {
            userFindUnique.mockResolvedValue({ plan: 'PRO', planPeriodEnd: new Date(NOW.getTime() - 10 * DAY), teamExtraSeats: 0 });
            const err = await assertSuiteAllowance('u1', { db, now: NOW }).catch((e) => e);
            expect(err.code).toBe(ErrorCodes.PLAN_REQUIRED);
        });

        it('lets a paid or trialing organization through, and gives an ended one the 402 an analysis gets', async () => {
            orgFindUnique.mockResolvedValue(org({ status: 'ACTIVE', onboardingStatus: 'ACTIVE', trialEndsAt: null }));
            await expect(assertSuiteAllowance('u1', { db, now: NOW, organizationId: 'org-1' })).resolves.toBeUndefined();
            orgFindUnique.mockResolvedValue(org(trialing(3)));
            await expect(assertSuiteAllowance('u1', { db, now: NOW, organizationId: 'org-1' })).resolves.toBeUndefined();
            orgFindUnique.mockResolvedValue(org(trialing(-1)));
            const ended = await assertSuiteAllowance('u1', { db, now: NOW, organizationId: 'org-1' }).catch((e) => e);
            expect(ended.statusCode).toBe(402);
            expect(ended.code).toBe(ErrorCodes.PLAN_TRIAL_ENDED);
        });

        it('decides a shared team workspace by its owner, so a Personal person with no seat is refused', async () => {
            userFindUnique.mockResolvedValue({ plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
            const err = await assertSuiteAllowance('u1', { db, now: NOW, teamWorkspace: { ownerId: 'owner-1' } }).catch((e) => e);
            expect(err.statusCode).toBe(402);
        });

        it('is a no-op under the test environment unless enforcement is switched on', async () => {
            delete process.env.ENFORCE_PLAN_LIMITS_IN_TEST;
            try {
                await expect(assertSuiteAllowance('u1', { db, now: NOW })).resolves.toBeUndefined();
            } finally {
                process.env.ENFORCE_PLAN_LIMITS_IN_TEST = 'true';
            }
        });
    });
});
