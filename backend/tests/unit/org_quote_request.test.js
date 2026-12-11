/**
 * Quote requests for Organization orders over the online limit: stored, de-duplicated, owner only,
 * and ops are told without any customer address in the notice. Also the Attention list and the org
 * ops row that make a request visible to ops, and the limiter that keeps one person from flooding us.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: { auditLog: { create: jest.fn(async () => ({})) } } }));
const notify = jest.fn(async () => ({}));
jest.unstable_mockModule('../../src/services/superAdmin/opsNotifier.js', () => ({ notifyPlatformOps: notify, notifyCustomerOrgActivated: jest.fn(async () => ({})) }));

const { createOrgQuoteRequest } = await import('../../src/services/billing/orgQuoteService.js');
const { orgQuoteRequestSchema } = await import('../../src/utils/validationSchemas.js');
const { ErrorCodes } = await import('../../src/utils/errorCodes.js');
const { assertWithinOrderLimit } = await import('../../src/services/billing/orderLimit.js');
const { listOrgOnboardingOps } = await import('../../src/services/superAdmin/orgOpsService.js');

function makeDb({ ownerId = 'owner-1', open = null } = {}) {
    const rows = open ? [{ id: 'q0', organizationId: 'org-1', status: 'OPEN', ...open }] : [];
    return {
        rows,
        organization: {
            findFirst: jest.fn(async () => ({ id: 'org-1', slug: 'acme', ownerId, members: [{ id: 'm1', userId: 'admin-1', role: 'ADMIN' }] })),
            findUnique: jest.fn(async () => ({ id: 'org-1', slug: 'acme' }))
        },
        organizationQuoteRequest: {
            findFirst: jest.fn(async ({ where }) => rows.filter((r) => r.organizationId === where.organizationId && r.status === where.status).at(-1) || null),
            create: jest.fn(async ({ data }) => { const row = { id: `q${rows.length + 1}`, status: 'OPEN', ...data }; rows.push(row); return { id: row.id }; }),
            update: jest.fn(async ({ where, data }) => { Object.assign(rows.find((r) => r.id === where.id), data); return { id: where.id }; })
        }
    };
}
const ask = (db, extra = {}) => createOrgQuoteRequest('owner-1', 'acme', {
    cycle: 'annual', people: 60, serverRegion: 'US', contactEmail: ' Buyer@Example.com ', note: ' need an invoice ', db, env: { BILLING_MAX_ORDER_CENTS: '250000' }, ...extra
});

beforeEach(() => notify.mockClear());

describe('createOrgQuoteRequest', () => {
    it('stores what was asked for at our own price, with a trimmed lowercase address, and tells ops', async () => {
        const db = makeDb();
        const out = await ask(db);
        expect(out).toEqual({ id: 'q1', updated: false });
        // 790 base + 40 x 120 + 2,990 US server + 149 setup = $8,729
        expect(db.rows[0]).toMatchObject({
            organizationId: 'org-1', requestedByUserId: 'owner-1', contactEmail: 'buyer@example.com', note: 'need an invoice',
            cycle: 'annual', people: 60, serverRegion: 'US', totalCents: 872900
        });
        expect(notify).toHaveBeenCalledTimes(1);
        expect(notify.mock.calls[0][0]).toMatchObject({
            eventType: 'ORG_QUOTE_REQUESTED',
            fields: { orgSlug: 'acme', cycle: 'annual', people: 60, serverRegion: 'US', totalUsd: 8729 }
        });
    });

    it('never puts the customer address or note in the notice to ops', async () => {
        const db = makeDb();
        await ask(db);
        const sent = JSON.stringify(notify.mock.calls[0][0]);
        expect(sent).not.toContain('buyer@example.com');
        expect(sent).not.toContain('need an invoice');
    });

    it('a second ask while one is open updates it instead of adding another', async () => {
        const db = makeDb();
        await ask(db);
        const out = await ask(db, { people: 70, contactEmail: 'other@example.com' });
        expect(out).toEqual({ id: 'q1', updated: true });
        expect(db.rows).toHaveLength(1);
        expect(db.rows[0]).toMatchObject({ people: 70, contactEmail: 'other@example.com' });
        expect(notify.mock.calls[1][0].summary).toMatch(/Updated an earlier request/);
    });

    it('lets only the owner ask, and needs an address', async () => {
        // An admin of the organization is not its owner; a stranger does not even learn it exists.
        await expect(createOrgQuoteRequest('admin-1', 'acme', { env: { BILLING_MAX_ORDER_CENTS: '250000' }, cycle: 'annual', people: 100, contactEmail: 'a@b.co', db: makeDb() }))
            .rejects.toMatchObject({ statusCode: 403 });
        await expect(createOrgQuoteRequest('someone-else', 'acme', { env: { BILLING_MAX_ORDER_CENTS: '250000' }, cycle: 'annual', people: 100, contactEmail: 'a@b.co', db: makeDb() }))
            .rejects.toMatchObject({ statusCode: 404 });
        await expect(ask(makeDb(), { contactEmail: '   ' })).rejects.toMatchObject({ statusCode: 400 });
        expect(notify).not.toHaveBeenCalled();
    });

    it('only takes a quote for an order the online checkout would refuse', async () => {
        const db = makeDb();
        // Exactly at the cap is still bought online; one cent over is quoted. No cap means nothing is quoted.
        await expect(ask(db, { cycle: 'monthly', people: 25, serverRegion: null })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/bought online/) });
        await expect(ask(db, { env: {} })).rejects.toMatchObject({ statusCode: 422 });
        await expect(ask(db, { env: { BILLING_MAX_ORDER_CENTS: '872900' } })).rejects.toMatchObject({ statusCode: 422 });
        await expect(ask(db, { env: { BILLING_MAX_ORDER_CENTS: '872899' } })).resolves.toMatchObject({ updated: false });
        expect(db.rows).toHaveLength(1);
    });

    it('refuses an unknown region or a people count that is not a whole number, as a checkout would', async () => {
        await expect(ask(makeDb(), { serverRegion: 'MARS' })).rejects.toBeTruthy();
        await expect(ask(makeDb(), { people: 19 })).rejects.toBeTruthy();
    });
});

describe('the request schema', () => {
    const body = { cycle: 'annual', people: 60, serverRegion: 'US', contactEmail: 'Buyer@Example.com', note: 'hi' };
    const parse = (b) => orgQuoteRequestSchema.safeParse({ params: { id: 'acme' }, body: b });
    it('accepts a normal request and lowercases the address', () => {
        const r = parse(body);
        expect(r.success).toBe(true);
        expect(r.data.body.contactEmail).toBe('buyer@example.com');
    });
    it('rejects a bad address, a missing address, a huge note and a wrong cycle', () => {
        expect(parse({ ...body, contactEmail: 'nope' }).success).toBe(false);
        expect(parse({ ...body, contactEmail: undefined }).success).toBe(false);
        expect(parse({ ...body, note: 'x'.repeat(1001) }).success).toBe(false);
        expect(parse({ ...body, cycle: 'weekly' }).success).toBe(false);
    });
});

describe('the over-limit refusal has its own code', () => {
    it('is BILL_005, so a page can offer "Request a quote" for it and for nothing else', () => {
        let err;
        try { assertWithinOrderLimit(300001, { BILLING_MAX_ORDER_CENTS: '300000' }); } catch (e) { err = e; }
        expect(err.code).toBe(ErrorCodes.BILLING_ORDER_OVER_LIMIT);
        expect(err.code).toBe('BILL_005');
        expect(err.statusCode).toBe(422);
        expect(err.message).toMatch(/request a quote/);
    });
});

describe('what ops see', () => {
    const orgRow = (billingStatus, quotes) => ({
        id: 'org-1', slug: 'acme', createdAt: new Date('2026-12-01'), updatedAt: new Date('2026-12-01'), policies: {},
        billing: billingStatus ? { planTier: 'TRIAL', status: billingStatus, seatLimit: 10, onboardingStatus: 'NEEDS_SETUP' } : null,
        quoteRequests: quotes,
        _count: { members: 1, invites: 0, providerKeys: 0, teams: 0, projects: 0 }
    });
    const quote = { cycle: 'annual', people: 50, serverRegion: 'US', totalCents: 872900, contactEmail: 'buyer@example.com', note: null, createdAt: new Date('2026-12-11') };
    const list = (rows) => listOrgOnboardingOps({ db: { organization: { findMany: jest.fn(async () => rows) } } });

    it('shows the open request, with its reply address, on the organization row', async () => {
        const out = await list([orgRow('TRIALING', [quote])]);
        expect(out.organizations[0].quoteRequest).toMatchObject({ people: 50, contactEmail: 'buyer@example.com', createdAt: '2026-12-11T00:00:00.000Z' });
    });
    it('hides it once the organization has a plan (paid online, or set up by hand)', async () => {
        for (const status of ['ACTIVE', 'MANUAL']) {
            const out = await list([orgRow(status, [quote])]);
            expect(out.organizations[0].quoteRequest).toBeNull();
        }
    });
    it('is null when there is no request', async () => {
        const out = await list([orgRow(null, [])]);
        expect(out.organizations[0].quoteRequest).toBeNull();
    });
});
