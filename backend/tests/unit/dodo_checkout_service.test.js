import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const userFindUnique = jest.fn();
const teamMemberFindMany = jest.fn();
const mockPrisma = {
    user: { findUnique: userFindUnique },
    teamMember: { findMany: teamMemberFindMany }
};
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));

const {
    changeTeamExtraSeats,
    createTeamCheckout,
    createBillingPortal,
    previewProToTeamUpgrade,
    previewTeamExtraSeats,
    resolveDodoApiBase,
    isCheckoutConfigured,
    isTeamCheckoutConfigured,
    proProductFor,
    teamProductFor,
    teamSeatAddonFor,
    upgradeProToTeam
} = await import('../../src/services/billing/dodoCheckoutService.js');

const NOW = new Date('2026-12-10T12:00:00.000Z');
const ENV = {
    DODO_PAYMENTS_API_KEY: 'dodo_live_fake',
    DODO_PRODUCT_PRO_ID: 'pdt_pro_month',
    DODO_PRODUCT_PRO_ANNUAL_ID: 'pdt_pro_year',
    DODO_PRODUCT_TEAM_ID: 'pdt_month',
    DODO_PRODUCT_TEAM_ANNUAL_ID: 'pdt_year',
    DODO_ADDON_TEAM_SEAT_ID: 'adn_seat_month',
    DODO_ADDON_TEAM_SEAT_ANNUAL_ID: 'adn_seat_year',
    FRONTEND_URL: 'https://app.example.com/'
};
const buyer = { id: 'u1', email: 'buyer@example.com', name: 'Buyer', plan: 'PERSONAL', planPeriodEnd: null, deletedAt: null };
const okResponse = (body = { session_id: 'cks_1', checkout_url: 'https://checkout.dodopayments.com/session/cks_1' }) =>
    ({ ok: true, status: 200, json: async () => body });

