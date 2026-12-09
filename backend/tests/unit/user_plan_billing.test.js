import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const userFindUnique = jest.fn();
const userUpdate = jest.fn();
const mockPrisma = {
    organization: { findUnique: jest.fn(), findFirst: jest.fn() },
    organizationBilling: { findUnique: jest.fn(), upsert: jest.fn() },
    billingWebhookEvent: { findUnique: jest.fn(), create: jest.fn() },
    user: { findUnique: userFindUnique, update: userUpdate },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));

const { applyUserPlanEvent, isIndividualTeamPayload } = await import('../../src/services/billing/userPlanBilling.js');
const { processDodoWebhookEvent } = await import('../../src/services/billing/dodoWebhookService.js');
const { setUserPlanOps } = await import('../../src/services/superAdmin/userPlanOpsService.js');

const NOW = new Date('2026-12-09T12:00:00.000Z');
const FUTURE = '2027-01-09T12:00:00.000Z';
const PAST = '2026-12-01T12:00:00.000Z';
const teamData = (extra = {}) => ({
    product_id: 'prod_team',
    subscription_id: 'sub_1',
    customer: { email: 'Buyer@Example.com' },
    next_billing_date: FUTURE,
    ...extra
});

describe('individual Team subscription (webhook)', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        process.env.DODO_PRODUCT_TEAM_ID = 'prod_team';
        process.env.DODO_PRODUCT_TEAM_ANNUAL_ID = 'prod_team_annual';
        mockPrisma.$transaction.mockImplementation(async (cb) => cb(mockPrisma));
        mockPrisma.billingWebhookEvent.findUnique.mockResolvedValue(null);
        mockPrisma.organization.findUnique.mockResolvedValue(null);
        mockPrisma.organization.findFirst.mockResolvedValue(null);
        mockPrisma.organizationBilling.findUnique.mockResolvedValue(null);
        userFindUnique.mockResolvedValue(null);
        userUpdate.mockResolvedValue({});
    });

    describe('isIndividualTeamPayload', () => {
        it('is true only for the Team product, never by default', () => {
            expect(isIndividualTeamPayload({ product_id: 'prod_team' }, {}, process.env)).toBe(true);
            expect(isIndividualTeamPayload({ product_id: 'prod_team_annual' }, {}, process.env)).toBe(true);
            expect(isIndividualTeamPayload({ product_id: 'prod_other' }, {}, process.env)).toBe(false);
            expect(isIndividualTeamPayload({}, {}, process.env)).toBe(false);
            expect(isIndividualTeamPayload({ product_id: 'prod_team' }, { planTier: 'ORGANIZATION' }, process.env)).toBe(false);
            expect(isIndividualTeamPayload({}, { planTier: 'team' }, process.env)).toBe(true);
        });

        it('does not match when the product id env var is unset', () => {
            expect(isIndividualTeamPayload({ product_id: 'undefined' }, {}, {})).toBe(false);
            expect(isIndividualTeamPayload({ product_id: '' }, {}, {})).toBe(false);
        });
    });

    describe('applyUserPlanEvent', () => {
        const run = (eventType, data = teamData()) => applyUserPlanEvent(mockPrisma, { eventType, data, metadata: {}, now: NOW });

        it('ignores events that are not about the Team product or not a plan event', async () => {
            await expect(run('subscription.active', { product_id: 'prod_org' })).resolves.toBeNull();
            await expect(run('subscription.plan_changed')).resolves.toBeNull();
            expect(userFindUnique).not.toHaveBeenCalled();
        });

        it('matches the buyer by checkout email (case-insensitive) and grants Team until the period end', async () => {
            userFindUnique.mockResolvedValueOnce(null) // by subscription id
                .mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            const out = await run('subscription.active');
            expect(userFindUnique).toHaveBeenLastCalledWith(expect.objectContaining({ where: { email: 'buyer@example.com' } }));
            expect(userUpdate).toHaveBeenCalledWith({
                where: { id: 'u1' },
                data: { plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1' }
            });
            expect(out).toMatchObject({ matched: true, userId: 'u1', plan: 'TEAM', action: 'GRANT' });
        });

        it('prefers the stored subscription id over the email on later events', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u2', plan: 'TEAM', planPeriodEnd: new Date(PAST), planSubscriptionId: 'sub_1' });
            await run('subscription.renewed');
            expect(userFindUnique).toHaveBeenCalledTimes(1);
            expect(userFindUnique.mock.calls[0][0].where).toEqual({ planSubscriptionId: 'sub_1' });
            expect(userUpdate.mock.calls[0][0].data.planPeriodEnd).toEqual(new Date(FUTURE));
        });

        it('does not take a subscription id that already belongs to this account under another id', async () => {
            userFindUnique.mockResolvedValueOnce(null)
                .mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: null, planSubscriptionId: 'sub_old', deletedAt: null });
            await run('subscription.active');
            expect(userUpdate.mock.calls[0][0].data).not.toHaveProperty('planSubscriptionId');
        });

        it('ignores an account that is scheduled for deletion', async () => {
            userFindUnique.mockResolvedValueOnce(null)
                .mockResolvedValueOnce({ id: 'u3', plan: 'PERSONAL', deletedAt: new Date() });
            await expect(run('subscription.active')).resolves.toMatchObject({ matched: false, action: 'GRANT' });
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('reports an unmatched payment without touching any account', async () => {
            await expect(run('subscription.active')).resolves.toEqual({ matched: false, action: 'GRANT' });
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('keeps Team through the paid period after a cancellation', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1' });
            const out = await run('subscription.cancelled');
            expect(userUpdate).not.toHaveBeenCalled();
            expect(out).toMatchObject({ matched: true, plan: 'TEAM', action: 'CANCEL' });
        });

        it('returns to Personal on cancellation once the period is over, and on expiry at once', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(PAST), planSubscriptionId: 'sub_1' });
            await run('subscription.cancelled');
            expect(userUpdate).toHaveBeenLastCalledWith({ where: { id: 'u1' }, data: { plan: 'PERSONAL', planPeriodEnd: null } });

            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1' });
            await run('subscription.expired');
            expect(userUpdate).toHaveBeenLastCalledWith({ where: { id: 'u1' }, data: { plan: 'PERSONAL', planPeriodEnd: null } });
        });

        it('leaves the plan alone when a payment fails or the subscription goes on hold', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1' });
            await run('subscription.on_hold');
            expect(userUpdate).not.toHaveBeenCalled();
        });
    });

    describe('processDodoWebhookEvent', () => {
        const fetchImpl = jest.fn().mockResolvedValue({ ok: true });

        it('routes a Team purchase with no organization to the buyer account', async () => {
            userFindUnique.mockResolvedValueOnce(null)
                .mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            const out = await processDodoWebhookEvent({
                eventId: 'evt_1',
                eventType: 'subscription.active',
                payload: { data: teamData() },
                db: mockPrisma,
                fetchImpl
            });
            expect(out).toMatchObject({ processed: true, ignored: false, userPlanMatched: true, planTier: 'TEAM', organizationId: null });
            expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
            expect(userUpdate).toHaveBeenCalledTimes(1);
        });

        it('does not touch user plans when the purchase resolves to an organization', async () => {
            mockPrisma.organization.findFirst.mockResolvedValue({ id: 'org-1', slug: 'acme' });
            mockPrisma.organizationBilling.upsert.mockResolvedValue({
                planTier: 'TEAM', status: 'ACTIVE', seatLimit: 10, onboardingStatus: 'NEEDS_SETUP'
            });
            const out = await processDodoWebhookEvent({
                eventId: 'evt_2',
                eventType: 'subscription.active',
                payload: { data: teamData() },
                db: mockPrisma,
                fetchImpl
            });
            expect(out.organizationId).toBe('org-1');
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('tells ops about a paid Team purchase nobody can be matched to, without the buyer email', async () => {
            const out = await processDodoWebhookEvent({
                eventId: 'evt_3',
                eventType: 'subscription.active',
                payload: { data: teamData() },
                db: mockPrisma,
                fetchImpl
            });
            expect(out).toMatchObject({ processed: true, userPlanMatched: false });
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('is idempotent: a repeated event id changes nothing', async () => {
            mockPrisma.billingWebhookEvent.findUnique.mockResolvedValue({ id: 'e', organizationId: null });
            const out = await processDodoWebhookEvent({
                eventId: 'evt_1',
                eventType: 'subscription.active',
                payload: { data: teamData() },
                db: mockPrisma,
                fetchImpl
            });
            expect(out.deduplicated).toBe(true);
            expect(userUpdate).not.toHaveBeenCalled();
        });
    });

    describe('setUserPlanOps', () => {
        it('sets Team with an end date, matching the email case-insensitively', async () => {
            userFindUnique.mockResolvedValue({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, deletedAt: null });
            userUpdate.mockResolvedValue({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE) });
            const out = await setUserPlanOps({ email: ' Buyer@Example.com ', plan: 'TEAM', planPeriodEnd: FUTURE, actorUserId: 'admin-1', db: mockPrisma });
            expect(userFindUnique.mock.calls[0][0].where).toEqual({ email: 'buyer@example.com' });
            expect(userUpdate.mock.calls[0][0].data).toEqual({ plan: 'TEAM', planPeriodEnd: new Date(FUTURE) });
            expect(out).toEqual({ userId: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE) });
        });

        it('drops the end date when moving back to Personal', async () => {
            userFindUnique.mockResolvedValue({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), deletedAt: null });
            userUpdate.mockResolvedValue({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null });
            await setUserPlanOps({ email: 'a@b.co', plan: 'PERSONAL', planPeriodEnd: FUTURE, actorUserId: 'admin-1', db: mockPrisma });
            expect(userUpdate.mock.calls[0][0].data).toEqual({ plan: 'PERSONAL', planPeriodEnd: null });
        });

        it('refuses an unknown or deleted account', async () => {
            userFindUnique.mockResolvedValue(null);
            await expect(setUserPlanOps({ email: 'x@y.co', plan: 'TEAM', actorUserId: 'a', db: mockPrisma })).rejects.toMatchObject({ statusCode: 404 });
            userFindUnique.mockResolvedValue({ id: 'u', deletedAt: new Date() });
            await expect(setUserPlanOps({ email: 'x@y.co', plan: 'TEAM', actorUserId: 'a', db: mockPrisma })).rejects.toMatchObject({ statusCode: 404 });
        });
    });
});
