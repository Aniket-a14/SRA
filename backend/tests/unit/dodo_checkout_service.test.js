import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const userFindUnique = jest.fn();
const mockPrisma = { user: { findUnique: userFindUnique } };
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));

const {
    createTeamCheckout,
    createBillingPortal,
    resolveDodoApiBase,
    isTeamCheckoutConfigured,
    teamProductFor
} = await import('../../src/services/billing/dodoCheckoutService.js');

const NOW = new Date('2026-12-10T12:00:00.000Z');
const ENV = {
    DODO_PAYMENTS_API_KEY: 'dodo_live_fake',
    DODO_PRODUCT_TEAM_ID: 'pdt_month',
    DODO_PRODUCT_TEAM_ANNUAL_ID: 'pdt_year',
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
            return_url: 'https://app.example.com/settings/upgrade/done',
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
});
