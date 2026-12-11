/** Ops can send a one-off $149 setup fee link for a server added after the plan was bought. */
import { jest, describe, it, expect } from '@jest/globals';

const audit = jest.fn(async () => ({}));
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/middleware/auditLogger.js', () => ({ logAuditEvent: audit }));

const { createOrgSetupFeeLink } = await import('../../src/services/billing/orgSetupFeeService.js');

const env = { DODO_PAYMENTS_API_KEY: 'dodo_test_fake', DODO_PRODUCT_ORG_SETUP_ID: 'pdt_setup', FRONTEND_URL: 'https://app.example.com' };
const org = (status) => ({ id: 'org-1', slug: 'acme', name: 'Acme', billing: status ? { status, dedicatedServerRegion: 'US' } : null });
const makeDb = (row) => ({ organization: { findUnique: jest.fn(async ({ where }) => (where.id === 'org-1' ? row : null)) } });
const makeFetch = (res = { checkout_url: 'https://checkout.dodo/cks_9', session_id: 'cks_9' }, ok = true) => {
    const calls = [];
    const fetchImpl = jest.fn(async (url, init) => { calls.push({ url: String(url), body: JSON.parse(init.body) }); return { ok, status: ok ? 200 : 500, json: async () => res }; });
    return { fetchImpl, calls };
};
const run = (over = {}) => createOrgSetupFeeLink({ orgId: 'org-1', email: 'Buyer@Acme.test', actorUserId: 'admin-1', db: makeDb(org('ACTIVE')), env, ...makeFetch(), ...over });

describe('createOrgSetupFeeLink', () => {
    it('creates a checkout holding only the setup product, for the typed address, with no plan metadata', async () => {
        const f = makeFetch();
        const out = await run({ fetchImpl: f.fetchImpl });
        expect(out).toEqual({ orgSlug: 'acme', checkoutUrl: 'https://checkout.dodo/cks_9', expiresInHours: 24 });
        expect(f.calls).toHaveLength(1);
        expect(f.calls[0].url).toMatch(/\/checkouts$/);
        expect(f.calls[0].body.product_cart).toEqual([{ product_id: 'pdt_setup', quantity: 1 }]);
        expect(f.calls[0].body.customer).toEqual({ email: 'buyer@acme.test' });
        expect(f.calls[0].body.metadata).toEqual({ kind: 'org_setup_fee', setupFeeOrganizationId: 'org-1' });
        expect(f.calls[0].body.metadata).not.toHaveProperty('organizationId');
        expect(f.calls[0].body.metadata).not.toHaveProperty('checkoutToken');
        expect(f.calls[0].body).not.toHaveProperty('subscription_id');
    });

    it('allows an active, past due or hand-managed organization', async () => {
        for (const status of ['ACTIVE', 'PAST_DUE', 'MANUAL']) {
            await expect(run({ db: makeDb(org(status)) })).resolves.toMatchObject({ orgSlug: 'acme' });
        }
    });

    it('refuses an organization with no plan: the fee is charged with its plan', async () => {
        for (const row of [org(null), org('TRIALING'), org('CANCELED')]) {
            await expect(run({ db: makeDb(row) })).rejects.toMatchObject({ statusCode: 409 });
        }
    });

    it('refuses an organization with no dedicated server: there is nothing to charge for', async () => {
        const f = makeFetch();
        const noServer = { ...org('ACTIVE'), billing: { status: 'ACTIVE', dedicatedServerRegion: null } };
        await expect(run({ db: makeDb(noServer), fetchImpl: f.fetchImpl })).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/no dedicated server/) });
        expect(f.fetchImpl).not.toHaveBeenCalled();
    });

    it('refuses an unknown organization, a bad address, and a missing product, without calling Dodo', async () => {
        const f = makeFetch();
        await expect(run({ orgId: 'nope', fetchImpl: f.fetchImpl })).rejects.toMatchObject({ statusCode: 404 });
        for (const email of ['', 'not-an-email', 'a@b', `${'x'.repeat(250)}@a.co`]) {
            await expect(run({ email, fetchImpl: f.fetchImpl })).rejects.toMatchObject({ statusCode: 400 });
        }
        await expect(run({ env: { ...env, DODO_PRODUCT_ORG_SETUP_ID: '' }, fetchImpl: f.fetchImpl })).rejects.toMatchObject({ statusCode: 503 });
        expect(f.fetchImpl).not.toHaveBeenCalled();
    });

    it('answers a hostile address quickly and keeps accepting normal ones', async () => {
        const f = makeFetch();
        const hostile = ['x@', '!@!.'.repeat(1), `!@!${'.!'.repeat(120)}.`, `a@${'b.'.repeat(120)}`];
        const started = Date.now();
        for (const email of [...hostile, `${'!.'.repeat(60)}@!${'.!'.repeat(60)}@`]) {
            await expect(run({ email, fetchImpl: f.fetchImpl })).rejects.toMatchObject({ statusCode: 400 });
        }
        expect(Date.now() - started).toBeLessThan(500);
        for (const email of ['Buyer@Acme.test', 'first.last+tag@mail.sub.example.co.uk']) {
            await expect(run({ email, ...makeFetch() })).resolves.toBeDefined();
        }
    });

    it('fails plainly when Dodo refuses or returns no link, and audits nothing', async () => {
        audit.mockClear();
        await expect(run({ ...makeFetch({}, false) })).rejects.toMatchObject({ statusCode: 502 });
        await expect(run({ ...makeFetch({ session_id: 'x' }) })).rejects.toMatchObject({ statusCode: 502 });
        expect(audit).not.toHaveBeenCalled();
    });

    it('audits who made the link for which organization, without the address or the link', async () => {
        audit.mockClear();
        await run();
        expect(audit).toHaveBeenCalledTimes(1);
        const entry = audit.mock.calls[0][0];
        expect(entry).toMatchObject({ userId: 'admin-1', organizationId: 'org-1', action: 'PLATFORM_OPS_ORG_SETUP_FEE_LINK_CREATED' });
        expect(JSON.stringify(entry)).not.toMatch(/acme\.test|checkout\.dodo/);
    });
});