describe('Dodo Team checkout', () => {
    let fetchImpl;
    beforeEach(() => {
        jest.clearAllMocks();
        userFindUnique.mockResolvedValue(buyer);
        teamMemberFindMany.mockResolvedValue([]);
        fetchImpl = jest.fn().mockResolvedValue(okResponse());
    });

    const run = (overrides = {}) => createTeamCheckout('u1', { cycle: 'monthly', env: ENV, db: mockPrisma, fetchImpl, now: NOW, ...overrides });

    it('creates a live session for the signed-in user with their id in the metadata', async () => {
        const out = await run();
        expect(out).toEqual({ checkoutUrl: 'https://checkout.dodopayments.com/session/cks_1', sessionId: 'cks_1' });

        const [url, init] = fetchImpl.mock.calls[0];
        expect(url).toBe('https://live.dodopayments.com/checkouts');
        expect(init.method).toBe('POST');
        expect(init.headers.Authorization).toBe('Bearer dodo_live_fake');
        const body = JSON.parse(init.body);
        expect(body).toEqual({
            product_cart: [{ product_id: 'pdt_month', quantity: 1 }],
            customer: { email: 'buyer@example.com', name: 'Buyer' },
            return_url: 'https://app.example.com/settings/upgrade/done/team',
            cancel_url: 'https://app.example.com/pricing',
            metadata: { userId: 'u1', planTier: 'TEAM', billingCycle: 'monthly' }
        });
        // Dodo rejects nested or null metadata values.
        for (const v of Object.values(body.metadata)) expect(['string', 'number', 'boolean']).toContain(typeof v);
    });

    it('uses the annual product for annual billing', async () => {
        await run({ cycle: 'annual' });
        expect(JSON.parse(fetchImpl.mock.calls[0][1].body).product_cart[0].product_id).toBe('pdt_year');
    });

    it('leaves the name out when the account has none', async () => {
        userFindUnique.mockResolvedValue({ ...buyer, name: null });
        await run();
        expect(JSON.parse(fetchImpl.mock.calls[0][1].body).customer).toEqual({ email: 'buyer@example.com' });
    });

    it('rejects an unknown billing cycle before calling Dodo', async () => {
        await expect(run({ cycle: 'weekly' })).rejects.toMatchObject({ statusCode: 400 });
        await expect(run({ cycle: undefined })).rejects.toMatchObject({ statusCode: 400 });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('answers 503 when the key or the product for that cycle is missing', async () => {
        await expect(run({ env: { ...ENV, DODO_PAYMENTS_API_KEY: '' } })).rejects.toMatchObject({ statusCode: 503, code: 'BILL_001' });
        await expect(run({ cycle: 'annual', env: { ...ENV, DODO_PRODUCT_TEAM_ANNUAL_ID: ' ' } })).rejects.toMatchObject({ statusCode: 503 });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('refuses a second purchase while Team is paid up, but allows renewing a lapsed plan', async () => {
        userFindUnique.mockResolvedValue({ ...buyer, plan: 'TEAM', planPeriodEnd: new Date('2027-01-01T00:00:00Z') });
        await expect(run()).rejects.toMatchObject({ statusCode: 409, code: 'BILL_002' });
        expect(fetchImpl).not.toHaveBeenCalled();

        userFindUnique.mockResolvedValue({ ...buyer, plan: 'TEAM', planPeriodEnd: new Date('2026-12-01T00:00:00Z') });
        await expect(run()).resolves.toMatchObject({ sessionId: 'cks_1' });
    });

    it('does not sell Team to someone ops gave open-ended Team, or who is inside the renewal grace window', async () => {
        userFindUnique.mockResolvedValue({ ...buyer, plan: 'TEAM', planPeriodEnd: null });
        await expect(run()).rejects.toMatchObject({ statusCode: 409 });
        userFindUnique.mockResolvedValue({ ...buyer, plan: 'TEAM', planPeriodEnd: new Date(NOW.getTime() - 60 * 60 * 1000) });
        await expect(run()).rejects.toMatchObject({ statusCode: 409 });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('keeps the BILL_* code and its own message through the error middleware at 5xx', async () => {
        const { errorHandler } = await import('../../src/middleware/errorMiddleware.js');
        const send = async (err) => {
            const res = { set: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
            errorHandler(err, { id: 'req-1' }, res, jest.fn());
            return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
        };
        const notConfigured = await run({ env: { ...ENV, DODO_PAYMENTS_API_KEY: '' } }).catch((e) => e);
        await expect(send(notConfigured)).resolves.toMatchObject({ status: 503, body: { errorCode: 'BILL_001', message: 'Team checkout is not available yet.' } });

        fetchImpl.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
        const providerDown = await run().catch((e) => e);
        await expect(send(providerDown)).resolves.toMatchObject({ status: 502, body: { errorCode: 'BILL_003', message: 'Checkout is unavailable right now.' } });

        userFindUnique.mockResolvedValue({ ...buyer, plan: 'TEAM', planPeriodEnd: null });
        const already = await run().catch((e) => e);
        await expect(send(already)).resolves.toMatchObject({ status: 409, body: { errorCode: 'BILL_002' } });

        // body-parser marks its own 4xx with http-errors' `expose`; they must keep DATA_003.
        const badJson = Object.assign(new SyntaxError('Unexpected token } in JSON'), { status: 400, statusCode: 400, expose: true, type: 'entity.parse.failed' });
        await expect(send(badJson)).resolves.toMatchObject({ status: 400, body: { errorCode: 'DATA_003' } });
        const tooLarge = Object.assign(new Error('request entity too large'), { status: 413, statusCode: 413, expose: true, type: 'entity.too.large' });
        await expect(send(tooLarge)).resolves.toMatchObject({ status: 413, body: { errorCode: 'DATA_003' } });
    });

    it('refuses an account that is gone or scheduled for deletion', async () => {
        userFindUnique.mockResolvedValue(null);
        await expect(run()).rejects.toMatchObject({ statusCode: 401, code: 'AUTH_001' });
        userFindUnique.mockResolvedValue({ ...buyer, deletedAt: new Date() });
        await expect(run()).rejects.toMatchObject({ statusCode: 401 });
    });

    it('turns a Dodo rejection, a missing URL or a network failure into a 502', async () => {
        fetchImpl.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ message: 'bad key' }) });
        await expect(run()).rejects.toMatchObject({ statusCode: 502, code: 'BILL_003' });

        fetchImpl.mockResolvedValueOnce(okResponse({ session_id: 'cks_2', checkout_url: null }));
        await expect(run()).rejects.toMatchObject({ statusCode: 502 });

        fetchImpl.mockResolvedValueOnce({ ok: true, status: 200, json: async () => { throw new SyntaxError('html'); } });
        await expect(run()).rejects.toMatchObject({ statusCode: 502 });

        fetchImpl.mockRejectedValueOnce(Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
        await expect(run()).rejects.toMatchObject({ statusCode: 502 });
    });

    describe('configuration helpers', () => {
        it('goes to the test API only for a test key or an explicit setting, live otherwise', () => {
            expect(resolveDodoApiBase({ DODO_PAYMENTS_API_KEY: 'dodo_test_x' })).toBe('https://test.dodopayments.com');
            expect(resolveDodoApiBase({ DODO_PAYMENTS_API_KEY: 'dodo_live_x' })).toBe('https://live.dodopayments.com');
            expect(resolveDodoApiBase({ DODO_PAYMENTS_API_KEY: 'unprefixed' })).toBe('https://live.dodopayments.com');
            expect(resolveDodoApiBase({ DODO_PAYMENTS_API_KEY: 'dodo_live_x', DODO_PAYMENTS_ENVIRONMENT: 'TEST' })).toBe('https://test.dodopayments.com');
            expect(resolveDodoApiBase({ DODO_PAYMENTS_API_KEY: 'dodo_test_x', DODO_PAYMENTS_ENVIRONMENT: 'live' })).toBe('https://live.dodopayments.com');
        });

        it('reports a cycle as configured only with both the key and its product', () => {
            expect(isTeamCheckoutConfigured('monthly', ENV)).toBe(true);
            expect(isTeamCheckoutConfigured('annual', { ...ENV, DODO_PRODUCT_TEAM_ANNUAL_ID: '' })).toBe(false);
            expect(isTeamCheckoutConfigured('monthly', { DODO_PRODUCT_TEAM_ID: 'p' })).toBe(false);
            expect(teamProductFor('annual', ENV)).toBe('pdt_year');
            expect(teamProductFor('monthly', {})).toBeNull();
        });
    });

    describe('createBillingPortal', () => {
        const subBuyer = { id: 'u1', planSubscriptionId: 'sub_123', deletedAt: null };
        const runPortal = (overrides = {}) =>
            createBillingPortal('u1', { env: ENV, db: mockPrisma, fetchImpl, ...overrides });

        it('reads the subscription customer id and creates a customer portal session with Settings return_url', async () => {
            userFindUnique.mockResolvedValue(subBuyer);
            fetchImpl = jest.fn()
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ subscription_id: 'sub_123', customer: { customer_id: 'cus_99' } }) })
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ link: 'https://portal.dodopayments.com/sess_1' }) });

            const out = await runPortal();
            expect(out).toEqual({ url: 'https://portal.dodopayments.com/sess_1' });

            expect(fetchImpl).toHaveBeenCalledTimes(2);
            const [subUrl, subInit] = fetchImpl.mock.calls[0];
            expect(subUrl).toBe('https://live.dodopayments.com/subscriptions/sub_123');
            expect(subInit.method).toBe('GET');
            expect(subInit.headers.Authorization).toBe('Bearer dodo_live_fake');

            const [portalUrl, portalInit] = fetchImpl.mock.calls[1];
            expect(portalUrl).toBe('https://live.dodopayments.com/customers/cus_99/customer-portal/session?return_url=https%3A%2F%2Fapp.example.com%2Fsettings');
            expect(portalInit.method).toBe('POST');
            expect(portalInit.headers.Authorization).toBe('Bearer dodo_live_fake');
        });

        it('answers 409 BILL_004 when the user has no tracked subscription', async () => {
            userFindUnique.mockResolvedValue({ id: 'u1', planSubscriptionId: null, deletedAt: null });
            await expect(runPortal()).rejects.toMatchObject({ statusCode: 409, code: 'BILL_004' });
            expect(fetchImpl).not.toHaveBeenCalled();
        });

        it('answers 503 BILL_001 when the Dodo API key is missing', async () => {
            await expect(runPortal({ env: { ...ENV, DODO_PAYMENTS_API_KEY: '' } })).rejects.toMatchObject({ statusCode: 503, code: 'BILL_001' });
            expect(fetchImpl).not.toHaveBeenCalled();
        });

        it('answers 401 when the user is missing or deleted', async () => {
            userFindUnique.mockResolvedValue(null);
            await expect(runPortal()).rejects.toMatchObject({ statusCode: 401, code: 'AUTH_001' });
            userFindUnique.mockResolvedValue({ ...subBuyer, deletedAt: new Date() });
            await expect(runPortal()).rejects.toMatchObject({ statusCode: 401, code: 'AUTH_001' });
        });

        it('answers 502 BILL_003 when reading the subscription or creating the portal session fails', async () => {
            userFindUnique.mockResolvedValue(subBuyer);
            fetchImpl = jest.fn().mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) });
            await expect(runPortal()).rejects.toMatchObject({ statusCode: 502, code: 'BILL_003' });

            fetchImpl = jest.fn().mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ subscription_id: 'sub_123', customer: {} }) });
            await expect(runPortal()).rejects.toMatchObject({ statusCode: 502, code: 'BILL_003' });

            fetchImpl = jest.fn()
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ customer: { customer_id: 'cus_99' } }) })
                .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
            await expect(runPortal()).rejects.toMatchObject({ statusCode: 502, code: 'BILL_003' });

            fetchImpl = jest.fn()
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ customer: { customer_id: 'cus_99' } }) })
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ link: null }) });
            await expect(runPortal()).rejects.toMatchObject({ statusCode: 502, code: 'BILL_003' });

            fetchImpl = jest.fn().mockRejectedValueOnce(new Error('network down'));
            await expect(runPortal()).rejects.toMatchObject({ statusCode: 502, code: 'BILL_003' });
        });

        it('preserves BILL_004 through errorHandler', async () => {
            const { errorHandler } = await import('../../src/middleware/errorMiddleware.js');
            userFindUnique.mockResolvedValue({ id: 'u1', planSubscriptionId: null, deletedAt: null });
            const err = await runPortal().catch((e) => e);
            const res = { set: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
            errorHandler(err, { id: 'req-2' }, res, jest.fn());
            expect(res.status).toHaveBeenCalledWith(409);
            expect(res.json.mock.calls[0][0]).toMatchObject({ errorCode: 'BILL_004' });
        });
    });

    describe('Pro checkout, Team add-on seats, Pro->Team upgrade, and team-seats endpoint', () => {
        it('creates Pro monthly and annual checkout sessions and rejects extra seats on Pro', async () => {
            await run({ plan: 'pro', cycle: 'monthly' });
            expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toMatchObject({
                product_cart: [{ product_id: 'pdt_pro_month', quantity: 1 }],
                metadata: { userId: 'u1', planTier: 'PRO', billingCycle: 'monthly' }
            });

            expect(JSON.parse(fetchImpl.mock.calls[0][1].body).return_url).toBe('https://app.example.com/settings/upgrade/done/pro');

            await run({ plan: 'pro', cycle: 'annual' });
            expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toMatchObject({
                product_cart: [{ product_id: 'pdt_pro_year', quantity: 1 }],
                metadata: { userId: 'u1', planTier: 'PRO', billingCycle: 'annual' }
            });

            expect(proProductFor('monthly', ENV)).toBe('pdt_pro_month');
            expect(proProductFor('annual', ENV)).toBe('pdt_pro_year');
            expect(isCheckoutConfigured('pro', 'monthly', ENV)).toBe(true);
            await expect(run({ plan: 'pro', cycle: 'monthly', extraSeats: 2 })).rejects.toMatchObject({ statusCode: 400 });
        });

        it('attaches the matching monthly or annual extra-seat add-on to Team checkout when extraSeats > 0', async () => {
            await run({ plan: 'team', cycle: 'monthly', extraSeats: 3 });
            expect(JSON.parse(fetchImpl.mock.calls[0][1].body).product_cart).toEqual([{
                product_id: 'pdt_month',
                quantity: 1,
                addons: [{ addon_id: 'adn_seat_month', quantity: 3 }]
            }]);

            await run({ plan: 'team', cycle: 'annual', extraSeats: 4 });
            expect(JSON.parse(fetchImpl.mock.calls[1][1].body).product_cart).toEqual([{
                product_id: 'pdt_year',
                quantity: 1,
                addons: [{ addon_id: 'adn_seat_year', quantity: 4 }]
            }]);

            expect(teamSeatAddonFor('monthly', ENV)).toBe('adn_seat_month');
            await expect(run({ plan: 'team', cycle: 'monthly', extraSeats: 51 })).rejects.toMatchObject({ statusCode: 400 });
            await expect(run({ plan: 'team', cycle: 'monthly', extraSeats: -1 })).rejects.toMatchObject({ statusCode: 400 });
            await expect(run({ plan: 'team', cycle: 'monthly', extraSeats: 2, env: { ...ENV, DODO_ADDON_TEAM_SEAT_ID: '' } }))
                .rejects.toMatchObject({ statusCode: 503, code: 'BILL_001' });
        });

        it('refuses org-mode accounts and active Pro/Team duplicate checkouts', async () => {
            userFindUnique.mockResolvedValue({ ...buyer, hasPersonalWorkspace: false });
            await expect(run({ plan: 'pro', cycle: 'monthly' })).rejects.toMatchObject({ statusCode: 403 });

            userFindUnique.mockResolvedValue({ ...buyer, plan: 'PRO', planPeriodEnd: new Date('2027-01-01T00:00:00Z'), planSubscriptionId: 'sub_pro' });
            await expect(run({ plan: 'pro', cycle: 'monthly' })).rejects.toMatchObject({ statusCode: 409, code: 'BILL_002' });
            await expect(run({ plan: 'team', cycle: 'monthly' })).rejects.toMatchObject({ statusCode: 409, code: 'BILL_002' });

            // Active Team cannot buy Pro in checkout (must cancel in Manage billing)
            userFindUnique.mockResolvedValue({ ...buyer, plan: 'TEAM', planPeriodEnd: new Date('2027-01-01T00:00:00Z'), planSubscriptionId: 'sub_team' });
            await expect(run({ plan: 'pro', cycle: 'monthly' })).rejects.toMatchObject({ statusCode: 409, code: 'BILL_002' });
        });

        it('upgrades an active Pro subscriber to Team via change-plan using the subscription cycle and keep-cycle proration', async () => {
            // Annual Pro user requesting monthly is still upgraded to annual Team (no annual->monthly downgrade)
            userFindUnique.mockResolvedValue({
                ...buyer,
                plan: 'PRO',
                planPeriodEnd: new Date('2027-01-01T00:00:00Z'),
                planSubscriptionId: 'sub_pro_1'
            });
            fetchImpl = jest.fn()
                .mockResolvedValueOnce({
                    ok: true,
                    status: 200,
                    json: async () => ({ subscription_id: 'sub_pro_1', status: 'active', product_id: 'pdt_pro_year' })
                })
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });

            const out = await upgradeProToTeam('u1', { cycle: 'monthly', extraSeats: 2, env: ENV, db: mockPrisma, fetchImpl, now: NOW });
            expect(out).toEqual({ upgraded: true, cycle: 'annual', extraSeats: 2, paymentLink: null });
            expect(fetchImpl).toHaveBeenCalledTimes(2);
            expect(fetchImpl.mock.calls[0][0]).toBe('https://live.dodopayments.com/subscriptions/sub_pro_1');
            const [url, init] = fetchImpl.mock.calls[1];
            expect(url).toBe('https://live.dodopayments.com/subscriptions/sub_pro_1/change-plan');
            expect(init.method).toBe('POST');
            expect(JSON.parse(init.body)).toEqual({
                product_id: 'pdt_year',
                quantity: 1,
                proration_billing_mode: 'prorated_immediately_keep_cycle',
                effective_at: 'immediately',
                on_payment_failure: 'prevent_change',
                addons: [{ addon_id: 'adn_seat_year', quantity: 2 }]
            });
        });

        it('refuses Pro->Team upgrade or preview when Dodo subscription is inactive or not a Pro product', async () => {
            userFindUnique.mockResolvedValue({
                ...buyer,
                plan: 'PRO',
                planPeriodEnd: new Date('2027-01-01T00:00:00Z'),
                planSubscriptionId: 'sub_pro_1'
            });

            for (const sub of [
                { subscription_id: 'sub_pro_1', status: 'on_hold', product_id: 'pdt_pro_month' },
                { subscription_id: 'sub_pro_1', status: 'cancelled', product_id: 'pdt_pro_year' },
                { subscription_id: 'sub_pro_1', status: 'active', product_id: 'pdt_other' },
                { subscription_id: 'sub_pro_1', status: 'active', product_id: 'pdt_month' }
            ]) {
                fetchImpl = jest.fn().mockResolvedValueOnce({ ok: true, status: 200, json: async () => sub });
                await expect(upgradeProToTeam('u1', { extraSeats: 0, env: ENV, db: mockPrisma, fetchImpl, now: NOW }))
                    .rejects.toMatchObject({ statusCode: 409, code: 'BILL_004' });
                expect(fetchImpl).toHaveBeenCalledTimes(1);
            }
        });

        it('previews Pro->Team upgrade via change-plan/preview and returns paymentLink when change-plan returns one', async () => {
            userFindUnique.mockResolvedValue({
                ...buyer,
                plan: 'PRO',
                planPeriodEnd: new Date('2027-01-01T00:00:00Z'),
                planSubscriptionId: 'sub_pro_m'
            });
            fetchImpl = jest.fn()
                .mockResolvedValueOnce({
                    ok: true,
                    status: 200,
                    json: async () => ({
                        subscription_id: 'sub_pro_m',
                        status: 'active',
                        product_id: 'pdt_pro_month',
                        next_billing_date: '2027-01-10T00:00:00Z'
                    })
                })
                .mockResolvedValueOnce({
                    ok: true,
                    status: 200,
                    json: async () => ({
                        immediate_charge: {
                            summary: { total_amount: 1500, currency: 'USD', tax: 0, customer_credits: 0 }
                        },
                        new_plan: { next_billing_date: '2027-01-10T00:00:00Z' }
                    })
                });

            const preview = await previewProToTeamUpgrade('u1', { extraSeats: 1, env: ENV, db: mockPrisma, fetchImpl, now: NOW });
            expect(preview).toEqual({
                cycle: 'monthly',
                extraSeats: 1,
                seatLimit: 6,
                immediateCharge: { amount: 1500, currency: 'USD', tax: 0, customerCredits: 0 },
                nextBillingDate: '2027-01-10T00:00:00Z'
            });
            expect(fetchImpl.mock.calls[1][0]).toBe('https://live.dodopayments.com/subscriptions/sub_pro_m/change-plan/preview');
            expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({
                product_id: 'pdt_month',
                quantity: 1,
                proration_billing_mode: 'prorated_immediately_keep_cycle',
                effective_at: 'immediately',
                on_payment_failure: 'prevent_change',
                addons: [{ addon_id: 'adn_seat_month', quantity: 1 }]
            });

            // Change-plan returning a payment_link marks upgraded: false and exposes paymentLink
            fetchImpl = jest.fn()
                .mockResolvedValueOnce({
                    ok: true,
                    status: 200,
                    json: async () => ({ subscription_id: 'sub_pro_m', status: 'active', product_id: 'pdt_pro_month' })
                })
                .mockResolvedValueOnce({
                    ok: true,
                    status: 200,
                    json: async () => ({ payment_link: 'https://checkout.dodopayments.com/pay_123' })
                });
            const withLink = await upgradeProToTeam('u1', { extraSeats: 0, env: ENV, db: mockPrisma, fetchImpl, now: NOW });
            expect(withLink).toEqual({
                upgraded: false,
                cycle: 'monthly',
                extraSeats: 0,
                paymentLink: 'https://checkout.dodopayments.com/pay_123'
            });
        });

        describe('online order limit (BILLING_MAX_ORDER_CENTS)', () => {
            const CAPPED = { ...ENV, BILLING_MAX_ORDER_CENTS: '300000' };

            it('refuses a Team checkout over $3,000 before any Dodo call, and allows one at the limit', async () => {
                // annual: $468 + $96 each. 26 extra = $2,964 (ok); 27 extra = $3,060 (over).
                const over = await createTeamCheckout('u1', { cycle: 'annual', extraSeats: 27, env: CAPPED, db: mockPrisma, fetchImpl, now: NOW }).catch((e) => e);
                expect(over.statusCode).toBe(422);
                expect(over.message).toMatch(/limited to \$3,000 per order/);
                expect(fetchImpl).not.toHaveBeenCalled();
                await expect(createTeamCheckout('u1', { cycle: 'annual', extraSeats: 26, env: CAPPED, db: mockPrisma, fetchImpl, now: NOW })).resolves.toBeTruthy();
            });

            it('never caps Pro, and does nothing when no limit is configured', async () => {
                await expect(createTeamCheckout('u1', { plan: 'pro', cycle: 'annual', env: { ...CAPPED, BILLING_MAX_ORDER_CENTS: '100' }, db: mockPrisma, fetchImpl, now: NOW })).resolves.toBeTruthy();
                await expect(createTeamCheckout('u1', { cycle: 'annual', extraSeats: 50, env: ENV, db: mockPrisma, fetchImpl, now: NOW })).resolves.toBeTruthy();
            });

            it('refuses a Pro to Team upgrade over the limit, before the Dodo write', async () => {
                userFindUnique.mockResolvedValue({ ...buyer, plan: 'PRO', planPeriodEnd: new Date('2027-01-01T00:00:00Z'), planSubscriptionId: 'sub_pro_1' });
                fetchImpl = jest.fn().mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ subscription_id: 'sub_pro_1', status: 'active', product_id: 'pdt_pro_year' }) });
                const err = await upgradeProToTeam('u1', { extraSeats: 40, env: CAPPED, db: mockPrisma, fetchImpl, now: NOW }).catch((e) => e);
                expect(err.statusCode).toBe(422);
                expect(fetchImpl.mock.calls.some(([u]) => String(u).endsWith('/change-plan'))).toBe(false);
            });

            it('refuses growing extra seats past the limit but lets a plan already over it shrink', async () => {
                userFindUnique.mockResolvedValue({ ...buyer, plan: 'TEAM', planPeriodEnd: new Date('2027-01-01T00:00:00Z'), planSubscriptionId: 'sub_team_1', teamExtraSeats: 20 });
                const sub = () => jest.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ subscription_id: 'sub_team_1', status: 'active', product_id: 'pdt_year' }) });
                const grow = await previewTeamExtraSeats('u1', { extraSeats: 45, env: CAPPED, db: mockPrisma, fetchImpl: sub(), now: NOW }).catch((e) => e);
                expect(grow.statusCode).toBe(422);
                // 45 extra seats annual = $4,788 (over). Shrinking 45 -> 40 is still over but smaller: allowed.
                userFindUnique.mockResolvedValue({ ...buyer, plan: 'TEAM', planPeriodEnd: new Date('2027-01-01T00:00:00Z'), planSubscriptionId: 'sub_team_1', teamExtraSeats: 45 });
                const shrinkFetch = jest.fn()
                    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ subscription_id: 'sub_team_1', status: 'active', product_id: 'pdt_year' }) })
                    .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ immediate_charge: { summary: { total_amount: 0, currency: 'USD' } } }) });
                const shrunk = await previewTeamExtraSeats('u1', { extraSeats: 40, env: CAPPED, db: mockPrisma, fetchImpl: shrinkFetch, now: NOW }).catch((e) => e);
                expect(shrunk.statusCode).not.toBe(422);
            });
        });

        it('updates Team extra seats via change-plan and refuses lowering below seats in use', async () => {
            userFindUnique.mockResolvedValue({
                ...buyer,
                plan: 'TEAM',
                planPeriodEnd: new Date('2027-01-01T00:00:00Z'),
                planSubscriptionId: 'sub_team_1',
                teamExtraSeats: 3
            });
            // 7 seats currently in use (owner + 6 members)
            teamMemberFindMany.mockResolvedValue([
                { userId: 'u2', role: 'EDITOR' },
                { userId: 'u3', role: 'EDITOR' },
                { userId: 'u4', role: 'ADMIN' },
                { userId: 'u5', role: 'EDITOR' },
                { userId: 'u6', role: 'EDITOR' },
                { userId: 'u7', role: 'EDITOR' }
            ]);

            // Lowering to 0 extraSeats (5 limit) -> 7 - 5 = 2 people must be removed first
            const tooLow = await changeTeamExtraSeats('u1', { extraSeats: 0, env: ENV, db: mockPrisma, fetchImpl, now: NOW }).catch((e) => e);
            expect(tooLow.statusCode).toBe(409);
            expect(tooLow.message).toMatch(/7 seats/);
            expect(tooLow.message).toMatch(/Remove 2 people/);
            expect(fetchImpl).not.toHaveBeenCalled();

            // Raising to 4 extraSeats (9 limit) calls GET subscription then change-plan
            fetchImpl = jest.fn()
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ subscription_id: 'sub_team_1', status: 'active', product_id: 'pdt_month' }) })
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });

            const raised = await changeTeamExtraSeats('u1', { extraSeats: 4, env: ENV, db: mockPrisma, fetchImpl, now: NOW });
            expect(raised).toEqual({ extraSeats: 4, seatLimit: 9, paymentLink: null });
            expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({
                product_id: 'pdt_month',
                quantity: 1,
                proration_billing_mode: 'prorated_immediately_keep_cycle',
                effective_at: 'immediately',
                on_payment_failure: 'prevent_change',
                addons: [{ addon_id: 'adn_seat_month', quantity: 4 }]
            });

            // Clearing extra seats back to 0 when <= 5 used sends addons: []
            teamMemberFindMany.mockResolvedValue([]);
            fetchImpl = jest.fn()
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ subscription_id: 'sub_team_1', status: 'active', product_id: 'pdt_year' }) })
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });
            const cleared = await changeTeamExtraSeats('u1', { extraSeats: 0, env: ENV, db: mockPrisma, fetchImpl, now: NOW });
            expect(cleared).toEqual({ extraSeats: 0, seatLimit: 5, paymentLink: null });
            expect(JSON.parse(fetchImpl.mock.calls[1][1].body).addons).toEqual([]);
        });

        it('previews a seat change through change-plan/preview and never calls change-plan', async () => {
            userFindUnique.mockResolvedValue({
                ...buyer,
                plan: 'TEAM',
                planPeriodEnd: new Date('2027-01-01T00:00:00Z'),
                planSubscriptionId: 'sub_team_1',
                teamExtraSeats: 0
            });
            teamMemberFindMany.mockResolvedValue([]);
            fetchImpl = jest.fn()
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ subscription_id: 'sub_team_1', status: 'active', product_id: 'pdt_month', next_billing_date: '2027-01-01T00:00:00Z' }) })
                .mockResolvedValueOnce({
                    ok: true,
                    status: 200,
                    json: async () => ({ immediate_charge: { summary: { total_amount: 1290, currency: 'USD', tax: 0, customer_credits: 0 } } })
                });

            const preview = await previewTeamExtraSeats('u1', { extraSeats: 2, env: ENV, db: mockPrisma, fetchImpl, now: NOW });
            expect(preview).toEqual({
                cycle: 'monthly',
                extraSeats: 2,
                seatLimit: 7,
                immediateCharge: { amount: 1290, currency: 'USD', tax: 0, customerCredits: 0 },
                nextBillingDate: '2027-01-01T00:00:00Z'
            });
            expect(fetchImpl).toHaveBeenCalledTimes(2);
            expect(fetchImpl.mock.calls[1][0]).toBe('https://live.dodopayments.com/subscriptions/sub_team_1/change-plan/preview');
            expect(fetchImpl.mock.calls.some(([url]) => String(url).endsWith('/change-plan'))).toBe(false);
            expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({
                product_id: 'pdt_month',
                quantity: 1,
                proration_billing_mode: 'prorated_immediately_keep_cycle',
                effective_at: 'immediately',
                on_payment_failure: 'prevent_change',
                addons: [{ addon_id: 'adn_seat_month', quantity: 2 }]
            });

            // Dodo gives no amount: say so (null), never invent one
            fetchImpl = jest.fn()
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ subscription_id: 'sub_team_1', status: 'active', product_id: 'pdt_month' }) })
                .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) });
            const unknown = await previewTeamExtraSeats('u1', { extraSeats: 1, env: ENV, db: mockPrisma, fetchImpl, now: NOW });
            expect(unknown.immediateCharge).toBeNull();

            // Same checks as the real change: below seats in use is refused before Dodo is called
            teamMemberFindMany.mockResolvedValue([1, 2, 3, 4, 5, 6].map((n) => ({ userId: `m${n}`, role: 'EDITOR' })));
            fetchImpl = jest.fn();
            await expect(previewTeamExtraSeats('u1', { extraSeats: 0, env: ENV, db: mockPrisma, fetchImpl, now: NOW }))
                .rejects.toMatchObject({ statusCode: 409 });
            await expect(previewTeamExtraSeats('u1', { env: ENV, db: mockPrisma, fetchImpl, now: NOW }))
                .rejects.toMatchObject({ statusCode: 400 });
            expect(fetchImpl).not.toHaveBeenCalled();
        });

        it('refuses upgrades, seat changes and their previews on an ops-granted plan, before calling Dodo', async () => {
            fetchImpl = jest.fn();
            userFindUnique.mockResolvedValue({ ...buyer, plan: 'PRO', planPeriodEnd: null, planSubscriptionId: 'sub_left_over' });
            for (const call of [upgradeProToTeam, previewProToTeamUpgrade]) {
                const err = await call('u1', { extraSeats: 0, env: ENV, db: mockPrisma, fetchImpl, now: NOW }).catch((e) => e);
                expect(err).toMatchObject({ statusCode: 409, code: 'BILL_004' });
                expect(err.message).toMatch(/set up by our team/);
            }
            userFindUnique.mockResolvedValue({ ...buyer, plan: 'TEAM', planPeriodEnd: null, planSubscriptionId: 'sub_left_over', teamExtraSeats: 0 });
            teamMemberFindMany.mockResolvedValue([]);
            for (const call of [changeTeamExtraSeats, previewTeamExtraSeats]) {
                const err = await call('u1', { extraSeats: 2, env: ENV, db: mockPrisma, fetchImpl, now: NOW }).catch((e) => e);
                expect(err).toMatchObject({ statusCode: 409, code: 'BILL_004' });
                expect(err.message).toMatch(/set up by our team/);
            }
            expect(fetchImpl).not.toHaveBeenCalled();
        });
    });
});
