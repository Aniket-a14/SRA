import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const userFindUnique = jest.fn();
const userUpdate = jest.fn();
const mockPrisma = {
    organization: { findUnique: jest.fn(), findFirst: jest.fn() },
    organizationBilling: { findUnique: jest.fn(), upsert: jest.fn() },
    organizationCheckoutToken: { findUnique: jest.fn(), updateMany: jest.fn() },
    billingWebhookEvent: { findUnique: jest.fn(), create: jest.fn() },
    user: { findUnique: userFindUnique, update: userUpdate },
    // Stateful enough for "once per subscription": findFirst sees rows that create wrote.
    auditLog: {
        rows: [],
        create: jest.fn(async ({ data }) => { mockPrisma.auditLog.rows.push(data); return data; }),
        findFirst: jest.fn(async ({ where }) => mockPrisma.auditLog.rows.find((r) => Object.entries(where).every(([k, v]) => r[k] === v)) || null)
    },
    $queryRaw: jest.fn(async () => []),
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));

const { applyUserPlanEvent, isIndividualTeamPayload, payloadProductIds } = await import('../../src/services/billing/userPlanBilling.js');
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
        process.env.DODO_PRODUCT_PRO_ID = 'prod_pro';
        process.env.DODO_PRODUCT_PRO_ANNUAL_ID = 'prod_pro_annual';
        process.env.DODO_PRODUCT_TEAM_ID = 'prod_team';
        process.env.DODO_PRODUCT_TEAM_ANNUAL_ID = 'prod_team_annual';
        process.env.DODO_ADDON_TEAM_SEAT_ID = 'adn_seat';
        process.env.DODO_ADDON_TEAM_SEAT_ANNUAL_ID = 'adn_seat_annual';
        process.env.DODO_PRODUCT_ORG_IDS = 'prod_org';
        process.env.DODO_PAYMENTS_API_KEY = 'dodo_test_fake';
        mockPrisma.organizationBilling.upsert.mockReset();
        mockPrisma.$transaction.mockImplementation(async (cb) => cb(mockPrisma));
        mockPrisma.billingWebhookEvent.findUnique.mockResolvedValue(null);
        mockPrisma.organization.findUnique.mockResolvedValue(null);
        mockPrisma.organization.findFirst.mockResolvedValue(null);
        mockPrisma.organizationBilling.findUnique.mockResolvedValue(null);
        // A live, unused checkout token for org-1, as createOrgCheckout stores it.
        mockPrisma.organizationCheckoutToken.findUnique.mockResolvedValue({ id: 'tok_1', organizationId: 'org-1', usedAt: null, expiresAt: new Date('2099-01-01') });
        mockPrisma.organizationCheckoutToken.updateMany.mockResolvedValue({ count: 1 });
        userFindUnique.mockReset().mockResolvedValue(null);
        userUpdate.mockReset().mockResolvedValue({});
        mockPrisma.auditLog.rows.length = 0;
    });

    describe('isIndividualTeamPayload', () => {
        it('is true only for the Team product, never by default', () => {
            expect(isIndividualTeamPayload({ product_id: 'prod_team' }, process.env)).toBe(true);
            expect(isIndividualTeamPayload({ product_id: 'prod_team_annual' }, process.env)).toBe(true);
            expect(isIndividualTeamPayload({ product_id: 'prod_other' }, process.env)).toBe(false);
            expect(isIndividualTeamPayload({}, process.env)).toBe(false);
        });

        it('does not match when the product id env var is unset', () => {
            expect(isIndividualTeamPayload({ product_id: 'undefined' }, {})).toBe(false);
            expect(isIndividualTeamPayload({ product_id: '' }, {})).toBe(false);
        });
    });

    describe('applyUserPlanEvent', () => {
        const run = (eventType, data = teamData()) => applyUserPlanEvent(mockPrisma, { eventType, data, metadata: {}, now: NOW });

        it('ignores events that are not about a Pro/Team product or not a handled plan event', async () => {
            await expect(run('subscription.active', { product_id: 'prod_org' })).resolves.toBeNull();
            await expect(run('subscription.paused')).resolves.toBeNull();
            expect(userFindUnique).not.toHaveBeenCalled();
        });

        it('matches the buyer by checkout email (case-insensitive) and grants Team until the period end', async () => {
            userFindUnique.mockResolvedValueOnce(null) // by subscription id
                .mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            const out = await run('subscription.active');
            expect(userFindUnique.mock.calls[1][0].where).toEqual({ email: 'buyer@example.com' });
            expect(userUpdate).toHaveBeenCalledWith({
                where: { id: 'u1' },
                data: { plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', teamExtraSeats: 0, planRevokedThrough: null }
            });
            expect(out).toMatchObject({ matched: true, userId: 'u1', plan: 'TEAM', action: 'GRANT' });
        });

        it('matches the user id the checkout carried before anything else, even with another email', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u9', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            const out = await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.active',
                data: teamData({ customer: { email: 'someone-else@example.com' } }),
                metadata: { userId: 'u9' },
                now: NOW
            });
            expect(userFindUnique.mock.calls[0][0].where).toEqual({ id: 'u9' });
            expect(userFindUnique.mock.calls.map((c) => c[0].where)).not.toContainEqual({ email: 'someone-else@example.com' });
            expect(out).toMatchObject({ matched: true, userId: 'u9', plan: 'TEAM' });
        });

        it('falls back to the subscription id when the checkout user id no longer exists', async () => {
            userFindUnique.mockResolvedValueOnce(null)
                .mockResolvedValueOnce({ id: 'u2', plan: 'TEAM', planPeriodEnd: null, planSubscriptionId: 'sub_1' });
            const out = await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.renewed', data: teamData(), metadata: { userId: 'gone' }, now: NOW
            });
            expect(userFindUnique.mock.calls[1][0].where).toEqual({ planSubscriptionId: 'sub_1' });
            expect(out).toMatchObject({ matched: true, userId: 'u2' });
        });

        it('prefers the stored subscription id over the email on later events', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u2', plan: 'TEAM', planPeriodEnd: new Date(PAST), planSubscriptionId: 'sub_1' });
            await run('subscription.renewed');
            expect(userFindUnique).toHaveBeenCalledTimes(1);
            expect(userFindUnique.mock.calls[0][0].where).toEqual({ planSubscriptionId: 'sub_1' });
            expect(userUpdate.mock.calls[0][0].data.planPeriodEnd).toEqual(new Date(FUTURE));
        });

        it('tracks the new subscription when the account had an older one', async () => {
            userFindUnique.mockResolvedValueOnce(null)
                .mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(PAST), planSubscriptionId: 'sub_old', deletedAt: null });
            await run('subscription.active');
            expect(userUpdate).toHaveBeenCalledTimes(1);
            expect(userUpdate.mock.calls[0][0].data.planSubscriptionId).toBe('sub_1');
        });

        it('moves a subscription id from another account to the account the checkout named, instead of crashing on the unique column', async () => {
            // Event 1 had no metadata and was matched by email to u-other; event 2 names the buyer.
            userFindUnique
                .mockResolvedValueOnce({ id: 'u-buyer', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null })
                .mockResolvedValueOnce({ id: 'u-other', plan: 'TEAM', planPeriodEnd: new Date(FUTURE) });
            const out = await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.renewed', data: teamData(), metadata: { userId: 'u-buyer' }, now: NOW
            });
            // The old holder loses the Team this subscription paid for: one payment, one account.
            expect(userUpdate.mock.calls[0][0]).toEqual({ where: { id: 'u-other' }, data: { planSubscriptionId: null, plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0 } });
            expect(userUpdate.mock.calls[1][0]).toEqual({
                where: { id: 'u-buyer' },
                data: { plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', teamExtraSeats: 0, planRevokedThrough: null }
            });
            expect(out).toMatchObject({ matched: true, userId: 'u-buyer' });

            // An old holder with Team granted by ops keeps it; only the subscription moves.
            userFindUnique
                .mockResolvedValueOnce({ id: 'u-buyer', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null })
                .mockResolvedValueOnce({ id: 'u-ops', plan: 'TEAM', planPeriodEnd: null });
            await applyUserPlanEvent(mockPrisma, { eventType: 'subscription.renewed', data: teamData(), metadata: { userId: 'u-buyer' }, now: NOW });
            expect(userUpdate.mock.calls[2][0]).toEqual({ where: { id: 'u-ops' }, data: { planSubscriptionId: null } });
        });

        it('ignores the expiry of an old subscription while the account pays for a newer one', async () => {
            // Regression: sub_1 lapsed, the buyer paid for sub_2, then sub_1 expired late.
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_2', deletedAt: null });
            const out = await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.expired', data: teamData({ subscription_id: 'sub_1' }), metadata: { userId: 'u1' }, now: NOW
            });
            expect(userUpdate).not.toHaveBeenCalled();
            expect(out).toMatchObject({ matched: true, plan: 'TEAM', action: 'EXPIRE', stale: true });

            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(PAST), planSubscriptionId: 'sub_2', deletedAt: null });
            await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.cancelled', data: teamData({ subscription_id: 'sub_1' }), metadata: { userId: 'u1' }, now: NOW
            });
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('does not let a cancellation without a subscription id end the plan', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(PAST), planSubscriptionId: 'sub_1', deletedAt: null });
            await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.cancelled', data: teamData({ subscription_id: undefined }), metadata: { userId: 'u1' }, now: NOW
            });
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('skips a soft-deleted account found by subscription id', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: new Date() });
            await expect(run('subscription.renewed')).resolves.toEqual({ matched: false, action: 'GRANT' });
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('recognises the Team product inside a payment product_cart', () => {
            expect(isIndividualTeamPayload({ product_cart: [{ product_id: 'prod_team_annual', quantity: 1 }] }, process.env)).toBe(true);
            expect(isIndividualTeamPayload({ product_cart: [{ product_id: 'prod_other' }] }, process.env)).toBe(false);
            expect(payloadProductIds({ product_id: 'a', product_cart: [{ product_id: 'b' }, null, {}] })).toEqual(['a', 'b']);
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

        it('keeps Team through the paid period after a cancellation scheduled for the period end', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1' });
            const out = await run('subscription.cancelled', teamData({ cancel_at_next_billing_date: true }));
            expect(userUpdate).not.toHaveBeenCalled();
            expect(out).toMatchObject({ matched: true, plan: 'TEAM', action: 'CANCEL' });
        });

        it('ends Team at once on an immediate cancellation (ops cancel and refund), but never an ops grant', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1' });
            const out = await run('subscription.cancelled', teamData({ cancel_at_next_billing_date: false }));
            expect(userUpdate).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0 } });
            expect(out).toMatchObject({ plan: 'PERSONAL' });

            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: null, planSubscriptionId: 'sub_1' });
            await run('subscription.cancelled', teamData({ cancel_at_next_billing_date: false }));
            expect(userUpdate).toHaveBeenCalledTimes(1);
        });

        it('returns to Personal on cancellation once the period is over, and on expiry at once', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(PAST), planSubscriptionId: 'sub_1' });
            await run('subscription.cancelled');
            expect(userUpdate).toHaveBeenLastCalledWith({ where: { id: 'u1' }, data: { plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0 } });

            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(PAST), planSubscriptionId: 'sub_1' });
            await run('subscription.expired');
            expect(userUpdate).toHaveBeenLastCalledWith({ where: { id: 'u1' }, data: { plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0, planSubscriptionId: null } });
        });

        it('keeps Team when the tracked subscription expires with paid time left, and stops tracking it', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1' });
            const out = await run('subscription.expired');
            expect(userUpdate).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { planSubscriptionId: null } });
            expect(out).toMatchObject({ plan: 'TEAM' });
        });

        it('leaves the account alone for a second paid subscription and reports both ids', async () => {
            // Regression: each grant moved tracking, so cancelling the tracked one could end a
            // plan the other still paid for. Then the duplicate's annual period was merged into the
            // account, and its refund (ignored: untracked) could never take that year back.
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', deletedAt: null });
            const yearLater = '2027-12-09T12:00:00.000Z';
            const out = await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.active', data: teamData({ subscription_id: 'sub_2', next_billing_date: yearLater }), metadata: { userId: 'u1' }, now: NOW
            });
            expect(userUpdate).not.toHaveBeenCalled();
            expect(out).toMatchObject({ duplicateSubscription: true, subscriptionId: 'sub_2', trackedSubscriptionId: 'sub_1', plan: 'TEAM' });

            // Ops refund and cancel sub_2: untracked, so ignored, and the account still ends with sub_1.
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', deletedAt: null });
            await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.cancelled', data: teamData({ subscription_id: 'sub_2', cancel_at_next_billing_date: false }), metadata: { userId: 'u1' }, now: NOW
            });
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('never shortens a paid period when an older event arrives late', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date('2027-03-01T00:00:00Z'), planSubscriptionId: 'sub_1', deletedAt: null });
            await run('subscription.renewed', teamData({ next_billing_date: FUTURE }));
            expect(userUpdate.mock.calls[0][0].data.planPeriodEnd).toEqual(new Date('2027-03-01T00:00:00Z'));
        });

        it('never lets payer-set metadata make a payload Team or set the plan length', async () => {
            // Regression: a static Dodo payment link accepts metadata_* query parameters, so a
            // buyer could add planTier=TEAM to any product, or billingCycle=annual to the monthly
            // one, and get a year of Team.
            const forged = { userId: 'u1', planTier: 'TEAM', billingCycle: 'annual' };
            await expect(applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.active', data: teamData({ product_id: 'prod_some_other' }), metadata: forged, now: NOW
            })).resolves.toBeNull();
            expect(userFindUnique).not.toHaveBeenCalled();

            // The monthly product with a forged cycle: Team runs to Dodo's next_billing_date only.
            const monthEnd = '2027-01-09T12:00:00.000Z';
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.active', data: teamData({ next_billing_date: monthEnd }), metadata: forged, now: NOW
            });
            expect(userUpdate.mock.calls[0][0].data.planPeriodEnd).toEqual(new Date(monthEnd));
        });

        it('ignores payment events: they carry no period, and the subscription event does the work', async () => {
            // Regression: payment.succeeded granted a provisional period that outlived the real
            // one, and a payment retried after expiry brought a dead subscription back.
            const payment = { subscription_id: 'sub_1', product_cart: [{ product_id: 'prod_team' }], customer: { email: 'b@example.com' } };
            for (const eventType of ['payment.succeeded', 'payment.failed']) {
                await expect(applyUserPlanEvent(mockPrisma, { eventType, data: payment, metadata: { userId: 'u1' }, now: NOW })).resolves.toBeNull();
            }
            expect(userFindUnique).not.toHaveBeenCalled();
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('does not bring an expired subscription back when an old event is retried late', async () => {
            // sub_a expired (PERSONAL, untracked); its renewal is redelivered with a period already over.
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            const out = await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.renewed', data: teamData({ subscription_id: 'sub_a', next_billing_date: PAST }), metadata: { userId: 'u1' }, now: NOW
            });
            expect(userUpdate).not.toHaveBeenCalled();
            expect(out).toMatchObject({ matched: true, plan: 'PERSONAL', stale: true });

            // Nor take over tracking while another subscription is still paid.
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: null, deletedAt: null });
            await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.renewed', data: teamData({ subscription_id: 'sub_a', next_billing_date: PAST }), metadata: { userId: 'u1' }, now: NOW
            });
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('grants nothing for a subscription event with no readable period, and flags it for ops', async () => {
            for (const next_billing_date of [undefined, 'not-a-date']) {
                userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
                const out = await applyUserPlanEvent(mockPrisma, {
                    eventType: 'subscription.active', data: teamData({ next_billing_date }), metadata: { userId: 'u1' }, now: NOW
                });
                expect(out).toMatchObject({ matched: true, plan: 'PERSONAL', missingPeriod: true });
            }
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('keeps Team granted by ops (no end date) when its tracked subscription is cancelled or expires', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null });
            const cancelled = await run('subscription.cancelled');
            expect(userUpdate).not.toHaveBeenCalled();
            expect(cancelled).toMatchObject({ plan: 'TEAM' });

            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null });
            const expired = await run('subscription.expired');
            expect(userUpdate).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { planSubscriptionId: null } });
            expect(expired).toMatchObject({ plan: 'TEAM' });
        });

        it('leaves Team granted by ops (no end date) untouched when a paid subscription arrives and flags ops conflict', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: null, planSubscriptionId: null, teamExtraSeats: 0, deletedAt: null });
            const out = await run('subscription.active');
            expect(userUpdate).not.toHaveBeenCalled();
            expect(out).toMatchObject({ matched: true, userId: 'u1', plan: 'TEAM', opsGrantConflict: true, subscriptionId: 'sub_1' });
        });

        it('leaves the plan alone when a payment fails or the subscription goes on hold', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1' });
            await run('subscription.on_hold');
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('grants nothing when the verified subscription status from Dodo is not active', async () => {
            for (const status of ['cancelled', 'on_hold', 'expired', 'paused', null]) {
                userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null });
                const out = await applyUserPlanEvent(mockPrisma, {
                    eventType: 'subscription.active',
                    data: teamData(),
                    metadata: { userId: 'u1' },
                    now: NOW,
                    verifiedSubscriptionStatus: status
                });
                expect(out).toMatchObject({ matched: true, userId: 'u1', plan: 'PERSONAL', action: 'GRANT', stale: true });
            }
            expect(userUpdate).not.toHaveBeenCalled();
        });
    });

    describe('processDodoWebhookEvent', () => {
        const fetchImpl = jest.fn(async (url) => {
            if (String(url).includes('/subscriptions/')) {
                return { ok: true, status: 200, json: async () => ({ subscription_id: 'sub_1', status: 'active' }) };
            }
            return { ok: true, status: 200, json: async () => ({}) };
        });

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

        it('does not touch user plans when an organization product checkout names an organization', async () => {
            mockPrisma.organization.findUnique.mockResolvedValue({ id: 'org-1', slug: 'acme' });
            mockPrisma.organizationBilling.upsert.mockResolvedValue({
                planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 10, onboardingStatus: 'NEEDS_SETUP'
            });
            const out = await processDodoWebhookEvent({
                eventId: 'evt_2',
                eventType: 'subscription.active',
                payload: { data: teamData({ product_id: 'prod_org', metadata: { organizationId: 'org-1', checkoutToken: 'raw_tok' } }) },
                db: mockPrisma,
                fetchImpl
            });
            expect(out.organizationId).toBe('org-1');
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('never activates an organization from a Team product, whatever metadata the payer added', async () => {
            // Regression: the $19 Team static link with metadata_organizationId and
            // metadata_planTier=ENTERPRISE made the organization ACTIVE on ENTERPRISE.
            mockPrisma.organization.findUnique.mockResolvedValue({ id: 'org-1', slug: 'acme' });
            mockPrisma.organizationBilling.findUnique.mockResolvedValue({ organization: { id: 'org-1', slug: 'acme' } });
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            const out = await processDodoWebhookEvent({
                eventId: 'evt_10',
                eventType: 'subscription.active',
                payload: { data: teamData({ metadata: { organizationId: 'org-1', planTier: 'ENTERPRISE', userId: 'u1' } }) },
                db: mockPrisma,
                fetchImpl
            });
            expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
            expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
            expect(out).toMatchObject({ userPlanMatched: true, organizationId: null });
            expect(userUpdate).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'u1' } }));
        });

        it('never activates an organization from a Team subscription payment carrying organization metadata', async () => {
            // Regression: a subscription payment names no product (Dodo leaves product_cart empty),
            // so the Team guard could not fire and metadata_organizationId with
            // metadata_planTier=ENTERPRISE and metadata_seats=10000 activated the organization.
            mockPrisma.organization.findUnique.mockResolvedValue({ id: 'org-attacker', slug: 'attacker' });
            const out = await processDodoWebhookEvent({
                eventId: 'evt_12',
                eventType: 'payment.succeeded',
                payload: { data: {
                    subscription_id: 'sub_team_1', product_cart: null, customer: { email: 'buyer@example.com' },
                    metadata: { organizationId: 'org-attacker', organizationSlug: 'attacker', planTier: 'ENTERPRISE', seats: '10000' }
                } },
                db: mockPrisma,
                fetchImpl
            });
            expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
            expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
            expect(out).toMatchObject({ ignored: true, organizationId: null });
        });

        it('activates no organization by webhook while no organization product is configured (billed by hand)', async () => {
            delete process.env.DODO_PRODUCT_ORG_IDS;
            mockPrisma.organization.findUnique.mockResolvedValue({ id: 'org-1', slug: 'acme' });
            mockPrisma.organization.findFirst.mockResolvedValue({ id: 'org-owned', slug: 'mine' });
            const out = await processDodoWebhookEvent({
                eventId: 'evt_13',
                eventType: 'subscription.active',
                payload: { data: teamData({ product_id: 'prod_org', metadata: { organizationId: 'org-1' } }) },
                db: mockPrisma,
                fetchImpl
            });
            expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
            expect(out).toMatchObject({ ignored: true, organizationId: null });
        });

        it('takes an organization tier and seats from the product and quantity, never from payer metadata', async () => {
            mockPrisma.organization.findUnique.mockResolvedValue({ id: 'org-1', slug: 'acme' });
            mockPrisma.organizationBilling.upsert.mockResolvedValue({ planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 10, onboardingStatus: 'NEEDS_SETUP' });
            await processDodoWebhookEvent({
                eventId: 'evt_14',
                eventType: 'subscription.active',
                payload: { data: teamData({ product_id: 'prod_org', quantity: 1, metadata: { organizationId: 'org-1', checkoutToken: 'raw_tok', planTier: 'ENTERPRISE', seats: '10000', seatLimit: '10000' } }) },
                db: mockPrisma,
                fetchImpl
            });
            const { create, update } = mockPrisma.organizationBilling.upsert.mock.calls[0][0];
            expect(create).toMatchObject({ planTier: 'ORGANIZATION', seatLimit: 10 });
            expect(update).toMatchObject({ planTier: 'ORGANIZATION', seatLimit: 10 });

            process.env.DODO_PRODUCT_ENTERPRISE_ID = 'prod_ent';
            try {
                await processDodoWebhookEvent({
                    eventId: 'evt_15',
                    eventType: 'subscription.active',
                    payload: { data: teamData({ product_id: 'prod_ent', quantity: 40, metadata: { organizationId: 'org-1', checkoutToken: 'raw_tok' } }) },
                    db: mockPrisma,
                    fetchImpl
                });
                expect(mockPrisma.organizationBilling.upsert.mock.calls[1][0].create).toMatchObject({ planTier: 'ENTERPRISE', seatLimit: 40 });
            } finally {
                delete process.env.DODO_PRODUCT_ENTERPRISE_ID;
            }
        });

        it('reports a second subscription on an account with Team granted by ops instead of moving tracking', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null });
            const out = await applyUserPlanEvent(mockPrisma, {
                eventType: 'subscription.active', data: teamData({ subscription_id: 'sub_2' }), metadata: { userId: 'u1' }, now: NOW
            });
            expect(userUpdate).not.toHaveBeenCalled();
            expect(out).toMatchObject({ duplicateSubscription: true, trackedSubscriptionId: 'sub_1', subscriptionId: 'sub_2' });
        });

        it('ignores a Team subscription that older code linked to an organization', async () => {
            // Regression: the link alone let each Team payment reopen and re-activate the organization.
            mockPrisma.organizationBilling.findUnique.mockResolvedValue({ dodoProductId: 'prod_team', organization: { id: 'org-1', slug: 'acme' } });
            for (const eventType of ['payment.succeeded', 'payment.failed']) {
                const out = await processDodoWebhookEvent({
                    eventId: `evt_16_${eventType}`, eventType,
                    payload: { data: { subscription_id: 'sub_legacy', product_cart: null } },
                    db: mockPrisma, fetchImpl
                });
                expect(out).toMatchObject({ ignored: true, organizationId: null });
            }
            // A link with no stored product (made by a payment event) is not trusted either.
            mockPrisma.organizationBilling.findUnique.mockResolvedValue({ dodoProductId: null, organization: { id: 'org-1', slug: 'acme' } });
            await processDodoWebhookEvent({ eventId: 'evt_16c', eventType: 'payment.succeeded', payload: { data: { subscription_id: 'sub_legacy' } }, db: mockPrisma, fetchImpl });
            expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
        });

        it('keeps the stored organization tier when a payment names no product', async () => {
            // Regression: every renewal payment reset an ENTERPRISE organization to ORGANIZATION.
            mockPrisma.organizationBilling.findUnique
                .mockResolvedValueOnce({ id: 'b1' }) // the tracked-subscription lookup that decides whether Dodo is read
                .mockResolvedValueOnce({ dodoProductId: 'prod_org', organization: { id: 'org-1', slug: 'acme' } })
                .mockResolvedValueOnce({ id: 'b1', seatLimit: 40, onboardingStatus: 'ACTIVE', planTier: 'ENTERPRISE' });
            mockPrisma.organizationBilling.upsert.mockResolvedValue({ planTier: 'ENTERPRISE', status: 'ACTIVE', seatLimit: 40, onboardingStatus: 'ACTIVE' });
            await processDodoWebhookEvent({ eventId: 'evt_17', eventType: 'payment.succeeded', payload: { data: { subscription_id: 'sub_org' } }, db: mockPrisma, fetchImpl });
            const { update } = mockPrisma.organizationBilling.upsert.mock.calls[0][0];
            expect(update).toMatchObject({ planTier: 'ENTERPRISE', seatLimit: 40, status: 'ACTIVE' });
            expect(update).not.toHaveProperty('dodoProductId');
        });

        it('tells ops both subscription ids for a duplicate Team purchase', async () => {
            const saved = { url: process.env.ADMIN_ALERT_WEBHOOK_URL, force: process.env.OPS_NOTIFIER_FORCE_TEST };
            process.env.ADMIN_ALERT_WEBHOOK_URL = 'https://ops.example.com/hook';
            process.env.OPS_NOTIFIER_FORCE_TEST = 'true';
            const opsFetch = jest.fn(async (url) => {
                if (String(url).includes('/subscriptions/')) {
                    return { ok: true, status: 200, json: async () => ({ status: 'active' }) };
                }
                return { ok: true, status: 200 };
            });
            try {
                userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', deletedAt: null });
                await processDodoWebhookEvent({
                    eventId: 'evt_11',
                    eventType: 'subscription.active',
                    payload: { data: teamData({ subscription_id: 'sub_2', metadata: { userId: 'u1' } }) },
                    db: mockPrisma,
                    fetchImpl: opsFetch
                });
                expect(userUpdate).not.toHaveBeenCalled();
                const sent = opsFetch.mock.calls.filter((c) => c[0] === 'https://ops.example.com/hook').map((c) => JSON.parse(c[1].body));
                expect(sent).toContainEqual(expect.objectContaining({
                    eventType: 'USER_PLAN_DUPLICATE_SUBSCRIPTION',
                    fields: expect.objectContaining({ userId: 'u1', trackedSubscriptionId: 'sub_1', duplicateSubscriptionId: 'sub_2' })
                }));
            } finally {
                for (const [key, value] of [['ADMIN_ALERT_WEBHOOK_URL', saved.url], ['OPS_NOTIFIER_FORCE_TEST', saved.force]]) {
                    if (value === undefined) delete process.env[key]; else process.env[key] = value;
                }
            }
        });

        it('credits a Team buyer who owns an organization to their own account, not the organization', async () => {
            // Regression: the email fallback used to find the buyer's organization and activate
            // its billing, so the buyer stayed on Personal after paying.
            mockPrisma.organization.findFirst.mockResolvedValue({ id: 'org-owned', slug: 'mine' });
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            const out = await processDodoWebhookEvent({
                eventId: 'evt_4',
                eventType: 'subscription.active',
                payload: { data: teamData({ metadata: { userId: 'u1', planTier: 'TEAM' } }) },
                db: mockPrisma,
                fetchImpl
            });
            expect(mockPrisma.organization.findFirst).not.toHaveBeenCalled();
            expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
            expect(out).toMatchObject({ userPlanMatched: true, organizationId: null });
            expect(userUpdate).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'u1' } }));
        });

        it('leaves a Team renewal payment to the subscription event, and never sends it to the buyer organization', async () => {
            mockPrisma.organization.findFirst.mockResolvedValue({ id: 'org-owned', slug: 'mine' });
            const out = await processDodoWebhookEvent({
                eventId: 'evt_6',
                eventType: 'payment.succeeded',
                payload: { data: { subscription_id: 'sub_1', customer: { email: 'buyer@example.com' }, product_cart: [{ product_id: 'prod_team', quantity: 1 }] } },
                db: mockPrisma,
                fetchImpl
            });
            expect(mockPrisma.organization.findFirst).not.toHaveBeenCalled();
            expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
            expect(userUpdate).not.toHaveBeenCalled();
            expect(out).toMatchObject({ ignored: true, organizationId: null });
        });

        it('tells ops when a Team subscription event has no readable period', async () => {
            const saved = { url: process.env.ADMIN_ALERT_WEBHOOK_URL, force: process.env.OPS_NOTIFIER_FORCE_TEST };
            process.env.ADMIN_ALERT_WEBHOOK_URL = 'https://ops.example.com/hook';
            process.env.OPS_NOTIFIER_FORCE_TEST = 'true';
            const opsFetch = jest.fn(async (url) => {
                if (String(url).includes('/subscriptions/')) {
                    return { ok: true, status: 200, json: async () => ({ status: 'active' }) };
                }
                return { ok: true, status: 200 };
            });
            try {
                userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
                await processDodoWebhookEvent({
                    eventId: 'evt_9',
                    eventType: 'subscription.active',
                    payload: { data: teamData({ next_billing_date: undefined, metadata: { userId: 'u1' } }) },
                    db: mockPrisma,
                    fetchImpl: opsFetch
                });
                expect(userUpdate).not.toHaveBeenCalled();
                const sent = opsFetch.mock.calls.filter((c) => c[0] === 'https://ops.example.com/hook').map((c) => JSON.parse(c[1].body));
                expect(sent).toContainEqual(expect.objectContaining({ eventType: 'USER_PLAN_MISSING_PERIOD', fields: expect.objectContaining({ userId: 'u1' }) }));
            } finally {
                for (const [key, value] of [['ADMIN_ALERT_WEBHOOK_URL', saved.url], ['OPS_NOTIFIER_FORCE_TEST', saved.force]]) {
                    if (value === undefined) delete process.env[key]; else process.env[key] = value;
                }
            }
        });

        it.each([
            ['a matched account', () => userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null }), { metadata: { userId: 'u1' } }, true],
            ['no matching account', () => userFindUnique.mockResolvedValue(null), {}, false]
        ])('tells ops when a Team activation is skipped because Dodo reports the subscription inactive (%s)', async (_label, arrange, extra, matched) => {
            // A skipped grant is recorded, so Dodo never retries it. If Dodo had not settled the
            // payment yet, a paying customer would get no Team and nobody would hear of it.
            const saved = { url: process.env.ADMIN_ALERT_WEBHOOK_URL, force: process.env.OPS_NOTIFIER_FORCE_TEST };
            process.env.ADMIN_ALERT_WEBHOOK_URL = 'https://ops.example.com/hook';
            process.env.OPS_NOTIFIER_FORCE_TEST = 'true';
            const opsFetch = jest.fn(async (url) => {
                if (String(url).includes('/subscriptions/')) {
                    return { ok: true, status: 200, json: async () => ({ status: 'pending' }) };
                }
                return { ok: true, status: 200 };
            });
            try {
                arrange();
                await processDodoWebhookEvent({
                    eventId: 'evt_skip',
                    eventType: 'subscription.active',
                    payload: { data: teamData(extra) },
                    db: mockPrisma,
                    fetchImpl: opsFetch
                });
                expect(userUpdate).not.toHaveBeenCalled();
                const sent = opsFetch.mock.calls.filter((c) => c[0] === 'https://ops.example.com/hook').map((c) => JSON.parse(c[1].body));
                const skipped = sent.filter((b) => b.eventType === 'USER_PLAN_GRANT_SKIPPED');
                expect(skipped).toHaveLength(1);
                expect(skipped[0].summary).toContain('"pending"');
                expect(skipped[0].fields).toMatchObject({ subscriptionId: 'sub_1', ...(matched ? { userId: 'u1' } : {}) });
                expect(JSON.stringify(skipped[0])).not.toContain('Buyer@Example.com');
            } finally {
                userFindUnique.mockReset();
                for (const [key, value] of [['ADMIN_ALERT_WEBHOOK_URL', saved.url], ['OPS_NOTIFIER_FORCE_TEST', saved.force]]) {
                    if (value === undefined) delete process.env[key]; else process.env[key] = value;
                }
            }
        });

        it('never guesses an organization by email for a subscription payment, even one not stored on anyone yet', async () => {
            // Regression: payment.succeeded first, with no product and no metadata, used to bind
            // the Team subscription to the buyer's organization for good.
            mockPrisma.organization.findFirst.mockResolvedValue({ id: 'org-owned', slug: 'mine' });
            const out = await processDodoWebhookEvent({
                eventId: 'evt_7',
                eventType: 'payment.succeeded',
                payload: { data: { subscription_id: 'sub_new', customer: { email: 'buyer@example.com' } } },
                db: mockPrisma,
                fetchImpl
            });
            expect(mockPrisma.organization.findFirst).not.toHaveBeenCalled();
            expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
            expect(out).toMatchObject({ ignored: true, organizationId: null });

            // The subscription event that follows names Team and goes to the buyer.
            userFindUnique.mockResolvedValueOnce(null)
                .mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            const next = await processDodoWebhookEvent({
                eventId: 'evt_7b',
                eventType: 'subscription.active',
                payload: { data: teamData({ subscription_id: 'sub_new' }) },
                db: mockPrisma,
                fetchImpl
            });
            expect(next).toMatchObject({ userPlanMatched: true, organizationId: null });
            expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
        });

        it('never guesses an organization by email for a subscription event whose subscription belongs to a user', async () => {
            mockPrisma.organization.findFirst.mockResolvedValue({ id: 'org-owned', slug: 'mine' });
            userFindUnique.mockResolvedValueOnce({ id: 'u1' });
            await processDodoWebhookEvent({
                eventId: 'evt_8',
                eventType: 'subscription.on_hold',
                payload: { data: { subscription_id: 'sub_1', product_id: 'prod_org', customer: { email: 'buyer@example.com' } } },
                db: mockPrisma,
                fetchImpl
            });
            expect(mockPrisma.organization.findFirst).not.toHaveBeenCalled();
            expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
        });

        it('never activates an organization by its buyer email: an organization purchase needs a checkout token', async () => {
            // Was: an organization product with no organization named fell back to the buyer's own
            // organization by email. Activation now needs the server-issued checkout token.
            mockPrisma.organization.findFirst.mockResolvedValue({ id: 'org-owned', slug: 'mine' });
            const out = await processDodoWebhookEvent({
                eventId: 'evt_5',
                eventType: 'subscription.active',
                payload: { data: teamData({ product_id: 'prod_org' }) },
                db: mockPrisma,
                fetchImpl
            });
            expect(mockPrisma.organization.findFirst).not.toHaveBeenCalled();
            expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
            expect(out).toMatchObject({ ignored: true, organizationId: null });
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

        it('out-of-order guard: immediate cancel processed before a retried subscription.active does not re-grant Team', async () => {
            // Step 1: immediate cancel revokes Team while keeping planSubscriptionId.
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', deletedAt: null });
            await processDodoWebhookEvent({
                eventId: 'evt_cancel_first',
                eventType: 'subscription.cancelled',
                payload: { data: teamData({ cancel_at_next_billing_date: false }) },
                db: mockPrisma,
                fetchImpl,
                now: NOW
            });
            expect(userUpdate).toHaveBeenCalledWith({
                where: { id: 'u1' },
                data: { plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0 }
            });
            userUpdate.mockClear();

            // Step 2: retried subscription.active arrives with a future next_billing_date, but Dodo says cancelled.
            const cancelledFetch = jest.fn(async () => ({
                ok: true,
                status: 200,
                json: async () => ({ subscription_id: 'sub_1', status: 'cancelled' })
            }));
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null });
            const retryOut = await processDodoWebhookEvent({
                eventId: 'evt_active_retried',
                eventType: 'subscription.active',
                payload: { data: teamData({ metadata: { userId: 'u1' } }) },
                db: mockPrisma,
                fetchImpl: cancelledFetch,
                now: NOW
            });
            expect(cancelledFetch).toHaveBeenCalledWith(
                'https://test.dodopayments.com/subscriptions/sub_1',
                expect.objectContaining({ method: 'GET' })
            );
            expect(userUpdate).not.toHaveBeenCalled();
            expect(retryOut).toMatchObject({ processed: true, userPlanMatched: true });
            expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
                data: expect.objectContaining({ action: 'USER_PLAN_GRANT_IGNORED' })
            }));
        });

        it('out-of-order guard: subscription.renewed does not grant when Dodo status is not active, and throws on fetch failure', async () => {
            const onHoldFetch = jest.fn(async () => ({
                ok: true,
                status: 200,
                json: async () => ({ subscription_id: 'sub_1', status: 'on_hold' })
            }));
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null });
            await processDodoWebhookEvent({
                eventId: 'evt_renew_hold',
                eventType: 'subscription.renewed',
                payload: { data: teamData({ metadata: { userId: 'u1' } }) },
                db: mockPrisma,
                fetchImpl: onHoldFetch,
                now: NOW
            });
            expect(userUpdate).not.toHaveBeenCalled();

            // Fetch failure must throw outside transaction so billingWebhookEvent is not recorded and Dodo retries.
            mockPrisma.billingWebhookEvent.create.mockClear();
            const failingFetch = jest.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }));
            await expect(processDodoWebhookEvent({
                eventId: 'evt_active_fail',
                eventType: 'subscription.active',
                payload: { data: teamData({ metadata: { userId: 'u1' } }) },
                db: mockPrisma,
                fetchImpl: failingFetch,
                now: NOW
            })).rejects.toMatchObject({ statusCode: 502, code: 'BILL_003' });
            expect(mockPrisma.billingWebhookEvent.create).not.toHaveBeenCalled();
        });
    });

    describe('refund and dispute webhooks for personal Team', () => {
        const withOpsWebhook = async (fn) => {
            const saved = { url: process.env.ADMIN_ALERT_WEBHOOK_URL, force: process.env.OPS_NOTIFIER_FORCE_TEST };
            process.env.ADMIN_ALERT_WEBHOOK_URL = 'https://ops.example.com/hook';
            process.env.OPS_NOTIFIER_FORCE_TEST = 'true';
            try {
                return await fn();
            } finally {
                for (const [key, value] of [['ADMIN_ALERT_WEBHOOK_URL', saved.url], ['OPS_NOTIFIER_FORCE_TEST', saved.force]]) {
                    if (value === undefined) delete process.env[key]; else process.env[key] = value;
                }
            }
        };

        const mockDodoAndOpsFetch = ({ payment = { payment_id: 'pay_1', subscription_id: 'sub_1' }, subscription = { subscription_id: 'sub_1', status: 'active', next_billing_date: FUTURE } } = {}) =>
            jest.fn(async (url) => {
                const target = String(url);
                if (target.includes('/payments/')) {
                    return { ok: true, status: 200, json: async () => payment };
                }
                if (target.includes('/subscriptions/')) {
                    return { ok: true, status: 200, json: async () => subscription };
                }
                return { ok: true, status: 200 };
            });

        it('ends Team immediately on full refund while keeping planSubscriptionId and notifying ops', async () => {
            await withOpsWebhook(async () => {
                userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', deletedAt: null });
                const dodoFetch = mockDodoAndOpsFetch();
                const out = await processDodoWebhookEvent({
                    eventId: 'evt_ref_full',
                    eventType: 'refund.succeeded',
                    payload: { data: { refund_id: 'ref_1', payment_id: 'pay_1', is_partial: false } },
                    db: mockPrisma,
                    fetchImpl: dodoFetch,
                    now: NOW
                });
                expect(out).toMatchObject({ processed: true, userPlanMatched: true, organizationId: null });
                expect(dodoFetch).toHaveBeenCalledWith('https://test.dodopayments.com/payments/pay_1', expect.objectContaining({ method: 'GET' }));
                expect(userUpdate).toHaveBeenCalledWith({
                    where: { id: 'u1' },
                    data: { plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0, planRevokedThrough: expect.any(Date) }
                });
                expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
                    data: expect.objectContaining({ userId: 'u1', action: 'USER_PLAN_REFUND_REVOKED' })
                }));
                const opsCalls = dodoFetch.mock.calls.filter((c) => c[0] === 'https://ops.example.com/hook').map((c) => JSON.parse(c[1].body));
                expect(opsCalls).toHaveLength(1);
                expect(opsCalls[0].summary).toContain('sub_1');
                expect(opsCalls[0].fields.subscriptionId).toBe('sub_1');
            });
        });

        it('keeps Team on partial refund and refund.failed, auditing and notifying ops', async () => {
            await withOpsWebhook(async () => {
                for (const [eventId, eventType, data, expectedAction] of [
                    ['evt_ref_part', 'refund.succeeded', { refund_id: 'ref_2', payment_id: 'pay_1', is_partial: true }, 'USER_PLAN_PARTIAL_REFUND'],
                    ['evt_ref_fail', 'refund.failed', { refund_id: 'ref_3', payment_id: 'pay_1' }, 'USER_PLAN_REFUND_FAILED']
                ]) {
                    userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', deletedAt: null });
                    const dodoFetch = mockDodoAndOpsFetch();
                    await processDodoWebhookEvent({
                        eventId,
                        eventType,
                        payload: { data },
                        db: mockPrisma,
                        fetchImpl: dodoFetch,
                        now: NOW
                    });
                    expect(userUpdate).not.toHaveBeenCalled();
                    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
                        data: expect.objectContaining({ userId: 'u1', action: expectedAction })
                    }));
                    const opsCalls = dodoFetch.mock.calls.filter((c) => c[0] === 'https://ops.example.com/hook');
                    expect(opsCalls).toHaveLength(1);
                }
            });
        });

        it('ends Team on dispute.opened and dispute.challenged and notifies ops', async () => {
            await withOpsWebhook(async () => {
                for (const [eventId, eventType] of [['evt_disp_open', 'dispute.opened'], ['evt_disp_chal', 'dispute.challenged']]) {
                    userUpdate.mockClear();
                    userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', deletedAt: null });
                    const dodoFetch = mockDodoAndOpsFetch();
                    await processDodoWebhookEvent({
                        eventId,
                        eventType,
                        payload: { data: { dispute_id: 'dp_1', payment_id: 'pay_1' } },
                        db: mockPrisma,
                        fetchImpl: dodoFetch,
                        now: NOW
                    });
                    expect(userUpdate).toHaveBeenCalledWith({
                        where: { id: 'u1' },
                        data: { plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0, planRevokedThrough: expect.any(Date) }
                    });
                    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
                        data: expect.objectContaining({ userId: 'u1', action: 'USER_PLAN_DISPUTE_REVOKED' })
                    }));
                    expect(dodoFetch.mock.calls.some((c) => c[0] === 'https://ops.example.com/hook')).toBe(true);
                }
            });
        });

        it('restores Team on dispute.won and dispute.cancelled only when subscription is active with future next_billing_date', async () => {
            for (const [eventId, eventType] of [['evt_disp_won', 'dispute.won'], ['evt_disp_canc', 'dispute.cancelled']]) {
                userUpdate.mockClear();
                userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null });
                const dodoFetch = mockDodoAndOpsFetch({ subscription: { subscription_id: 'sub_1', product_id: 'prod_team', status: 'active', next_billing_date: FUTURE } });
                await processDodoWebhookEvent({
                    eventId,
                    eventType,
                    payload: { data: { dispute_id: 'dp_1', payment_id: 'pay_1' } },
                    db: mockPrisma,
                    fetchImpl: dodoFetch,
                    now: NOW
                });
                expect(userUpdate).toHaveBeenCalledWith({
                    where: { id: 'u1' },
                    data: { plan: 'TEAM', planPeriodEnd: new Date(FUTURE), teamExtraSeats: 0, planRevokedThrough: null }
                });
            }

            // Does nothing if subscription is not active or next_billing_date is not in the future.
            for (const sub of [
                { subscription_id: 'sub_1', product_id: 'prod_team', status: 'cancelled', next_billing_date: FUTURE },
                { subscription_id: 'sub_1', product_id: 'prod_team', status: 'active', next_billing_date: PAST }
            ]) {
                userUpdate.mockClear();
                userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null });
                const dodoFetch = mockDodoAndOpsFetch({ subscription: sub });
                await processDodoWebhookEvent({
                    eventId: `evt_disp_noop_${sub.status}_${sub.next_billing_date}`,
                    eventType: 'dispute.won',
                    payload: { data: { dispute_id: 'dp_1', payment_id: 'pay_1' } },
                    db: mockPrisma,
                    fetchImpl: dodoFetch,
                    now: NOW
                });
                expect(userUpdate).not.toHaveBeenCalled();
            }
        });

        it('restores nothing and notifies ops on dispute.won or dispute.cancelled when product id is unrecognized', async () => {
            await withOpsWebhook(async () => {
                for (const [eventId, eventType] of [['evt_disp_unk_won', 'dispute.won'], ['evt_disp_unk_canc', 'dispute.cancelled']]) {
                    userUpdate.mockClear();
                    userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null });
                    const dodoFetch = mockDodoAndOpsFetch({
                        subscription: { subscription_id: 'sub_1', product_id: 'prod_unknown', status: 'active', next_billing_date: FUTURE }
                    });
                    const out = await processDodoWebhookEvent({
                        eventId,
                        eventType,
                        payload: { data: { dispute_id: 'dp_1', payment_id: 'pay_1' } },
                        db: mockPrisma,
                        fetchImpl: dodoFetch,
                        now: NOW
                    });
                    expect(userUpdate).not.toHaveBeenCalled();
                    expect(out).toMatchObject({ processed: true, userPlanMatched: true, planTier: 'PERSONAL' });
                    const opsCalls = dodoFetch.mock.calls.filter((c) => c[0] === 'https://ops.example.com/hook').map((c) => JSON.parse(c[1].body));
                    expect(opsCalls).toHaveLength(1);
                    expect(opsCalls[0].summary).toContain('sub_1');
                    expect(opsCalls[0].fields).toMatchObject({ userId: 'u1', subscriptionId: 'sub_1' });
                }
            });
        });

        it('keeps account revoked on dispute.accepted, dispute.lost, and dispute.expired and notifies ops', async () => {
            await withOpsWebhook(async () => {
                for (const eventType of ['dispute.accepted', 'dispute.lost', 'dispute.expired']) {
                    userUpdate.mockClear();
                    userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null });
                    const dodoFetch = mockDodoAndOpsFetch();
                    await processDodoWebhookEvent({
                        eventId: `evt_${eventType}`,
                        eventType,
                        payload: { data: { dispute_id: 'dp_1', payment_id: 'pay_1' } },
                        db: mockPrisma,
                        fetchImpl: dodoFetch,
                        now: NOW
                    });
                    expect(userUpdate).not.toHaveBeenCalled();
                    expect(mockPrisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
                        data: expect.objectContaining({ userId: 'u1', action: 'USER_PLAN_DISPUTE_CLOSED' })
                    }));
                    expect(dodoFetch.mock.calls.some((c) => c[0] === 'https://ops.example.com/hook')).toBe(true);
                }

                // If dispute.lost arrives without dispute.opened having run first, still revokes Team.
                userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', deletedAt: null });
                const dodoFetch = mockDodoAndOpsFetch();
                await processDodoWebhookEvent({
                    eventId: 'evt_lost_first',
                    eventType: 'dispute.lost',
                    payload: { data: { dispute_id: 'dp_1', payment_id: 'pay_1' } },
                    db: mockPrisma,
                    fetchImpl: dodoFetch,
                    now: NOW
                });
                expect(userUpdate).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0, planRevokedThrough: expect.any(Date) } });
            });
        });

        it('throws outside the DB transaction when payment or subscription fetch fails', async () => {
            const failPayment = jest.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }));
            await expect(processDodoWebhookEvent({
                eventId: 'evt_pay_err',
                eventType: 'refund.succeeded',
                payload: { data: { refund_id: 'ref_1', payment_id: 'pay_1', is_partial: false } },
                db: mockPrisma,
                fetchImpl: failPayment,
                now: NOW
            })).rejects.toMatchObject({ statusCode: 502, code: 'BILL_003' });
            expect(mockPrisma.billingWebhookEvent.create).not.toHaveBeenCalled();

            const failSub = jest.fn(async (url) => {
                if (String(url).includes('/payments/')) {
                    return { ok: true, status: 200, json: async () => ({ payment_id: 'pay_1', subscription_id: 'sub_1' }) };
                }
                return { ok: false, status: 502, json: async () => ({}) };
            });
            await expect(processDodoWebhookEvent({
                eventId: 'evt_sub_err',
                eventType: 'dispute.won',
                payload: { data: { dispute_id: 'dp_1', payment_id: 'pay_1' } },
                db: mockPrisma,
                fetchImpl: failSub,
                now: NOW
            })).rejects.toMatchObject({ statusCode: 502, code: 'BILL_003' });
            expect(mockPrisma.billingWebhookEvent.create).not.toHaveBeenCalled();
        });

        it('notifies ops and changes no user or organization when nobody tracks the subscription', async () => {
            await withOpsWebhook(async () => {
                const dodoFetch = mockDodoAndOpsFetch({ payment: { payment_id: 'pay_org', subscription_id: 'sub_org' } });
                const out = await processDodoWebhookEvent({
                    eventId: 'evt_untracked_disp',
                    eventType: 'dispute.opened',
                    payload: { data: { dispute_id: 'dp_org', payment_id: 'pay_org' } },
                    db: mockPrisma,
                    fetchImpl: dodoFetch,
                    now: NOW
                });
                expect(out).toMatchObject({ processed: true, userPlanMatched: false, organizationId: null });
                expect(userUpdate).not.toHaveBeenCalled();
                // Looked up as a possible organization subscription, found none, changed nothing.
                expect(mockPrisma.organizationBilling.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { dodoSubscriptionId: 'sub_org' } }));
                expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
                expect(dodoFetch.mock.calls.some((c) => c[0] === 'https://ops.example.com/hook')).toBe(true);
            });
        });

        it('never revokes or alters an ops-granted open-ended Team plan on any refund or dispute', async () => {
            for (const [eventType, data] of [
                ['refund.succeeded', { refund_id: 'r1', payment_id: 'pay_1', is_partial: false }],
                ['dispute.opened', { dispute_id: 'd1', payment_id: 'pay_1' }],
                ['dispute.won', { dispute_id: 'd1', payment_id: 'pay_1' }],
                ['dispute.lost', { dispute_id: 'd1', payment_id: 'pay_1' }]
            ]) {
                userFindUnique.mockResolvedValueOnce({ id: 'u_ops', plan: 'TEAM', planPeriodEnd: null, planSubscriptionId: 'sub_1', deletedAt: null });
                const dodoFetch = mockDodoAndOpsFetch();
                await processDodoWebhookEvent({
                    eventId: `evt_ops_${eventType}`,
                    eventType,
                    payload: { data },
                    db: mockPrisma,
                    fetchImpl: dodoFetch,
                    now: NOW
                });
                expect(userUpdate).not.toHaveBeenCalled();
            }
        });
    });

    describe('setUserPlanOps', () => {
        it('warns when an open-ended grant leaves a Dodo subscription on the account, and only then', async () => {
            userFindUnique.mockResolvedValue({ id: 'u1', plan: 'PRO', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_9', deletedAt: null });
            userUpdate.mockResolvedValue({ id: 'u1', plan: 'PRO', planPeriodEnd: null });
            const open = await setUserPlanOps({ email: 'a@b.co', plan: 'PRO', actorUserId: 'admin-1', db: mockPrisma });
            expect(open.warning).toMatch(/sub_9.*Cancel it in Dodo/);

            userUpdate.mockResolvedValue({ id: 'u1', plan: 'PRO', planPeriodEnd: new Date(FUTURE) });
            const dated = await setUserPlanOps({ email: 'a@b.co', plan: 'PRO', planPeriodEnd: FUTURE, actorUserId: 'admin-1', db: mockPrisma });
            expect(dated.warning).toBeUndefined();

            userFindUnique.mockResolvedValue({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            userUpdate.mockResolvedValue({ id: 'u1', plan: 'TEAM', planPeriodEnd: null });
            const noSub = await setUserPlanOps({ email: 'a@b.co', plan: 'TEAM', actorUserId: 'admin-1', db: mockPrisma });
            expect(noSub.warning).toBeUndefined();
        });

        it('keeps the agreed note in the audit trail only, and caps it', async () => {
            userFindUnique.mockResolvedValue({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            userUpdate.mockResolvedValue({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE) });
            await setUserPlanOps({ email: 'a@b.co', plan: 'TEAM', planPeriodEnd: FUTURE, teamExtraSeats: 12, note: `  Invoice 77, $1,400/yr ${'x'.repeat(400)}`, actorUserId: 'admin-1', db: mockPrisma });
            expect(userUpdate.mock.calls.at(-1)[0].data).not.toHaveProperty('note');
            const audit = mockPrisma.auditLog.create.mock.calls.at(-1)[0].data;
            expect(audit.action).toBe('USER_PLAN_SET_BY_OPS');
            expect(audit.metadata.note.startsWith('Invoice 77, $1,400/yr')).toBe(true);
            expect(audit.metadata.note.length).toBeLessThanOrEqual(240);
            expect(audit.metadata.to).toMatchObject({ plan: 'TEAM', teamExtraSeats: 12 });
        });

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
            expect(userUpdate.mock.calls[0][0].data).toEqual({ plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0 });
        });

        it('sets Pro with an end date and clears teamExtraSeats', async () => {
            userFindUnique.mockResolvedValue({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(FUTURE), teamExtraSeats: 3, deletedAt: null });
            userUpdate.mockResolvedValue({ id: 'u1', plan: 'PRO', planPeriodEnd: new Date(FUTURE) });
            await setUserPlanOps({ email: 'a@b.co', plan: 'PRO', planPeriodEnd: FUTURE, actorUserId: 'admin-1', db: mockPrisma });
            expect(userUpdate.mock.calls[0][0].data).toEqual({ plan: 'PRO', planPeriodEnd: new Date(FUTURE), teamExtraSeats: 0 });
        });

        it('refuses an unknown or deleted account', async () => {
            userFindUnique.mockResolvedValue(null);
            await expect(setUserPlanOps({ email: 'x@y.co', plan: 'TEAM', actorUserId: 'a', db: mockPrisma })).rejects.toMatchObject({ statusCode: 404 });
            userFindUnique.mockResolvedValue({ id: 'u', deletedAt: new Date() });
            await expect(setUserPlanOps({ email: 'x@y.co', plan: 'TEAM', actorUserId: 'a', db: mockPrisma })).rejects.toMatchObject({ statusCode: 404 });
        });
    });

    describe('Pro plan, Team add-on seats, subscription.plan_changed, and Pro refunds', () => {
        const subFetch = (sub) => jest.fn(async (url) => {
            const target = String(url);
            if (target.includes('/payments/')) {
                return { ok: true, status: 200, json: async () => ({ payment_id: 'pay_1', subscription_id: sub.subscription_id || 'sub_1' }) };
            }
            if (target.includes('/subscriptions/')) {
                return { ok: true, status: 200, json: async () => sub };
            }
            return { ok: true, status: 200 };
        });

        it('grants PRO from Pro products only, ignoring metadata planTier=TEAM and extraSeats', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            const fetchImpl = subFetch({
                subscription_id: 'sub_pro',
                status: 'active',
                product_id: 'prod_pro_annual',
                next_billing_date: FUTURE,
                addons: [{ addon_id: 'adn_seat', quantity: 5 }]
            });

            const out = await processDodoWebhookEvent({
                eventId: 'evt_pro_1',
                eventType: 'subscription.active',
                payload: {
                    data: {
                        subscription_id: 'sub_pro',
                        product_id: 'prod_pro_annual',
                        next_billing_date: FUTURE,
                        metadata: { userId: 'u1', planTier: 'TEAM', extraSeats: 10 }
                    }
                },
                db: mockPrisma,
                fetchImpl,
                now: NOW
            });

            expect(out).toMatchObject({ processed: true, planTier: 'PRO', userPlanMatched: true });
            expect(userUpdate).toHaveBeenCalledWith({
                where: { id: 'u1' },
                data: { plan: 'PRO', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_pro', teamExtraSeats: 0, planRevokedThrough: null }
            });
        });

        it('reads teamExtraSeats solely from matching Team seat add-ons on live subscription, never metadata', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
            const fetchImpl = subFetch({
                subscription_id: 'sub_team_seats',
                status: 'active',
                product_id: 'prod_team',
                next_billing_date: FUTURE,
                addons: [
                    { addon_id: 'adn_unrelated', quantity: 99 },
                    { addon_id: 'adn_seat', quantity: 4 }
                ]
            });

            await processDodoWebhookEvent({
                eventId: 'evt_team_seats_1',
                eventType: 'subscription.active',
                payload: {
                    data: {
                        subscription_id: 'sub_team_seats',
                        product_id: 'prod_team',
                        next_billing_date: FUTURE,
                        metadata: { userId: 'u1', extraSeats: 25 }
                    }
                },
                db: mockPrisma,
                fetchImpl,
                now: NOW
            });

            expect(userUpdate).toHaveBeenCalledWith({
                where: { id: 'u1' },
                data: { plan: 'TEAM', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_team_seats', teamExtraSeats: 4, planRevokedThrough: null }
            });
        });

        it('handles subscription.plan_changed like a renewal (verifies active status, updates plan and seats)', async () => {
            // Pro -> Team with 3 extra seats
            userFindUnique.mockResolvedValueOnce({
                id: 'u1', plan: 'PRO', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', teamExtraSeats: 0, deletedAt: null
            });
            const activeUpgradeFetch = subFetch({
                subscription_id: 'sub_1',
                status: 'active',
                product_id: 'prod_team_annual',
                next_billing_date: FUTURE,
                addons: [{ addon_id: 'adn_seat_annual', quantity: 3 }]
            });

            const res1 = await processDodoWebhookEvent({
                eventId: 'evt_plan_changed_1',
                eventType: 'subscription.plan_changed',
                payload: { data: { subscription_id: 'sub_1', product_id: 'prod_team_annual', next_billing_date: FUTURE } },
                db: mockPrisma,
                fetchImpl: activeUpgradeFetch,
                now: NOW
            });
            expect(res1).toMatchObject({ processed: true, planTier: 'TEAM' });
            expect(userUpdate).toHaveBeenCalledWith({
                where: { id: 'u1' },
                data: { plan: 'TEAM', planPeriodEnd: new Date(FUTURE), teamExtraSeats: 3, planRevokedThrough: null }
            });

            // Inactive subscription on plan_changed grants nothing
            userUpdate.mockClear();
            userFindUnique.mockResolvedValueOnce({
                id: 'u1', plan: 'PRO', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_1', teamExtraSeats: 0, deletedAt: null
            });
            const inactiveFetch = subFetch({
                subscription_id: 'sub_1',
                status: 'on_hold',
                product_id: 'prod_team',
                next_billing_date: FUTURE,
                addons: []
            });
            await processDodoWebhookEvent({
                eventId: 'evt_plan_changed_2',
                eventType: 'subscription.plan_changed',
                payload: { data: { subscription_id: 'sub_1', product_id: 'prod_team', next_billing_date: FUTURE } },
                db: mockPrisma,
                fetchImpl: inactiveFetch,
                now: NOW
            });
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('revokes PRO on full refund and restores PRO (not TEAM) on dispute.won, keeping ops PRO untouched', async () => {
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PRO', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_pro', teamExtraSeats: 0, deletedAt: null });
            await processDodoWebhookEvent({
                eventId: 'evt_pro_refund',
                eventType: 'refund.succeeded',
                payload: { data: { refund_id: 'ref_p1', payment_id: 'pay_1', is_partial: false } },
                db: mockPrisma,
                fetchImpl: subFetch({ subscription_id: 'sub_pro', status: 'active', product_id: 'prod_pro', next_billing_date: FUTURE }),
                now: NOW
            });
            expect(userUpdate).toHaveBeenCalledWith({
                where: { id: 'u1' },
                data: { plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0, planRevokedThrough: expect.any(Date) }
            });

            // dispute.won restores PRO
            userUpdate.mockClear();
            userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: 'sub_pro', teamExtraSeats: 0, deletedAt: null });
            await processDodoWebhookEvent({
                eventId: 'evt_pro_disp_won',
                eventType: 'dispute.won',
                payload: { data: { dispute_id: 'dp_1', payment_id: 'pay_1' } },
                db: mockPrisma,
                fetchImpl: subFetch({ subscription_id: 'sub_pro', status: 'active', product_id: 'prod_pro', next_billing_date: FUTURE }),
                now: NOW
            });
            expect(userUpdate).toHaveBeenCalledWith({
                where: { id: 'u1' },
                data: { plan: 'PRO', planPeriodEnd: new Date(FUTURE), teamExtraSeats: 0, planRevokedThrough: null }
            });

            // Ops-granted PRO (null planPeriodEnd) is never touched on refund
            userUpdate.mockClear();
            userFindUnique.mockResolvedValueOnce({ id: 'u_ops_pro', plan: 'PRO', planPeriodEnd: null, planSubscriptionId: 'sub_pro', teamExtraSeats: 0, deletedAt: null });
            await processDodoWebhookEvent({
                eventId: 'evt_ops_pro_refund',
                eventType: 'refund.succeeded',
                payload: { data: { refund_id: 'ref_p2', payment_id: 'pay_1', is_partial: false } },
                db: mockPrisma,
                fetchImpl: subFetch({ subscription_id: 'sub_pro', status: 'active', product_id: 'prod_pro', next_billing_date: FUTURE }),
                now: NOW
            });
            expect(userUpdate).not.toHaveBeenCalled();
        });

        it('keeps ops PRO unchanged with no end date across Team purchase, refund, and expiry, and notifies ops once per purchase without PII', async () => {
            const saved = { url: process.env.ADMIN_ALERT_WEBHOOK_URL, force: process.env.OPS_NOTIFIER_FORCE_TEST };
            process.env.ADMIN_ALERT_WEBHOOK_URL = 'https://ops.example.com/hook';
            process.env.OPS_NOTIFIER_FORCE_TEST = 'true';
            const userRecord = {
                id: 'u_ops_pro_2',
                email: 'ops-pro@example.com',
                plan: 'PRO',
                planPeriodEnd: null,
                planSubscriptionId: null,
                teamExtraSeats: 0,
                deletedAt: null
            };
            userFindUnique.mockImplementation(async ({ where }) => {
                if ((where.id && where.id === userRecord.id) || (where.email && where.email === userRecord.email) || (where.planSubscriptionId && where.planSubscriptionId === userRecord.planSubscriptionId)) {
                    return { ...userRecord };
                }
                return null;
            });
            const opsFetch = jest.fn(async (url) => {
                const target = String(url);
                if (target.includes('/payments/')) {
                    return { ok: true, status: 200, json: async () => ({ payment_id: 'pay_ops', subscription_id: 'sub_team_ops' }) };
                }
                if (target.includes('/subscriptions/')) {
                    return {
                        ok: true,
                        status: 200,
                        json: async () => ({
                            subscription_id: 'sub_team_ops',
                            status: 'active',
                            product_id: 'prod_team',
                            next_billing_date: FUTURE,
                            customer: { email: 'ops-pro@example.com' },
                            addons: [{ addon_id: 'adn_seat', quantity: 3 }]
                        })
                    };
                }
                return { ok: true, status: 200 };
            });

            try {
                // 1. Static Team link purchase arrives matched by email
                const purchase = await processDodoWebhookEvent({
                    eventId: 'evt_ops_esc_buy',
                    eventType: 'subscription.active',
                    payload: {
                        data: {
                            subscription_id: 'sub_team_ops',
                            product_id: 'prod_team',
                            next_billing_date: FUTURE,
                            customer: { email: 'ops-pro@example.com' },
                            addons: [{ addon_id: 'adn_seat', quantity: 3 }]
                        }
                    },
                    db: mockPrisma,
                    fetchImpl: opsFetch,
                    now: NOW
                });
                expect(purchase).toMatchObject({ processed: true, userPlanMatched: true, planTier: 'PRO' });
                expect(userUpdate).not.toHaveBeenCalled();

                // 1b. Renewals and plan changes of the same subscription do not notify ops again
                for (const [eventId, eventType] of [['evt_ops_esc_renew', 'subscription.renewed'], ['evt_ops_esc_change', 'subscription.plan_changed']]) {
                    await processDodoWebhookEvent({
                        eventId,
                        eventType,
                        payload: {
                            data: {
                                subscription_id: 'sub_team_ops',
                                product_id: 'prod_team',
                                next_billing_date: FUTURE,
                                customer: { email: 'ops-pro@example.com' },
                                addons: [{ addon_id: 'adn_seat', quantity: 3 }]
                            }
                        },
                        db: mockPrisma,
                        fetchImpl: opsFetch,
                        now: NOW
                    });
                }
                expect(userUpdate).not.toHaveBeenCalled();

                // 2. Expiry of sub_team_ops does nothing
                const expired = await processDodoWebhookEvent({
                    eventId: 'evt_ops_esc_exp',
                    eventType: 'subscription.expired',
                    payload: { data: { subscription_id: 'sub_team_ops', product_id: 'prod_team', status: 'expired', customer: { email: 'ops-pro@example.com' } } },
                    db: mockPrisma,
                    fetchImpl: opsFetch,
                    now: NOW
                });
                expect(expired).toMatchObject({ processed: true, planTier: 'PRO' });
                expect(userUpdate).not.toHaveBeenCalled();

                // 3. Full refund of sub_team_ops leaves ops PRO untouched
                await processDodoWebhookEvent({
                    eventId: 'evt_ops_esc_ref',
                    eventType: 'refund.succeeded',
                    payload: { data: { refund_id: 'ref_ops', payment_id: 'pay_ops', is_partial: false } },
                    db: mockPrisma,
                    fetchImpl: opsFetch,
                    now: NOW
                });
                expect(userUpdate).not.toHaveBeenCalled();

                const opsCalls = opsFetch.mock.calls.filter((c) => c[0] === 'https://ops.example.com/hook').map((c) => JSON.parse(c[1].body));
                const conflictNotices = opsCalls.filter((b) => b.eventType === 'USER_PLAN_OPS_GRANT_SUBSCRIPTION');
                expect(conflictNotices).toHaveLength(1);
                expect(conflictNotices[0].fields).toEqual({
                    eventId: 'evt_ops_esc_buy',
                    eventType: 'subscription.active',
                    userId: 'u_ops_pro_2',
                    subscriptionId: 'sub_team_ops'
                });
                expect(JSON.stringify(conflictNotices[0])).not.toContain('ops-pro@example.com');
            } finally {
                userFindUnique.mockReset();
                for (const [key, value] of [['ADMIN_ALERT_WEBHOOK_URL', saved.url], ['OPS_NOTIFIER_FORCE_TEST', saved.force]]) {
                    if (value === undefined) delete process.env[key]; else process.env[key] = value;
                }
            }
        });

        it('resolves an overlapping Pro and Team product id to PRO (never TEAM) and warns once', async () => {
            const { resolveIndividualPlanFromPayload } = await import('../../src/services/billing/userPlanBilling.js');
            const { default: logger } = await import('../../src/config/logger.js');
            const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
            try {
                const overlapEnv = {
                    DODO_PRODUCT_PRO_ID: 'pdt_shared_overlap',
                    DODO_PRODUCT_TEAM_ID: 'pdt_shared_overlap'
                };
                expect(resolveIndividualPlanFromPayload({ product_id: 'pdt_shared_overlap' }, overlapEnv)).toBe('PRO');
                expect(resolveIndividualPlanFromPayload({ product_id: 'pdt_shared_overlap' }, overlapEnv)).toBe('PRO');
                expect(warnSpy).toHaveBeenCalledTimes(1);
            } finally {
                warnSpy.mockRestore();
            }
        });

        it('uses Pro or Team wording in ops notices according to the plan, with no personal data', async () => {
            const saved = { url: process.env.ADMIN_ALERT_WEBHOOK_URL, force: process.env.OPS_NOTIFIER_FORCE_TEST };
            process.env.ADMIN_ALERT_WEBHOOK_URL = 'https://ops.example.com/hook';
            process.env.OPS_NOTIFIER_FORCE_TEST = 'true';
            const opsFetch = jest.fn(async (url) => {
                const target = String(url);
                if (target.includes('/payments/')) {
                    return { ok: true, status: 200, json: async () => ({ payment_id: 'pay_pro', subscription_id: 'sub_pro' }) };
                }
                if (target.includes('/subscriptions/')) {
                    return { ok: true, status: 200, json: async () => ({ subscription_id: 'sub_pro', status: 'pending', product_id: 'prod_pro' }) };
                }
                return { ok: true, status: 200 };
            });

            try {
                // 1. Skipped Pro activation says "Pro"
                userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, deletedAt: null });
                await processDodoWebhookEvent({
                    eventId: 'evt_pro_skip_copy',
                    eventType: 'subscription.active',
                    payload: { data: { subscription_id: 'sub_pro', product_id: 'prod_pro', customer: { email: 'secret@example.com' } } },
                    db: mockPrisma,
                    fetchImpl: opsFetch
                });

                // 2. Full refund of PRO user says "Pro"
                userFindUnique.mockResolvedValueOnce({ id: 'u1', plan: 'PRO', planPeriodEnd: new Date(FUTURE), planSubscriptionId: 'sub_pro', deletedAt: null });
                await processDodoWebhookEvent({
                    eventId: 'evt_pro_refund_copy',
                    eventType: 'refund.succeeded',
                    payload: { data: { refund_id: 'ref_pro', payment_id: 'pay_pro', is_partial: false } },
                    db: mockPrisma,
                    fetchImpl: opsFetch,
                    now: NOW
                });

                // 3. Unmatched Pro payment says "Pro"
                userFindUnique.mockResolvedValue(null);
                const activeProFetch = jest.fn(async (url) => {
                    if (String(url).includes('/subscriptions/')) {
                        return { ok: true, status: 200, json: async () => ({ subscription_id: 'sub_pro_2', status: 'active', product_id: 'prod_pro', next_billing_date: FUTURE }) };
                    }
                    return { ok: true, status: 200 };
                });
                await processDodoWebhookEvent({
                    eventId: 'evt_pro_unmatched_copy',
                    eventType: 'subscription.active',
                    payload: { data: { subscription_id: 'sub_pro_2', product_id: 'prod_pro', next_billing_date: FUTURE, customer: { email: 'missing@example.com' } } },
                    db: mockPrisma,
                    fetchImpl: activeProFetch,
                    now: NOW
                });

                const sent1 = opsFetch.mock.calls.filter((c) => c[0] === 'https://ops.example.com/hook').map((c) => JSON.parse(c[1].body));
                const sent2 = activeProFetch.mock.calls.filter((c) => c[0] === 'https://ops.example.com/hook').map((c) => JSON.parse(c[1].body));
                const skipped = sent1.find((b) => b.eventType === 'USER_PLAN_GRANT_SKIPPED');
                const refunded = sent1.find((b) => b.eventType === 'USER_PLAN_REFUND_REVOKED');
                const unmatched = sent2.find((b) => b.eventType === 'USER_PLAN_UNMATCHED_PAYMENT');

                expect(skipped.summary).toContain('Pro activation');
                expect(skipped.summary).not.toContain('Team');
                expect(refunded.summary).toContain('Pro user');
                expect(refunded.summary).not.toContain('Team');
                expect(unmatched.summary).toContain('Pro payment');
                expect(unmatched.summary).not.toContain('Team');
                expect(JSON.stringify([...sent1, ...sent2])).not.toContain('secret@example.com');
                expect(JSON.stringify([...sent1, ...sent2])).not.toContain('missing@example.com');
            } finally {
                userFindUnique.mockReset();
                for (const [key, value] of [['ADMIN_ALERT_WEBHOOK_URL', saved.url], ['OPS_NOTIFIER_FORCE_TEST', saved.force]]) {
                    if (value === undefined) delete process.env[key]; else process.env[key] = value;
                }
            }
        });
    });

    describe('a plan ended by a refund or dispute stays ended for that period', () => {
        // One stateful account, driven through the real webhook. Before this guard, a dispute
        // followed by a cancel-at-period-end toggle in the portal (Dodo sends plan_changed) gave the
        // plan back for free, and so did a retried activation for the refunded period.
        const NEXT = '2027-02-09T12:00:00.000Z';
        let account;
        const ops = [];
        const saved = {};
        beforeEach(() => {
            account = {
                id: 'u1', email: 'buyer@example.com', plan: 'TEAM', planPeriodEnd: new Date(FUTURE),
                planSubscriptionId: 'sub_1', teamExtraSeats: 2, planRevokedThrough: null, deletedAt: null
            };
            ops.length = 0;
            saved.url = process.env.ADMIN_ALERT_WEBHOOK_URL;
            saved.force = process.env.OPS_NOTIFIER_FORCE_TEST;
            process.env.ADMIN_ALERT_WEBHOOK_URL = 'https://ops.example.com/hook';
            process.env.OPS_NOTIFIER_FORCE_TEST = 'true';
            userFindUnique.mockImplementation(async ({ where }) => {
                const hit = (where.id && where.id === account.id)
                    || (where.planSubscriptionId && where.planSubscriptionId === account.planSubscriptionId)
                    || (where.email && where.email === account.email);
                return hit ? { ...account } : null;
            });
            userUpdate.mockImplementation(async ({ data }) => {
                Object.assign(account, data);
                return { ...account };
            });
        });
        afterEach(() => {
            for (const [key, value] of [['ADMIN_ALERT_WEBHOOK_URL', saved.url], ['OPS_NOTIFIER_FORCE_TEST', saved.force]]) {
                if (value === undefined) delete process.env[key]; else process.env[key] = value;
            }
        });

        // Dodo still reports the subscription active (ops have not cancelled it yet).
        const dodo = (nextBillingDate = FUTURE, extra = {}) => jest.fn(async (url, init) => {
            const target = String(url);
            if (target === 'https://ops.example.com/hook') {
                ops.push(JSON.parse(init.body));
                return { ok: true, status: 200 };
            }
            if (target.includes('/payments/')) return { ok: true, status: 200, json: async () => ({ payment_id: 'pay_1', subscription_id: 'sub_1' }) };
            if (target.includes('/subscriptions/')) {
                return {
                    ok: true, status: 200,
                    json: async () => ({ subscription_id: 'sub_1', status: 'active', product_id: 'prod_team', next_billing_date: nextBillingDate, addons: [{ addon_id: 'adn_seat', quantity: 2 }], ...extra })
                };
            }
            return { ok: true, status: 200 };
        });
        let n = 0;
        const send = (eventType, data, fetchImpl = dodo()) => processDodoWebhookEvent({
            eventId: `evt_revoked_${++n}`, eventType, payload: { data }, db: mockPrisma, fetchImpl, now: NOW
        });
        const subData = { subscription_id: 'sub_1', product_id: 'prod_team', next_billing_date: FUTURE };

        it.each([
            ['a dispute', 'dispute.opened', { payment_id: 'pay_1', dispute_id: 'dsp_1' }],
            ['a full refund', 'refund.succeeded', { payment_id: 'pay_1', refund_id: 'rfn_1', is_partial: false }]
        ])('after %s, a plan_changed from the portal does not restore the plan, and ops are told', async (_label, type, payload) => {
            await send(type, payload);
            expect(account).toMatchObject({ plan: 'PERSONAL', teamExtraSeats: 0, planSubscriptionId: 'sub_1' });
            expect(account.planRevokedThrough).toEqual(new Date(FUTURE));

            await send('subscription.plan_changed', { ...subData, cancel_at_next_billing_date: true });
            expect(account).toMatchObject({ plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0 });
            expect(ops.map((o) => o.eventType)).toContain('USER_PLAN_REVOKED_SUBSCRIPTION_ACTIVE');
            expect(JSON.stringify(ops)).not.toContain('buyer@example.com');
        });

        it('after a full refund, a retried activation for the same period does not restore the plan', async () => {
            await send('refund.succeeded', { payment_id: 'pay_1', refund_id: 'rfn_1', is_partial: false });
            await send('subscription.active', subData);
            await send('subscription.renewed', subData);
            expect(account).toMatchObject({ plan: 'PERSONAL', planPeriodEnd: null });
            expect(ops.filter((o) => o.eventType === 'USER_PLAN_REVOKED_SUBSCRIPTION_ACTIVE')).toHaveLength(2);
        });

        it('after a full refund, a genuine renewal for the next period grants again and clears the mark', async () => {
            await send('refund.succeeded', { payment_id: 'pay_1', refund_id: 'rfn_1', is_partial: false });
            await send('subscription.renewed', { ...subData, next_billing_date: NEXT }, dodo(NEXT));
            expect(account).toMatchObject({ plan: 'TEAM', teamExtraSeats: 2, planRevokedThrough: null });
            expect(account.planPeriodEnd).toEqual(new Date(NEXT));
        });

        it('a live Team account changing seats through plan_changed gets the new seats', async () => {
            await send('subscription.plan_changed', subData, dodo(FUTURE, { addons: [{ addon_id: 'adn_seat', quantity: 5 }] }));
            expect(account).toMatchObject({ plan: 'TEAM', teamExtraSeats: 5 });
        });

        it('plan_changed never makes a Personal account paid, even with no refund on record', async () => {
            account = { ...account, plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0 };
            await send('subscription.plan_changed', subData);
            expect(account).toMatchObject({ plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0 });
        });

        it('a plan that simply lapsed is not reported to ops as ended by a refund or dispute', async () => {
            account = { ...account, plan: 'TEAM', planPeriodEnd: new Date(PAST), planRevokedThrough: null };
            await send('subscription.plan_changed', subData);
            expect(ops.map((o) => o.eventType)).not.toContain('USER_PLAN_REVOKED_SUBSCRIPTION_ACTIVE');
        });

        it('refunding a renewal whose webhook is late marks Dodo\'s period, so the late webhook cannot restore it', async () => {
            // Stored period ends at FUTURE; Dodo already renewed to NEXT and that payment is refunded.
            await send('refund.succeeded', { payment_id: 'pay_1', refund_id: 'rfn_2', is_partial: false }, dodo(NEXT));
            expect(account.planRevokedThrough).toEqual(new Date(NEXT));
            await send('subscription.renewed', { ...subData, next_billing_date: NEXT }, dodo(NEXT));
            expect(account).toMatchObject({ plan: 'PERSONAL', planPeriodEnd: null });
        });

        it('still ends access on a full refund when Dodo cannot be read for the subscription', async () => {
            const flaky = jest.fn(async (url, init) => {
                const target = String(url);
                if (target === 'https://ops.example.com/hook') { ops.push(JSON.parse(init.body)); return { ok: true, status: 200 }; }
                if (target.includes('/payments/')) return { ok: true, status: 200, json: async () => ({ payment_id: 'pay_1', subscription_id: 'sub_1' }) };
                return { ok: false, status: 503, json: async () => ({}) };
            });
            await send('refund.succeeded', { payment_id: 'pay_1', refund_id: 'rfn_3', is_partial: false }, flaky);
            expect(account).toMatchObject({ plan: 'PERSONAL', planPeriodEnd: null });
            expect(account.planRevokedThrough).toEqual(new Date(FUTURE));
            const notice = ops.find((o) => o.eventType === 'USER_PLAN_REFUND_REVOKED');
            expect(notice.summary).toMatch(/Dodo could not be read/);
        });

        it('locks the subscription before reading the account, for plan events and for refunds', async () => {
            const lockKeys = () => mockPrisma.$queryRaw.mock.calls.map((c) => c.slice(1).join(','));
            mockPrisma.$queryRaw.mockClear();
            userFindUnique.mockClear();
            await send('subscription.renewed', subData);
            expect(lockKeys()).toEqual(['user-plan-sub:sub_1']);
            expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(userFindUnique.mock.invocationCallOrder[0]);

            mockPrisma.$queryRaw.mockClear();
            userFindUnique.mockClear();
            await send('refund.succeeded', { payment_id: 'pay_1', refund_id: 'rfn_4', is_partial: false });
            expect(lockKeys()).toEqual(['user-plan-sub:sub_1']);
            expect(String(mockPrisma.$queryRaw.mock.calls[0][0].join('?'))).toMatch(/pg_advisory_xact_lock/);
            expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(userFindUnique.mock.invocationCallOrder[0]);

            // Real checkouts carry the buyer's user id, which is read first: the lock must still come before it.
            mockPrisma.$queryRaw.mockClear();
            userFindUnique.mockClear();
            await processDodoWebhookEvent({
                eventId: `evt_revoked_meta_${++n}`, eventType: 'subscription.renewed',
                payload: { data: { ...subData, metadata: { userId: 'u1' } }, metadata: { userId: 'u1' } },
                db: mockPrisma, fetchImpl: dodo(), now: NOW
            });
            expect(userFindUnique.mock.calls[0][0].where).toEqual({ id: 'u1' });
            expect(lockKeys()).toEqual(['user-plan-sub:sub_1']);
            expect(mockPrisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(userFindUnique.mock.invocationCallOrder[0]);
        });

        it('tells ops once when a subscription already on the account keeps renewing after ops granted the plan', async () => {
            // Paid Pro on sub_1, then ops granted Pro with no end date; Dodo keeps charging sub_1.
            account = { ...account, plan: 'PRO', planPeriodEnd: null, teamExtraSeats: 0 };
            const proData = { ...subData, product_id: 'prod_pro' };
            const proDodo = dodo(FUTURE, { product_id: 'prod_pro', addons: [] });
            await send('subscription.renewed', proData, proDodo);
            await send('subscription.renewed', proData, proDodo);
            await send('subscription.active', proData, proDodo);
            const notices = ops.filter((o) => o.eventType === 'USER_PLAN_OPS_GRANT_SUBSCRIPTION');
            expect(notices).toHaveLength(1);
            expect(notices[0].fields).toMatchObject({ userId: 'u1', subscriptionId: 'sub_1', eventType: 'subscription.renewed' });
            expect(account).toMatchObject({ plan: 'PRO', planPeriodEnd: null });
        });
    });
});
