/**
 * Organization self-serve checkout: pricing, server-created checkout with a one-time token,
 * webhook activation that cannot be forged, plan changes (preview then confirm), and refunds.
 * The fake database is stateful so token claims, revocations and late renewals play out in order.
 */
import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

// Audit writes outside the passed transaction go through the default client.
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: { auditLog: { create: jest.fn(async () => ({})) } } }));

const { buildOrgInvoice } = await import('../../src/services/billing/orgPricing.js');
const {
    createOrgCheckout,
    createOrgBillingPortal,
    previewOrgCheckout,
    previewOrgPlanChange,
    changeOrgPlan,
    hashCheckoutToken,
    resolveOrgSeatsFromAddons
} = await import('../../src/services/billing/orgCheckoutService.js');
const { processDodoWebhookEvent } = await import('../../src/services/billing/dodoWebhookService.js');

const NOW = new Date('2026-12-10T12:00:00.000Z');
const FUTURE = '2027-01-10T12:00:00.000Z';
const LATER = '2027-02-10T12:00:00.000Z';

const ENV_KEYS = {
    DODO_PAYMENTS_API_KEY: 'dodo_test_fake',
    FRONTEND_URL: 'https://app.example.com',
    DODO_PRODUCT_ORG_BASE_ID: 'pdt_org',
    DODO_PRODUCT_ORG_BASE_ANNUAL_ID: 'pdt_org_y',
    DODO_ADDON_ORG_SEAT_ID: 'adn_seat',
    DODO_ADDON_ORG_SEAT_ANNUAL_ID: 'adn_seat_y',
    DODO_ADDON_ORG_SERVER_US_ID: 'adn_us',
    DODO_ADDON_ORG_SERVER_US_ANNUAL_ID: 'adn_us_y',
    DODO_ADDON_ORG_SERVER_IN_ID: 'adn_in',
    DODO_ADDON_ORG_SERVER_IN_ANNUAL_ID: 'adn_in_y',
    DODO_ADDON_ORG_SERVER_EU_ID: 'adn_eu',
    DODO_ADDON_ORG_SERVER_EU_ANNUAL_ID: 'adn_eu_y',
    DODO_ADDON_ORG_SERVER_APAC_ID: 'adn_apac',
    DODO_ADDON_ORG_SERVER_APAC_ANNUAL_ID: 'adn_apac_y',
    DODO_PRODUCT_ORG_SETUP_ID: 'pdt_setup',
    DODO_PRODUCT_PRO_ID: 'pdt_pro',
    DODO_PRODUCT_TEAM_ID: 'pdt_team',
    ADMIN_ALERT_WEBHOOK_URL: 'https://ops.example.com/hook',
    OPS_NOTIFIER_FORCE_TEST: 'true'
};
// What Dodo's dashboard would charge for each product and add-on id in ENV_KEYS (USD cents).
const DODO_PRICES = {
    pdt_org: 7900, pdt_org_y: 79000, adn_seat: 1200, adn_seat_y: 12000,
    adn_us: 29900, adn_us_y: 299000, adn_in: 30900, adn_in_y: 309000,
    adn_eu: 32900, adn_eu_y: 329000, adn_apac: 33900, adn_apac_y: 339000, pdt_setup: 14900
};
const priceCart = (cart = []) => cart.reduce((sum, item) => {
    const own = (DODO_PRICES[item.product_id] || 0) * (item.quantity || 1);
    const addons = (item.addons || []).reduce((a, ad) => a + (DODO_PRICES[ad.addon_id] || 0) * (ad.quantity || 1), 0);
    return sum + own + addons;
}, 0);

const OTHER_ORG_KEYS = ['DODO_PRODUCT_ORG_IDS', 'DODO_PRODUCT_ENTERPRISE_ID'];

/** In-memory stand-in for the Prisma calls these services make. */
function makeDb({ ownerId = 'owner-1', members = 1, billing = null, roster = [] } = {}) {
    const state = {
        org: { id: 'org-1', slug: 'acme', ownerId },
        billing: billing ? { id: 'bill-1', organizationId: 'org-1', planRevokedThrough: null, ...billing } : null,
        tokens: [],
        members,
        invites: 0,
        now: new Date('2026-12-10T12:00:00.000Z'),
        locks: [],
        calls: [],
        txChain: Promise.resolve()
    };
    const pick = (row, select) => {
        if (!row) return null;
        if (!select) return { ...row };
        return Object.fromEntries(Object.keys(select).filter((k) => k !== 'organization').map((k) => [k, row[k]]));
    };
    const db = {
        state,
        organization: {
            findFirst: jest.fn(async ({ where }) => {
                const match = where.OR.some((c) => c.id === state.org.id || c.slug === state.org.slug);
                return match ? { ...state.org, members: roster } : null;
            }),
            findUnique: jest.fn(async ({ where }) => (where.id === state.org.id ? { id: state.org.id, slug: state.org.slug } : null))
        },
        organizationMember: { count: jest.fn(async () => state.members) },
        organizationInvite: { count: jest.fn(async () => state.invites) },
        user: {
            findUnique: jest.fn(async ({ where }) => (where.id ? { id: where.id, email: 'owner@example.com', name: 'Owner', deletedAt: null } : null))
        },
        organizationBilling: {
            findUnique: jest.fn(async ({ where, select, include }) => {
                state.calls.push('billing.findUnique');
                const b = state.billing;
                if (!b) return null;
                if (where.organizationId && where.organizationId !== b.organizationId) return null;
                if (where.dodoSubscriptionId && where.dodoSubscriptionId !== b.dodoSubscriptionId) return null;
                const row = pick(b, select);
                if (select?.organization || include?.organization) row.organization = { id: state.org.id, slug: state.org.slug };
                return row;
            }),
            upsert: jest.fn(async ({ create, update }) => {
                state.billing = state.billing ? { ...state.billing, ...update } : { id: 'bill-1', ...create };
                return { ...state.billing };
            }),
            update: jest.fn(async ({ data }) => {
                state.billing = { ...state.billing, ...data };
                return { ...state.billing };
            })
        },
        organizationCheckoutToken: {
            create: jest.fn(async ({ data }) => {
                const row = { id: `tok_${state.tokens.length + 1}`, usedAt: null, createdAt: state.now, ...data };
                state.tokens.push(row);
                return { id: row.id };
            }),
            update: jest.fn(async ({ where, data }) => Object.assign(state.tokens.find((t) => t.id === where.id), data)),
            deleteMany: jest.fn(async ({ where }) => {
                const before = state.tokens.length;
                state.tokens = state.tokens.filter((t) => {
                    if (t.usedAt !== null) return true;
                    if (where.id) return t.id !== where.id;
                    return !(t.organizationId === where.organizationId && where.expiresAt?.lt && new Date(t.expiresAt) < where.expiresAt.lt);
                });
                return { count: before - state.tokens.length };
            }),
            count: jest.fn(async ({ where }) => state.tokens.filter((t) => t.organizationId === where.organizationId
                && new Date(t.createdAt || state.now) > where.createdAt.gt).length),
            findFirst: jest.fn(async ({ where }) => {
                const rows = state.tokens
                    .filter((t) => {
                        const created = new Date(t.createdAt || state.now);
                        if (t.organizationId !== where.organizationId || t.usedAt !== null || !(created > where.createdAt.gt)) return false;
                        if (!where.OR) return where.checkoutUrl?.not === null ? t.checkoutUrl != null : true;
                        return where.OR.some((c) => (c.checkoutUrl?.not === null ? t.checkoutUrl != null : created > c.createdAt.gt));
                    })
                    .sort((a, b) => new Date(b.createdAt || state.now) - new Date(a.createdAt || state.now));
                const t = rows[0];
                return t ? { checkoutUrl: t.checkoutUrl, configKey: t.configKey, dodoSessionId: t.dodoSessionId, createdByUserId: t.createdByUserId, createdAt: new Date(t.createdAt || state.now) } : null;
            }),
            findUnique: jest.fn(async ({ where }) => {
                const t = state.tokens.find((row) => row.tokenHash === where.tokenHash);
                return t ? { id: t.id, organizationId: t.organizationId, usedAt: t.usedAt, expiresAt: t.expiresAt } : null;
            }),
            updateMany: jest.fn(async ({ where, data }) => {
                const t = state.tokens.find((row) => row.id === where.id && row.organizationId === where.organizationId
                    && row.usedAt === null && new Date(row.expiresAt) > where.expiresAt.gt);
                if (!t) return { count: 0 };
                Object.assign(t, data);
                return { count: 1 };
            })
        },
        billingWebhookEvent: { findUnique: jest.fn(async () => null), create: jest.fn(async () => ({})) },
        auditLog: { create: jest.fn(async () => ({})), findFirst: jest.fn(async () => null) },
        $queryRaw: jest.fn(async (strings, ...values) => {
            state.locks.push(values.join(','));
            state.calls.push('lock');
            return [];
        }),
        $transaction: jest.fn(async (cb) => {
            // One transaction at a time per organization, as the advisory lock guarantees.
            const turn = state.txChain;
            let release;
            state.txChain = new Promise((resolve) => { release = resolve; });
            await turn;
            try {
                state.calls.push('tx');
                return await cb(db);
            } finally {
                release();
            }
        })
    };
    return db;
}

/** Dodo and ops endpoints in one fetch mock. Records Dodo request bodies and ops summaries. */
function makeFetch({ subscription = null, payment = null, checkoutUrl = 'https://checkout.dodo/cks_1', fail = null, previewSubtotal = null } = {}) {
    const log = { dodo: [], ops: [] };
    const fetchImpl = jest.fn(async (url, init = {}) => {
        const target = String(url);
        const body = init.body ? JSON.parse(init.body) : null;
        if (target.startsWith('https://ops.example.com')) {
            log.ops.push(JSON.stringify(body));
            return { ok: true, status: 200 };
        }
        log.dodo.push({ url: target, method: init.method || 'GET', body });
        if (fail && target.includes(fail)) return { ok: false, status: 500, json: async () => ({}), text: async () => '' };
        if (target.endsWith('/checkouts')) return { ok: true, status: 200, json: async () => ({ checkout_url: checkoutUrl, session_id: 'cks_1' }) };
        if (target.endsWith('/checkouts/preview')) {
            const subtotal = previewSubtotal ?? priceCart(body?.product_cart);
            return { ok: true, status: 200, json: async () => ({ currency: 'USD', current_breakup: { subtotal, discount: 0, tax: Math.round(subtotal * 0.09), total_amount: subtotal + Math.round(subtotal * 0.09) } }) };
        }
        if (target.includes('/change-plan/preview')) {
            return { ok: true, status: 200, json: async () => ({ immediate_charge: { summary: { total_amount: 1234, currency: 'USD' } } }) };
        }
        if (target.includes('/change-plan')) return { ok: true, status: 200, json: async () => ({}) };
        if (target.includes('/payments/')) return { ok: true, status: 200, json: async () => payment };
        if (target.includes('/subscriptions/')) return { ok: true, status: 200, json: async () => subscription };
        return { ok: true, status: 200, json: async () => ({}) };
    });
    return { fetchImpl, log };
}

const liveSub = (extra = {}) => ({
    subscription_id: 'sub_org_1',
    status: 'active',
    product_id: 'pdt_org',
    next_billing_date: FUTURE,
    customer: { customer_id: 'cus_1' },
    addons: [{ addon_id: 'adn_seat', quantity: 7 }],
    ...extra
});

/** Runs createOrgCheckout and returns the raw token Dodo would echo back in metadata. */
async function buyAndGetToken(db, opts = {}) {
    const { fetchImpl, log } = makeFetch();
    await createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl, now: NOW, ...opts });
    return log.dodo.find((c) => c.url.endsWith('/checkouts')).body.metadata.checkoutToken;
}

function webhook(db, eventType, data, fetchImpl, eventId = `evt_${Math.random()}`) {
    return processDodoWebhookEvent({ eventId, eventType, payload: { data }, db, fetchImpl, now: NOW, env: process.env });
}

let savedEnv;
beforeEach(() => {
    savedEnv = { ...process.env };
    Object.assign(process.env, ENV_KEYS);
    for (const k of OTHER_ORG_KEYS) delete process.env[k];
});
afterEach(() => {
    process.env = savedEnv;
});

describe('buildOrgInvoice', () => {
    it('prices monthly as $79 base plus $12 a person, with no setup line without a server', () => {
        const inv = buildOrgInvoice({ cycle: 'monthly', people: 27 });
        expect(inv.items.map((i) => [i.id, i.amountCents])).toEqual([['base', 7900], ['seats', 8400]]);
        expect(inv).toMatchObject({ recurringSubtotalCents: 16300, oneTimeSubtotalCents: 0, subtotalCents: 16300, annualSavingsCents: 0 });
    });

    it('prices annual at 10 months and reports 2 free months as the saving', () => {
        const inv = buildOrgInvoice({ cycle: 'annual', people: 27, serverRegion: 'EU' });
        expect(inv.items.map((i) => [i.id, i.amountCents])).toEqual([['base', 79000], ['seats', 84000], ['server', 329000], ['setup', 14900]]);
        expect(inv.annualSavingsCents).toBe(2 * (7900 + 8400 + 32900));
        expect(inv.oneTimeSubtotalCents).toBe(14900);
    });

    it('charges each server region its own price and the $149 setup once', () => {
        for (const [region, cents] of [['US', 29900], ['INDIA', 30900], ['EU', 32900], ['APAC', 33900]]) {
            const inv = buildOrgInvoice({ cycle: 'monthly', people: 21, serverRegion: region });
            expect(inv.items.find((i) => i.id === 'server').amountCents).toBe(cents);
            expect(inv.items.filter((i) => i.id === 'setup')).toHaveLength(1);
        }
    });

    it('has no data region: the invoice does not carry one, and one sent by an older page changes nothing', () => {
        const plain = buildOrgInvoice({ cycle: 'monthly', people: 23 });
        const stale = buildOrgInvoice({ cycle: 'monthly', people: 23, dataRegion: 'EU' });
        expect(plain).not.toHaveProperty('dataRegion');
        expect(stale).toEqual(plain);
        expect(plain.comingSoon.length).toBeGreaterThanOrEqual(3);
    });

    it('refuses an unknown region, cycle or people count instead of quietly dropping it', () => {
        expect(() => buildOrgInvoice({ cycle: 'monthly', people: 23, serverRegion: 'MARS' })).toThrow(/US, India, EU, or Asia-Pacific/);
        expect(() => buildOrgInvoice({ cycle: 'weekly', people: 23 })).toThrow();
        expect(() => buildOrgInvoice({ cycle: 'monthly', people: 19 })).toThrow(/from 20 to 10000/);
        expect(() => buildOrgInvoice({ cycle: 'monthly', people: 0 })).toThrow();
    });
});

describe('createOrgCheckout', () => {
    it('stores only a hash of the token, before calling Dodo, and sends the raw token in metadata', async () => {
        const db = makeDb();
        const { fetchImpl, log } = makeFetch();
        const out = await createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl, now: NOW });
        const sent = log.dodo.find((c) => c.url.endsWith('/checkouts')).body;
        const raw = sent.metadata.checkoutToken;
        expect(raw).toMatch(/^[A-Za-z0-9_-]{20,}$/);
        expect(sent.metadata.organizationId).toBe('org-1');
        expect(db.state.tokens).toHaveLength(1);
        expect(db.state.tokens[0].tokenHash).toBe(hashCheckoutToken(raw));
        expect(JSON.stringify(db.state.tokens)).not.toContain(raw);
        const sessionCall = fetchImpl.mock.calls.findIndex(([url]) => String(url).endsWith('/checkouts'));
        expect(db.organizationCheckoutToken.create.mock.invocationCallOrder[0]).toBeLessThan(fetchImpl.mock.invocationCallOrder[sessionCall]);
        expect(sent.return_url).toBe('https://app.example.com/org/acme/settings/billing/done');
        expect(db.state.tokens[0].dodoSessionId).toBe('cks_1');
        expect(out.checkoutUrl).toBe('https://checkout.dodo/cks_1');
    });

    it('builds the cart from the server-side price list: seats add-on, and setup only with a server', async () => {
        const db = makeDb();
        const plain = makeFetch();
        await createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl: plain.fetchImpl, now: NOW });
        expect(plain.log.dodo[0].body.product_cart).toEqual([
            { product_id: 'pdt_org', quantity: 1, addons: [{ addon_id: 'adn_seat', quantity: 7 }] }
        ]);

        const withServer = makeFetch();
        // A later checkout: one link stays open for 30 minutes, so the first has gone stale by then.
        await createOrgCheckout('owner-1', 'acme', { cycle: 'annual', people: 24, serverRegion: 'INDIA', env: process.env, db, fetchImpl: withServer.fetchImpl, now: new Date(NOW.getTime() + 31 * 60 * 1000) });
        expect(withServer.log.dodo[0].body.product_cart).toEqual([
            { product_id: 'pdt_org_y', quantity: 1, addons: [{ addon_id: 'adn_seat_y', quantity: 4 }, { addon_id: 'adn_in_y', quantity: 1 }] },
            { product_id: 'pdt_setup', quantity: 1 }
        ]);
    });

    it('lets only the owner buy', async () => {
        const db = makeDb({ ownerId: 'someone-else' });
        const { fetchImpl } = makeFetch();
        await expect(createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl, now: NOW }))
            .rejects.toMatchObject({ statusCode: expect.any(Number) });
        expect(fetchImpl).not.toHaveBeenCalled();
        expect(db.state.tokens).toHaveLength(0);
    });

    it('removes the unused token when Dodo fails, so nothing is left to replay', async () => {
        const db = makeDb();
        const { fetchImpl } = makeFetch({ fail: '/checkouts' });
        await expect(createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl, now: NOW })).rejects.toBeTruthy();
        expect(db.state.tokens).toHaveLength(0);
    });

    it.each([
        ['MANUAL', null, /set up by our team/],
        ['ACTIVE', 'sub_x', /already has an active plan/],
        ['PAST_DUE', 'sub_x', /update your payment method/]
    ])('refuses a %s organization in preview and in checkout alike', async (status, dodoSubscriptionId, message) => {
        for (const fn of [createOrgCheckout, previewOrgCheckout]) {
            const db = makeDb({ billing: { status, dodoSubscriptionId } });
            const { fetchImpl } = makeFetch();
            await expect(fn('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl, now: NOW }))
                .rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(message) });
            expect(fetchImpl).not.toHaveBeenCalled();
        }
    });

    it('refuses fewer seats than members and says how many to remove, in preview and checkout', async () => {
        for (const fn of [createOrgCheckout, previewOrgCheckout]) {
            const db = makeDb({ members: 29 });
            const { fetchImpl } = makeFetch();
            await expect(fn('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl, now: NOW }))
                .rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('Remove 2 people') });
            expect(fetchImpl).not.toHaveBeenCalled();
        }
    });

    it('lets a trialing or ended-trial organization buy', async () => {
        for (const status of ['TRIALING', 'CANCELED']) {
            const db = makeDb({ billing: { status, dodoSubscriptionId: null } });
            const { fetchImpl } = makeFetch();
            await expect(createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 21, env: process.env, db, fetchImpl, now: NOW }))
                .resolves.toMatchObject({ checkoutUrl: expect.any(String) });
        }
    });

    it('says checkout is not available when Dodo or a needed product is not configured', async () => {
        const db = makeDb();
        const { fetchImpl } = makeFetch();
        delete process.env.DODO_PRODUCT_ORG_SETUP_ID;
        await expect(createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 22, serverRegion: 'US', env: process.env, db, fetchImpl, now: NOW }))
            .rejects.toMatchObject({ statusCode: 503 });
        delete process.env.DODO_PAYMENTS_API_KEY;
        await expect(createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 22, env: process.env, db, fetchImpl, now: NOW }))
            .rejects.toMatchObject({ statusCode: 503 });
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('previews tax and total from Dodo for the same cart', async () => {
        const db = makeDb();
        const { fetchImpl, log } = makeFetch();
        const out = await previewOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 22, billingCountry: 'de', env: process.env, db, fetchImpl });
        expect(log.dodo[0].body).toMatchObject({ billing_address: { country: 'DE' }, product_cart: [{ product_id: 'pdt_org' }] });
        expect(out.taxPreview).toMatchObject({ taxCents: 927, totalCents: 11227 });
        expect(out.invoice.people).toBe(22);
    });
});

describe('organization activation webhook', () => {
    it('activates from a valid token, burns it, and takes seats from Dodo, not the payload or metadata', async () => {
        const db = makeDb();
        const raw = await buyAndGetToken(db);
        const { fetchImpl, log } = makeFetch({ subscription: liveSub() });
        const out = await webhook(db, 'subscription.active', {
            subscription_id: 'sub_org_1', product_id: 'pdt_org', quantity: 999,
            addons: [{ addon_id: 'adn_seat', quantity: 999 }],
            metadata: { organizationId: 'org-1', checkoutToken: raw, seats: '10000', planTier: 'ENTERPRISE' }
        }, fetchImpl);
        expect(out).toMatchObject({ processed: true, organizationId: 'org-1', billingStatus: 'ACTIVE', planTier: 'ORGANIZATION' });
        expect(db.state.billing).toMatchObject({
            status: 'ACTIVE', seatLimit: 27, billingCycle: 'monthly', dodoSubscriptionId: 'sub_org_1',
            dodoProductId: 'pdt_org', dedicatedServerRegion: null, onboardingStatus: 'ACTIVE'
        });
        expect(db.state.tokens[0]).toMatchObject({ usedAt: NOW, usedBySubscriptionId: 'sub_org_1' });
        expect(log.dodo.some((c) => c.url.includes('/subscriptions/sub_org_1'))).toBe(true);
    });

    it('with a server: billing ACTIVE, onboarding IN_PROGRESS for 48h, and ops told to provision the region', async () => {
        const db = makeDb();
        const raw = await buyAndGetToken(db, { serverRegion: 'APAC' });
        const { fetchImpl, log } = makeFetch({ subscription: liveSub({ addons: [{ addon_id: 'adn_seat', quantity: 7 }, { addon_id: 'adn_apac', quantity: 1 }] }) });
        await webhook(db, 'subscription.active', { subscription_id: 'sub_org_1', product_id: 'pdt_org', metadata: { organizationId: 'org-1', checkoutToken: raw } }, fetchImpl);
        expect(db.state.billing).toMatchObject({ status: 'ACTIVE', dedicatedServerRegion: 'APAC', onboardingStatus: 'IN_PROGRESS' });
        expect(db.state.billing.estimatedReadyAt).toEqual(new Date(NOW.getTime() + 48 * 3600 * 1000));
        expect(log.ops.join('\n')).toMatch(/Provision dedicated embedding server in APAC for acme/);
        expect(log.ops.join('\n')).not.toMatch(/bill the \$149 setup separately/);
    });

    it.each([
        ['an expired token', (db) => { db.state.tokens[0].expiresAt = new Date(NOW.getTime() - 1); }, 'TOKEN_EXPIRED', /had expired/],
        ['a used token', (db) => { db.state.tokens[0].usedAt = new Date(NOW.getTime() - 1000); }, 'TOKEN_ALREADY_USED', /already used/],
        ['a token issued for another organization', (db) => { db.state.tokens[0].organizationId = 'org-other'; }, 'TOKEN_NOT_FOUND', /not issued for that organization/]
    ])('never activates from %s, and tells ops the buyer paid', async (_label, spoil, reason, text) => {
        const db = makeDb();
        const raw = await buyAndGetToken(db);
        spoil(db);
        const { fetchImpl, log } = makeFetch({ subscription: liveSub() });
        const out = await webhook(db, 'subscription.active', { subscription_id: 'sub_org_1', product_id: 'pdt_org', metadata: { organizationId: 'org-1', checkoutToken: raw } }, fetchImpl);
        expect(out).toMatchObject({ ignored: true, organizationId: null });
        expect(db.state.billing).toBeNull();
        expect(log.ops).toHaveLength(1);
        expect(log.ops[0]).toMatch(text);
        expect(log.ops[0]).toContain(reason);
        expect(log.ops[0]).toContain('sub_org_1');
    });

    it('never activates from forged metadata (static link): no token, a made-up token, or a missing organization', async () => {
        for (const metadata of [
            { organizationId: 'org-1' },
            { organizationId: 'org-1', checkoutToken: 'guessed-token' },
            { organizationId: 'org-gone', checkoutToken: 'x' }
        ]) {
            const db = makeDb();
            await buyAndGetToken(db);
            const { fetchImpl, log } = makeFetch({ subscription: liveSub() });
            const out = await webhook(db, 'subscription.active', { subscription_id: 'sub_org_1', product_id: 'pdt_org', metadata }, fetchImpl);
            expect(out).toMatchObject({ ignored: true, organizationId: null });
            expect(db.state.billing).toBeNull();
            expect(db.state.tokens[0].usedAt).toBeNull();
            expect(log.ops).toHaveLength(1);
            expect(log.ops[0]).toMatch(/was not activated/);
        }
    });

    it('keeps the token and tells ops when Dodo says the subscription is not active yet', async () => {
        const db = makeDb();
        const raw = await buyAndGetToken(db);
        const { fetchImpl, log } = makeFetch({ subscription: liveSub({ status: 'pending' }) });
        await webhook(db, 'subscription.active', { subscription_id: 'sub_org_1', product_id: 'pdt_org', metadata: { organizationId: 'org-1', checkoutToken: raw } }, fetchImpl);
        expect(db.state.billing).toBeNull();
        expect(db.state.tokens[0].usedAt).toBeNull();
        expect(db.organizationCheckoutToken.updateMany).not.toHaveBeenCalled();
        // A paid purchase is never dropped silently: ops hear about it.
        expect(log.ops.join('\n')).toMatch(/did not report the subscription as active/);
    });

    it('sends one notice per failed purchase: payment.succeeded for it stays quiet', async () => {
        const db = makeDb();
        const raw = await buyAndGetToken(db);
        db.state.tokens[0].expiresAt = new Date(NOW.getTime() - 1);
        const { fetchImpl, log } = makeFetch({ subscription: liveSub() });
        await webhook(db, 'payment.succeeded', { subscription_id: 'sub_org_1', product_cart: [{ product_id: 'pdt_org' }], metadata: { organizationId: 'org-1', checkoutToken: raw } }, fetchImpl);
        expect(log.ops).toHaveLength(0);
        expect(db.state.billing).toBeNull();
    });

    it('takes the per-subscription lock before reading organization billing', async () => {
        const db = makeDb();
        const raw = await buyAndGetToken(db);
        const { fetchImpl } = makeFetch({ subscription: liveSub() });
        db.state.calls.length = 0;
        db.state.locks.length = 0;
        await webhook(db, 'subscription.active', { subscription_id: 'sub_org_1', product_id: 'pdt_org', metadata: { organizationId: 'org-1', checkoutToken: raw } }, fetchImpl);
        expect(db.state.locks[0]).toBe('org-plan-sub:sub_org_1');
        // Inside the transaction the lock comes before any billing read.
        const inTx = db.state.calls.slice(db.state.calls.indexOf('tx') + 1);
        expect(inTx[0]).toBe('lock');
        expect(inTx).toContain('billing.findUnique');
    });

    it('a second paid subscription never replaces the tracked one: ops refund the duplicate', async () => {
        const db = makeDb();
        const first = await buyAndGetToken(db);
        const second = await buyAndGetToken(db, { now: new Date(NOW.getTime() + 31 * 60 * 1000) });
        const a = makeFetch({ subscription: liveSub() });
        await webhook(db, 'subscription.active', { subscription_id: 'sub_org_1', product_id: 'pdt_org', metadata: { organizationId: 'org-1', checkoutToken: first } }, a.fetchImpl);
        const b = makeFetch({ subscription: liveSub({ subscription_id: 'sub_org_2', addons: [{ addon_id: 'adn_seat', quantity: 50 }] }) });
        await webhook(db, 'subscription.active', { subscription_id: 'sub_org_2', product_id: 'pdt_org', metadata: { organizationId: 'org-1', checkoutToken: second } }, b.fetchImpl);
        expect(db.state.billing).toMatchObject({ dodoSubscriptionId: 'sub_org_1', seatLimit: 27 });
        expect(b.log.ops.join('\n')).toMatch(/second subscription/);
    });

    it('a Team product never touches an organization, whatever the metadata', async () => {
        const db = makeDb();
        const raw = await buyAndGetToken(db);
        const { fetchImpl } = makeFetch({ subscription: liveSub({ product_id: 'pdt_team' }) });
        const out = await webhook(db, 'subscription.active', { subscription_id: 'sub_t', product_id: 'pdt_team', metadata: { organizationId: 'org-1', checkoutToken: raw } }, fetchImpl);
        expect(out.organizationId).toBeNull();
        expect(db.state.billing).toBeNull();
        expect(db.state.tokens[0].usedAt).toBeNull();
    });
});

describe('review fixes: locks, price integrity, seats, notices', () => {
    const activate = async (db, raw, sub = liveSub(), eventType = 'subscription.active') => {
        const f = makeFetch({ subscription: sub });
        const out = await webhook(db, eventType, {
            subscription_id: sub.subscription_id, product_id: 'pdt_org',
            metadata: { organizationId: 'org-1', checkoutToken: raw }
        }, f.fetchImpl);
        return { out, ...f };
    };

    it('takes the organization lock after the subscription lock and before reading billing, so two paid subscriptions cannot interleave', async () => {
        const db = makeDb();
        const raw = await buyAndGetToken(db);
        db.state.calls.length = 0;
        db.state.locks.length = 0;
        await activate(db, raw);
        expect(db.state.locks.slice(0, 2)).toEqual(['org-plan-sub:sub_org_1', 'org-plan-org:org-1']);
        const inTx = db.state.calls.slice(db.state.calls.indexOf('tx') + 1);
        // The read keyed by organization (the one that decides what is already tracked) comes last.
        expect(inTx.lastIndexOf('billing.findUnique')).toBeGreaterThan(inTx.lastIndexOf('lock'));
    });

    it('takes the organization lock for events on an already tracked subscription too (renewals, plan changes)', async () => {
        const db = makeDb({ billing: { status: 'ACTIVE', dodoSubscriptionId: 'sub_org_1', dodoProductId: 'pdt_org', seatLimit: 27, dedicatedServerRegion: null, currentPeriodEnd: new Date(NOW.getTime() + 86400000) } });
        const f = makeFetch({ subscription: liveSub({ next_billing_date: LATER }) });
        await webhook(db, 'subscription.renewed', { subscription_id: 'sub_org_1', product_id: 'pdt_org' }, f.fetchImpl);
        expect(db.state.locks).toContain('org-plan-org:org-1');
        expect(db.state.locks.indexOf('org-plan-sub:sub_org_1')).toBeLessThan(db.state.locks.indexOf('org-plan-org:org-1'));
    });

    it('reports a billing country only when the buyer supplied one, never Dodo\'s own guess', async () => {
        const db = makeDb();
        const guessing = { ...makeFetch() };
        const base = guessing.fetchImpl.getMockImplementation();
        guessing.fetchImpl.mockImplementation(async (url, init) => {
            const res = await base(url, init);
            if (String(url).endsWith('/checkouts/preview')) {
                const json = await res.json();
                return { ...res, json: async () => ({ ...json, billing_country: 'US' }) };
            }
            return res;
        });
        const none = await previewOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 22, env: process.env, db, fetchImpl: guessing.fetchImpl });
        expect(none.taxPreview.billingCountry).toBeNull();
        const given = await previewOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 22, billingCountry: 'DE', env: process.env, db, fetchImpl: guessing.fetchImpl });
        expect(given.taxPreview.billingCountry).toBe('DE');
    });

    it('explains and refuses orders over the online limit before any Dodo call, and allows ones at it', async () => {
        process.env.BILLING_MAX_ORDER_CENTS = '300000';
        const db = makeDb({ members: 21 });
        const f = makeFetch();
        // annual, 29 people = $3,070 > $3,000; annual + a server is over it too.
        for (const opts of [{ cycle: 'annual', people: 39 }, { cycle: 'annual', people: 22, serverRegion: 'US' }]) {
            for (const fn of [previewOrgCheckout, createOrgCheckout]) {
                await expect(fn('owner-1', 'acme', { ...opts, env: process.env, db, fetchImpl: f.fetchImpl, now: NOW }))
                    .rejects.toMatchObject({ statusCode: 422, code: 'BILL_005', message: expect.stringMatching(/limited to \$3,000 per order.*monthly billing/) });
            }
        }
        expect(f.log.dodo).toHaveLength(0);
        expect(db.state.tokens).toHaveLength(0);
        // $2,950 (annual, 28 people) is within it.
        await expect(createOrgCheckout('owner-1', 'acme', { cycle: 'annual', people: 38, env: process.env, db, fetchImpl: f.fetchImpl, now: NOW })).resolves.toBeTruthy();
        // No cap configured: no refusal from us.
        process.env.BILLING_MAX_ORDER_CENTS = '';
        await expect(previewOrgCheckout('owner-1', 'acme', { cycle: 'annual', people: 39, env: process.env, db, fetchImpl: f.fetchImpl })).resolves.toBeTruthy();
    });

    it('applies the online limit to a plan change that grows past it, but never to shrinking', async () => {
        process.env.BILLING_MAX_ORDER_CENTS = '100000';
        const billing = { status: 'ACTIVE', dodoSubscriptionId: 'sub_org_1', dodoProductId: 'pdt_org', seatLimit: 27, dedicatedServerRegion: null };
        await expect(previewOrgPlanChange('owner-1', 'acme', { people: 100, env: process.env, db: makeDb({ billing }), fetchImpl: makeFetch({ subscription: liveSub() }).fetchImpl }))
            .rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/limited to \$1,000/) });
        await expect(previewOrgPlanChange('owner-1', 'acme', { people: 40, env: process.env, db: makeDb({ billing }), fetchImpl: makeFetch({ subscription: liveSub() }).fetchImpl })).resolves.toBeTruthy();
        // An organization set up by hand above the cap can still shrink.
        const big = makeDb({ billing: { ...billing, seatLimit: 200 }, members: 21 });
        const bigSub = liveSub({ addons: [{ addon_id: 'adn_seat', quantity: 200 }] });
        await expect(previewOrgPlanChange('owner-1', 'acme', { people: 170, env: process.env, db: big, fetchImpl: makeFetch({ subscription: bigSub }).fetchImpl })).resolves.toBeTruthy();
    });

    it('refuses preview and checkout when Dodo prices the cart differently from the invoice, and creates no token', async () => {
        const db = makeDb();
        const off = makeFetch({ previewSubtotal: 9999 });
        await expect(previewOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 22, env: process.env, db, fetchImpl: off.fetchImpl }))
            .rejects.toMatchObject({ statusCode: 502, message: expect.stringMatching(/could not confirm this price/) });
        await expect(createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl: off.fetchImpl, now: NOW }))
            .rejects.toMatchObject({ statusCode: 502 });
        expect(db.state.tokens).toHaveLength(0);
        expect(off.log.dodo.some((c) => c.url.endsWith('/checkouts'))).toBe(false);
    });

    it('still lets a buyer pay when only the price check is unavailable', async () => {
        const db = makeDb();
        const down = makeFetch({ fail: '/checkouts/preview' });
        const out = await createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl: down.fetchImpl, now: NOW });
        expect(out.checkoutUrl).toBe('https://checkout.dodo/cks_1');
    });

    it('prices every cart it builds the way the invoice does (annual with a server, monthly plain)', async () => {
        for (const opts of [{ cycle: 'annual', people: 25, serverRegion: 'INDIA' }, { cycle: 'monthly', people: 21 }]) {
            const db = makeDb();
            const f = makeFetch();
            await expect(createOrgCheckout('owner-1', 'acme', { ...opts, env: process.env, db, fetchImpl: f.fetchImpl, now: NOW })).resolves.toBeTruthy();
        }
    });

    it('stops a runaway client at 10 checkouts an hour, and drops expired unused links', async () => {
        const db = makeDb();
        db.state.tokens.push({ id: 'old', organizationId: 'org-1', usedAt: null, createdAt: new Date(NOW.getTime() - 3 * 24 * 3600 * 1000), expiresAt: new Date(NOW.getTime() - 2 * 24 * 3600 * 1000) });
        for (let i = 0; i < 10; i += 1) {
            db.state.tokens.push({ id: `t${i}`, organizationId: 'org-1', usedAt: null, createdAt: new Date(NOW.getTime() - 10 * 60 * 1000), expiresAt: new Date(NOW.getTime() + 3600 * 1000) });
        }
        const f = makeFetch();
        await expect(createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl: f.fetchImpl, now: NOW }))
            .rejects.toMatchObject({ statusCode: 429 });
        expect(db.state.tokens.find((t) => t.id === 'old')).toBeUndefined();
        expect(f.log.dodo.filter((c) => c.url.endsWith('/checkouts'))).toHaveLength(0);
    });

    it('counts open invitations as seats, in checkout and in plan changes', async () => {
        const db = makeDb({ members: 23 });
        db.state.invites = 2;
        const f = makeFetch();
        await expect(createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 24, env: process.env, db, fetchImpl: f.fetchImpl, now: NOW }))
            .rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/23 members and 2 open invitations.*free 1 seat before choosing 24 seats/) });
        await expect(createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 25, env: process.env, db, fetchImpl: f.fetchImpl, now: NOW })).resolves.toBeTruthy();

        const active = makeDb({ members: 23, billing: { status: 'ACTIVE', dodoSubscriptionId: 'sub_org_1', dodoProductId: 'pdt_org', seatLimit: 27, dedicatedServerRegion: null } });
        active.state.invites = 2;
        await expect(changeOrgPlan('owner-1', 'acme', { people: 24, env: process.env, db: active, fetchImpl: makeFetch({ subscription: liveSub() }).fetchImpl }))
            .rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/open invitations/) });
    });

    it('does not count read-only Auditors (free viewers) as seats', async () => {
        const db = makeDb({ members: 23 });
        db.state.invites = 2;
        const f = makeFetch();
        await createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 25, env: process.env, db, fetchImpl: f.fetchImpl, now: NOW });
        const wheres = [...db.organizationMember.count.mock.calls, ...db.organizationInvite.count.mock.calls].map(([a]) => a.where);
        expect(wheres.length).toBeGreaterThan(0);
        for (const where of wheres) expect(where.role).toEqual({ not: 'AUDITOR' });
    });

    it('tells ops which earlier subscription was replaced when a refunded organization buys again', async () => {
        const db = makeDb({ billing: { status: 'CANCELED', dodoSubscriptionId: 'sub_old', dodoProductId: 'pdt_org', seatLimit: 27, dedicatedServerRegion: null, planRevokedThrough: new Date(NOW.getTime() + 86400000) } });
        const raw = await buyAndGetToken(db);
        const { log } = await activate(db, raw, liveSub({ subscription_id: 'sub_new', next_billing_date: LATER }));
        expect(db.state.billing).toMatchObject({ status: 'ACTIVE', dodoSubscriptionId: 'sub_new' });
        expect(log.ops.join('\n')).toMatch(/earlier one \(sub_old\) was still on file/);
    });

    it('says so to ops when Dodo lists no add-ons, instead of silently choosing seats', async () => {
        const db = makeDb();
        const raw = await buyAndGetToken(db);
        const { log } = await activate(db, raw, liveSub({ addons: undefined }));
        expect(db.state.billing).toMatchObject({ status: 'ACTIVE' });
        expect(log.ops.join('\n')).toMatch(/did not list its add-ons/);
    });

    it('does not turn a cancelled organization back on from a late payment event', async () => {
        const db = makeDb({ billing: { status: 'CANCELED', dodoSubscriptionId: 'sub_org_1', dodoProductId: 'pdt_org', seatLimit: 27, dedicatedServerRegion: null } });
        const f = makeFetch({ subscription: liveSub({ status: 'cancelled' }) });
        await webhook(db, 'payment.succeeded', { subscription_id: 'sub_org_1', product_cart: [{ product_id: 'pdt_org' }] }, f.fetchImpl);
        expect(db.state.billing.status).toBe('CANCELED');
        expect(f.log.dodo.some((c) => c.url.includes('/subscriptions/sub_org_1'))).toBe(true);
    });

    it('treats a second delivery of the same event as a duplicate when it loses the race to write the event row', async () => {
        const db = makeDb();
        const raw = await buyAndGetToken(db);
        const f = makeFetch({ subscription: liveSub() });
        db.billingWebhookEvent.create.mockRejectedValueOnce(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));
        db.billingWebhookEvent.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'ev1', organizationId: 'org-1' });
        const out = await webhook(db, 'subscription.active', { subscription_id: 'sub_org_1', product_id: 'pdt_org', metadata: { organizationId: 'org-1', checkoutToken: raw } }, f.fetchImpl, 'evt_same');
        expect(out).toMatchObject({ processed: true, deduplicated: true, organizationId: 'org-1' });
    });
});

describe('review round 2', () => {
    const ACTIVE = { status: 'ACTIVE', dodoSubscriptionId: 'sub_org_1', dodoProductId: 'pdt_org', seatLimit: 27, dedicatedServerRegion: null };

    it.each(['ADMIN', 'STANDARDS_ARCHITECT', 'APPROVER', 'MEMBER', 'AUDITOR'])('refuses a %s at every billing call, before any token or Dodo call', async (role) => {
        const db = makeDb({ billing: ACTIVE, roster: [{ userId: 'u-role', role }] });
        const f = makeFetch({ subscription: liveSub() });
        const base = { env: process.env, db, fetchImpl: f.fetchImpl, now: NOW };
        const calls = [
            () => previewOrgCheckout('u-role', 'acme', { cycle: 'monthly', people: 25, ...base }),
            () => createOrgCheckout('u-role', 'acme', { cycle: 'monthly', people: 25, ...base }),
            () => previewOrgPlanChange('u-role', 'acme', { people: 29, ...base }),
            () => changeOrgPlan('u-role', 'acme', { people: 29, ...base }),
            () => createOrgBillingPortal('u-role', 'acme', base),
        ];
        for (const call of calls) await expect(call()).rejects.toMatchObject({ statusCode: 403 });
        expect(f.log.dodo).toHaveLength(0);
        expect(db.state.tokens).toHaveLength(0);
    });

    it('keeps the server when a plan change names only people, and removes it only when told to', async () => {
        const withServer = liveSub({ addons: [{ addon_id: 'adn_seat', quantity: 7 }, { addon_id: 'adn_eu', quantity: 1 }] });
        const billing = { ...ACTIVE, dedicatedServerRegion: 'EU' };
        const keep = makeFetch({ subscription: withServer });
        const out = await previewOrgPlanChange('owner-1', 'acme', { people: 29, env: process.env, db: makeDb({ billing }), fetchImpl: keep.fetchImpl });
        expect(out.serverRegion).toBe('EU');
        expect(out.setupFee).toBeNull();
        const sent = keep.log.dodo.find((c) => c.url.includes('/change-plan/preview')).body.addons;
        expect(sent).toEqual([{ addon_id: 'adn_seat', quantity: 9 }, { addon_id: 'adn_eu', quantity: 1 }]);

        const drop = makeFetch({ subscription: withServer });
        const removed = await changeOrgPlan('owner-1', 'acme', { people: 29, serverRegion: null, env: process.env, db: makeDb({ billing }), fetchImpl: drop.fetchImpl });
        expect(removed.serverRegion).toBeNull();
        expect(drop.log.dodo.find((c) => c.url.endsWith('/change-plan')).body.addons).toEqual([{ addon_id: 'adn_seat', quantity: 9 }]);
    });

    describe('a plan that already has its subscription only changes status when it pays again', () => {
        const tracked = (extra = {}) => ({ ...ACTIVE, status: 'PAST_DUE', dedicatedServerRegion: 'EU', onboardingStatus: 'ACTIVE', currentPeriodEnd: new Date(NOW.getTime() - 86400000), ...extra });
        const euSub = () => liveSub({ addons: [{ addon_id: 'adn_seat', quantity: 7 }, { addon_id: 'adn_eu', quantity: 1 }] });

        it.each(['subscription.active', 'payment.succeeded'])('does not rewind onboarding or page ops to provision a server that exists (%s)', async (eventType) => {
            const db = makeDb({ billing: tracked() });
            const f = makeFetch({ subscription: euSub() });
            await webhook(db, eventType, { subscription_id: 'sub_org_1', product_id: 'pdt_org', product_cart: [{ product_id: 'pdt_org' }] }, f.fetchImpl);
            expect(db.state.billing).toMatchObject({ status: 'ACTIVE', onboardingStatus: 'ACTIVE', dedicatedServerRegion: 'EU' });
            expect(db.state.billing.estimatedReadyAt).toBeUndefined();
            expect(f.log.ops.join('\n')).not.toMatch(/Provision dedicated/);
        });

        it('never un-suspends an organization ops suspended, on a past-due recovery or a fresh purchase', async () => {
            const recovering = makeDb({ billing: tracked({ dedicatedServerRegion: null, onboardingStatus: 'SUSPENDED' }) });
            await webhook(recovering, 'subscription.active', { subscription_id: 'sub_org_1', product_id: 'pdt_org' }, makeFetch({ subscription: liveSub() }).fetchImpl);
            expect(recovering.state.billing).toMatchObject({ status: 'ACTIVE', onboardingStatus: 'SUSPENDED' });

            const buying = makeDb({ billing: { status: 'TRIALING', dodoSubscriptionId: null, dodoProductId: null, seatLimit: 20, dedicatedServerRegion: null, onboardingStatus: 'SUSPENDED' } });
            const raw = await buyAndGetToken(buying);
            await webhook(buying, 'subscription.active', { subscription_id: 'sub_org_1', product_id: 'pdt_org', metadata: { organizationId: 'org-1', checkoutToken: raw } }, makeFetch({ subscription: liveSub() }).fetchImpl);
            expect(buying.state.billing).toMatchObject({ status: 'ACTIVE', onboardingStatus: 'SUSPENDED' });
        });

        it('still provisions a server on a first purchase and on a trial that had no subscription', async () => {
            const db = makeDb();
            const raw = await buyAndGetToken(db, { serverRegion: 'EU' });
            const f = makeFetch({ subscription: euSub() });
            await webhook(db, 'subscription.active', { subscription_id: 'sub_org_1', product_id: 'pdt_org', metadata: { organizationId: 'org-1', checkoutToken: raw } }, f.fetchImpl);
            expect(db.state.billing).toMatchObject({ status: 'ACTIVE', onboardingStatus: 'IN_PROGRESS' });
            expect(f.log.ops.join('\n')).toMatch(/Provision dedicated embedding server in EU/);
        });
    });
});

describe('organization plan changes', () => {
    const activeBilling = { status: 'ACTIVE', dodoSubscriptionId: 'sub_org_1', dodoProductId: 'pdt_org', seatLimit: 27, dedicatedServerRegion: null };

    it('previews from Dodo with every add-on and says what is due today', async () => {
        const db = makeDb({ billing: activeBilling });
        const { fetchImpl, log } = makeFetch({ subscription: liveSub() });
        const out = await previewOrgPlanChange('owner-1', 'acme', { people: 29, serverRegion: null, env: process.env, db, fetchImpl });
        const call = log.dodo.find((c) => c.url.includes('/change-plan/preview'));
        expect(call.body).toMatchObject({ product_id: 'pdt_org', addons: [{ addon_id: 'adn_seat', quantity: 9 }], proration_billing_mode: 'prorated_immediately_keep_cycle' });
        expect(out).toMatchObject({ people: 29, serverRegion: null, immediateCharge: { amount: 1234 }, setupFee: null });
        expect(log.dodo.some((c) => c.url.endsWith('/change-plan'))).toBe(false);
    });

    it('a server added later carries the $149 setup billed separately, and ops are told to bill it', async () => {
        const db = makeDb({ billing: activeBilling });
        const { fetchImpl } = makeFetch({ subscription: liveSub() });
        const preview = await previewOrgPlanChange('owner-1', 'acme', { people: 27, serverRegion: 'EU', env: process.env, db, fetchImpl });
        expect(preview.setupFee).toEqual({ amountCents: 14900, currency: 'USD', billedSeparately: true });

        const changed = await changeOrgPlan('owner-1', 'acme', { people: 27, serverRegion: 'EU', env: process.env, db, fetchImpl });
        expect(changed.setupFee).toMatchObject({ amountCents: 14900 });
        expect(db.state.billing.dedicatedServerRegion).toBeNull();

        const hook = makeFetch({ subscription: liveSub({ addons: [{ addon_id: 'adn_seat', quantity: 7 }, { addon_id: 'adn_eu', quantity: 1 }] }) });
        await webhook(db, 'subscription.plan_changed', { subscription_id: 'sub_org_1', product_id: 'pdt_org' }, hook.fetchImpl);
        expect(db.state.billing).toMatchObject({ dedicatedServerRegion: 'EU', onboardingStatus: 'IN_PROGRESS' });
        expect(hook.log.ops.join('\n')).toMatch(/Provision dedicated embedding server in EU for acme.*bill the \$149 setup separately/);
    });

    it('no setup fee when the server stays in its region', async () => {
        const db = makeDb({ billing: { ...activeBilling, dedicatedServerRegion: 'US' } });
        const { fetchImpl } = makeFetch({ subscription: liveSub({ addons: [{ addon_id: 'adn_seat', quantity: 7 }, { addon_id: 'adn_us', quantity: 1 }] }) });
        const out = await previewOrgPlanChange('owner-1', 'acme', { people: 32, serverRegion: 'US', env: process.env, db, fetchImpl });
        expect(out.setupFee).toBeNull();
    });

    it('refuses a change to exactly what Dodo already bills', async () => {
        const db = makeDb({ billing: { ...activeBilling, seatLimit: 23 } });
        const { fetchImpl, log } = makeFetch({ subscription: liveSub() });
        await expect(previewOrgPlanChange('owner-1', 'acme', { people: 27, serverRegion: null, env: process.env, db, fetchImpl }))
            .rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already has these people/) });
        expect(log.dodo.some((c) => c.url.includes('/change-plan'))).toBe(false);
    });

    it('refuses fewer seats than members, ops-managed plans, and subscriptions Dodo says are not active', async () => {
        const few = makeDb({ billing: activeBilling, members: 28 });
        await expect(changeOrgPlan('owner-1', 'acme', { people: 26, env: process.env, db: few, fetchImpl: makeFetch({ subscription: liveSub() }).fetchImpl }))
            .rejects.toMatchObject({ message: expect.stringContaining('Remove 2 people') });

        const manual = makeDb({ billing: { ...activeBilling, status: 'MANUAL' } });
        await expect(changeOrgPlan('owner-1', 'acme', { people: 29, env: process.env, db: manual, fetchImpl: makeFetch({ subscription: liveSub() }).fetchImpl }))
            .rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/set up by our team/) });

        const onHold = makeDb({ billing: activeBilling });
        const held = makeFetch({ subscription: liveSub({ status: 'on_hold' }) });
        await expect(changeOrgPlan('owner-1', 'acme', { people: 29, env: process.env, db: onHold, fetchImpl: held.fetchImpl }))
            .rejects.toMatchObject({ statusCode: 409 });
        expect(held.log.dodo.some((c) => c.url.includes('/change-plan'))).toBe(false);
    });

    it('a plan_changed event for a subscription the organization does not track changes nothing', async () => {
        const db = makeDb({ billing: { ...activeBilling, dodoSubscriptionId: 'sub_other', dodoProductId: 'pdt_org' } });
        const { fetchImpl } = makeFetch({ subscription: liveSub({ addons: [{ addon_id: 'adn_seat', quantity: 99 }] }) });
        await webhook(db, 'subscription.plan_changed', { subscription_id: 'sub_org_1', product_id: 'pdt_org' }, fetchImpl);
        expect(db.state.billing.seatLimit).toBe(27);
    });
});

describe('organization refunds and disputes', () => {
    const tracked = () => makeDb({ billing: { status: 'ACTIVE', dodoSubscriptionId: 'sub_org_1', dodoProductId: 'pdt_org', seatLimit: 27, currentPeriodEnd: new Date(FUTURE), dedicatedServerRegion: null, planTier: 'ORGANIZATION' } });
    const payment = { payment_id: 'pay_1', subscription_id: 'sub_org_1' };

    it('a full refund ends access at once, marks the period taken back, and a late renewal for it does not restore', async () => {
        const db = tracked();
        const { fetchImpl, log } = makeFetch({ payment, subscription: liveSub() });
        await webhook(db, 'refund.succeeded', { refund_id: 'r1', payment_id: 'pay_1', is_partial: false }, fetchImpl);
        expect(db.state.billing).toMatchObject({ status: 'CANCELED', planRevokedThrough: new Date(FUTURE), dodoSubscriptionId: 'sub_org_1' });
        expect(log.ops.join('\n')).toMatch(/Full refund for Organization acme; cancel subscription sub_org_1 in Dodo/);

        const late = makeFetch({ subscription: liveSub() });
        await webhook(db, 'subscription.renewed', { subscription_id: 'sub_org_1', product_id: 'pdt_org', next_billing_date: FUTURE }, late.fetchImpl);
        expect(db.state.billing.status).toBe('CANCELED');
        expect(late.log.ops.join('\n')).toMatch(/still active in Dodo/);

        // A renewal into a new, paid period does restore.
        const next = makeFetch({ subscription: liveSub({ next_billing_date: LATER }) });
        await webhook(db, 'subscription.renewed', { subscription_id: 'sub_org_1', product_id: 'pdt_org', next_billing_date: LATER }, next.fetchImpl);
        expect(db.state.billing).toMatchObject({ status: 'ACTIVE', planRevokedThrough: null });
    });

    it('a partial refund keeps access and tells ops', async () => {
        const db = tracked();
        const { fetchImpl, log } = makeFetch({ payment, subscription: liveSub() });
        await webhook(db, 'refund.succeeded', { refund_id: 'r1', payment_id: 'pay_1', is_partial: true }, fetchImpl);
        expect(db.state.billing.status).toBe('ACTIVE');
        expect(log.ops.join('\n')).toMatch(/Partial refund for Organization acme; access kept/);
    });

    it('an opened dispute ends access; a won dispute restores it only while Dodo says active', async () => {
        const db = tracked();
        await webhook(db, 'dispute.opened', { dispute_id: 'd1', payment_id: 'pay_1' }, makeFetch({ payment, subscription: liveSub() }).fetchImpl);
        expect(db.state.billing.status).toBe('CANCELED');

        await webhook(db, 'dispute.won', { dispute_id: 'd1', payment_id: 'pay_1' }, makeFetch({ payment, subscription: liveSub({ status: 'cancelled' }) }).fetchImpl);
        expect(db.state.billing.status).toBe('CANCELED');

        await webhook(db, 'dispute.won', { dispute_id: 'd1', payment_id: 'pay_1' }, makeFetch({ payment, subscription: liveSub({ next_billing_date: LATER }) }).fetchImpl);
        expect(db.state.billing).toMatchObject({ status: 'ACTIVE', seatLimit: 27, planRevokedThrough: null });
    });

    it('never changes an ops-managed (MANUAL) organization on a refund or dispute', async () => {
        const db = makeDb({ billing: { status: 'MANUAL', dodoSubscriptionId: 'sub_org_1', dodoProductId: 'pdt_org', seatLimit: 50 } });
        for (const [type, data] of [['refund.succeeded', { refund_id: 'r', payment_id: 'pay_1', is_partial: false }], ['dispute.lost', { dispute_id: 'd', payment_id: 'pay_1' }]]) {
            await webhook(db, type, data, makeFetch({ payment, subscription: liveSub() }).fetchImpl);
        }
        expect(db.state.billing.status).toBe('MANUAL');
        expect(db.organizationBilling.update).not.toHaveBeenCalled();
    });

    it('locks the subscription before reading billing on a refund', async () => {
        const db = tracked();
        await webhook(db, 'refund.succeeded', { refund_id: 'r1', payment_id: 'pay_1', is_partial: false }, makeFetch({ payment, subscription: liveSub() }).fetchImpl);
        expect(db.state.locks).toContain('org-plan-sub:sub_org_1');
        const firstOrgRead = db.organizationBilling.findUnique.mock.invocationCallOrder[0];
        const orgLockCall = db.$queryRaw.mock.invocationCallOrder[db.state.locks.indexOf('org-plan-sub:sub_org_1')];
        expect(orgLockCall).toBeLessThan(firstOrgRead);
    });
});


describe('one open checkout per organization', () => {
    const buy = (db, f, opts = {}) => createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl: f.fetchImpl, now: NOW, ...opts });
    const minutes = (n) => new Date(NOW.getTime() + n * 60 * 1000);

    it('remembers the address and the plan on the stored link', async () => {
        const db = makeDb();
        await buy(db, makeFetch());
        expect(db.state.tokens[0]).toMatchObject({ checkoutUrl: 'https://checkout.dodo/cks_1', configKey: 'monthly:27:none' });
    });

    it('starting the same plan again hands back the same link and calls Dodo and the database for nothing new', async () => {
        const db = makeDb();
        const first = makeFetch();
        await buy(db, first);
        const second = makeFetch({ checkoutUrl: 'https://checkout.dodo/cks_SECOND' });
        const out = await buy(db, second, { now: minutes(10) });
        expect(out).toMatchObject({ checkoutUrl: 'https://checkout.dodo/cks_1', reused: true });
        expect(db.state.tokens).toHaveLength(1);
        expect(second.log.dodo.filter((c) => c.url.endsWith('/checkouts'))).toHaveLength(0);
    });

    it('a different plan while one is open is refused, with the minutes left', async () => {
        const db = makeDb();
        await buy(db, makeFetch());
        const f = makeFetch();
        await expect(buy(db, f, { people: 29, now: minutes(10) })).rejects.toMatchObject({
            statusCode: 409, code: 'BILL_006', message: expect.stringMatching(/already open.*about 20 minutes/)
        });
        await expect(buy(db, f, { serverRegion: 'EU', now: minutes(29) })).rejects.toMatchObject({ message: expect.stringMatching(/about 1 minute\./) });
        expect(f.log.dodo.filter((c) => c.url.endsWith('/checkouts'))).toHaveLength(0);
        expect(db.state.tokens).toHaveLength(1);
    });

    it('after 30 minutes the old link no longer blocks or gets reused', async () => {
        const db = makeDb();
        await buy(db, makeFetch());
        const f = makeFetch({ checkoutUrl: 'https://checkout.dodo/cks_NEW' });
        const out = await buy(db, f, { people: 29, now: minutes(31) });
        expect(out.checkoutUrl).toBe('https://checkout.dodo/cks_NEW');
        expect(out.reused).toBeUndefined();
        expect(db.state.tokens).toHaveLength(2);
    });

    it('a link that was paid (used) is not open, so the next purchase is a new one', async () => {
        const db = makeDb();
        await buy(db, makeFetch());
        db.state.tokens[0].usedAt = minutes(5);
        const f = makeFetch({ checkoutUrl: 'https://checkout.dodo/cks_NEW' });
        const out = await buy(db, f, { people: 29, now: minutes(6) });
        expect(out.checkoutUrl).toBe('https://checkout.dodo/cks_NEW');
    });

    it('another organization is not affected, and a failed Dodo call leaves nothing open', async () => {
        const db = makeDb();
        await expect(buy(db, makeFetch({ fail: '/checkouts' }))).rejects.toBeTruthy();
        expect(db.state.tokens).toHaveLength(0);
        const out = await buy(db, makeFetch({ checkoutUrl: 'https://checkout.dodo/cks_OK' }), { people: 29 });
        expect(out.checkoutUrl).toBe('https://checkout.dodo/cks_OK');
    });

    it('does not reuse a link when the organization can no longer start a checkout', async () => {
        const db = makeDb();
        await buy(db, makeFetch());
        db.state.billing = { id: 'bill-1', organizationId: 'org-1', status: 'ACTIVE', dodoSubscriptionId: 'sub_1' };
        await expect(buy(db, makeFetch(), { now: minutes(5) })).rejects.toMatchObject({ statusCode: 409, code: 'BILL_002' });
    });
});


describe('one open checkout survives two requests at once', () => {
    const buy = (db, f, opts = {}) => createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 27, env: process.env, db, fetchImpl: f.fetchImpl, now: NOW, ...opts });

    it('two simultaneous requests: one opens the checkout, the other is told one is being opened, and Dodo makes one session', async () => {
        const db = makeDb();
        const a = makeFetch();
        const b = makeFetch({ checkoutUrl: 'https://checkout.dodo/cks_B' });
        const results = await Promise.allSettled([buy(db, a), buy(db, b)]);
        const ok = results.filter((r) => r.status === 'fulfilled');
        const failed = results.filter((r) => r.status === 'rejected');
        expect(ok).toHaveLength(1);
        expect(failed).toHaveLength(1);
        expect(failed[0].reason).toMatchObject({ statusCode: 409, code: 'BILL_006', message: expect.stringMatching(/already being opened/) });
        expect(db.state.tokens).toHaveLength(1);
        expect([a, b].reduce((n, f) => n + f.log.dodo.filter((c) => c.url.endsWith('/checkouts')).length, 0)).toBe(1);
    });

    it('two simultaneous requests for different plans also open only one checkout', async () => {
        const db = makeDb();
        const results = await Promise.allSettled([buy(db, makeFetch()), buy(db, makeFetch(), { people: 29 })]);
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(db.state.tokens).toHaveLength(1);
    });

    it('takes the organization lock before looking for an open checkout', async () => {
        const db = makeDb();
        await buy(db, makeFetch());
        expect(db.state.locks).toContain('org-plan-org:org-1');
        expect(db.state.calls.indexOf('lock')).toBeGreaterThan(db.state.calls.indexOf('tx'));
    });

    it('a reservation Dodo never finished stops blocking after two minutes', async () => {
        const db = makeDb();
        db.state.tokens.push({ id: 'stale', organizationId: 'org-1', createdByUserId: 'owner-1', usedAt: null, createdAt: new Date(NOW.getTime() - 5 * 60 * 1000), expiresAt: new Date(NOW.getTime() + 3600 * 1000), checkoutUrl: null, configKey: 'monthly:17:none' });
        await expect(buy(db, makeFetch({ checkoutUrl: 'https://checkout.dodo/cks_OK' }))).resolves.toMatchObject({ checkoutUrl: 'https://checkout.dodo/cks_OK' });
        db.state.tokens.push({ id: 'fresh', organizationId: 'org-1', createdByUserId: 'owner-1', usedAt: null, createdAt: new Date(NOW.getTime() - 30 * 1000), expiresAt: new Date(NOW.getTime() + 3600 * 1000), checkoutUrl: null, configKey: 'monthly:17:none' });
        db.state.tokens = db.state.tokens.filter((t) => t.id === 'fresh');
        await expect(buy(db, makeFetch())).rejects.toMatchObject({ code: 'BILL_006' });
    });

    it('does not hand one owner another owner\'s link, which carries that owner\'s email', async () => {
        const db = makeDb();
        await buy(db, makeFetch());
        db.state.tokens[0].createdByUserId = 'owner-2';
        const f = makeFetch();
        await expect(buy(db, f)).rejects.toMatchObject({ statusCode: 409, code: 'BILL_006', message: expect.stringMatching(/started by another owner/) });
        expect(f.log.dodo.filter((c) => c.url.endsWith('/checkouts'))).toHaveLength(0);
    });

    it('a failed Dodo price check or session removes the reservation so a retry works at once', async () => {
        const db = makeDb();
        await expect(buy(db, makeFetch({ fail: '/checkouts' }))).rejects.toBeTruthy();
        expect(db.state.tokens).toHaveLength(0);
        await expect(buy(db, makeFetch())).resolves.toMatchObject({ checkoutUrl: 'https://checkout.dodo/cks_1' });
    });
});


describe('the base plan includes 20 people, and only people beyond that are charged', () => {
    it('20 people cost the base alone; each person past 20 adds one seat charge, monthly and annual', () => {
        const ten = buildOrgInvoice({ cycle: 'monthly', people: 20 });
        expect(ten.items.map((i) => [i.id, i.quantity, i.amountCents])).toEqual([['base', 1, 7900], ['seats', 0, 0]]);
        expect(ten.subtotalCents).toBe(7900);
        expect(ten.items[1].label).toBe('People (20 of 20 included)');

        const eleven = buildOrgInvoice({ cycle: 'monthly', people: 21 });
        expect(eleven.items.map((i) => [i.id, i.quantity, i.amountCents])).toEqual([['base', 1, 7900], ['seats', 1, 1200]]);
        expect(eleven.items[1].label).toBe('Extra people (1 beyond the 20 included)');
        expect(eleven.subtotalCents).toBe(9100);

        const annual = buildOrgInvoice({ cycle: 'annual', people: 35 });
        expect(annual.subtotalCents).toBe(79000 + 15 * 12000);
        // The annual saving counts the extra people only, as a plan of 35 would cost 79 + 15 x 12 a month.
        expect(annual.annualSavingsCents).toBe(2 * (7900 + 15 * 1200));
    });

    it('refuses fewer than 20 people, because the base plan already covers 20', () => {
        expect(() => buildOrgInvoice({ cycle: 'monthly', people: 19 })).toThrow(/from 20 to 10000/);
    });

    it('the Dodo cart carries the extra-people add-on only when there are extra people', async () => {
        const atIncluded = makeFetch();
        await createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 20, env: process.env, db: makeDb(), fetchImpl: atIncluded.fetchImpl, now: NOW });
        const cartIncluded = atIncluded.log.dodo.find((c) => c.url.endsWith('/checkouts')).body.product_cart;
        expect(cartIncluded).toEqual([{ product_id: 'pdt_org', quantity: 1 }]);

        const atExtra = makeFetch();
        await createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 35, env: process.env, db: makeDb(), fetchImpl: atExtra.fetchImpl, now: NOW });
        expect(atExtra.log.dodo.find((c) => c.url.endsWith('/checkouts')).body.product_cart)
            .toEqual([{ product_id: 'pdt_org', quantity: 1, addons: [{ addon_id: 'adn_seat', quantity: 15 }] }]);
    });

    it('seats are the 20 included plus whatever the extra-people add-on holds, and 20 when Dodo lists no such add-on', () => {
        expect(resolveOrgSeatsFromAddons([{ addon_id: 'adn_seat', quantity: 7 }], process.env)).toBe(27);
        expect(resolveOrgSeatsFromAddons([{ addon_id: 'adn_eu', quantity: 1 }], process.env)).toBe(20);
        expect(resolveOrgSeatsFromAddons([], process.env)).toBe(20);
        // Not listed at all is "unknown", never "20".
        expect(resolveOrgSeatsFromAddons(undefined, process.env)).toBeNull();
        expect(resolveOrgSeatsFromAddons(null, process.env)).toBeNull();
    });

    it('a webhook for a plan with no extra-people add-on sets 20 seats', async () => {
        const db = makeDb();
        const raw = await buyAndGetToken(db, { people: 20 });
        const { fetchImpl } = makeFetch({ subscription: liveSub({ addons: [] }) });
        await webhook(db, 'subscription.active', { subscription_id: 'sub_org_1', product_id: 'pdt_org', metadata: { organizationId: 'org-1', checkoutToken: raw } }, fetchImpl);
        expect(db.state.billing).toMatchObject({ status: 'ACTIVE', seatLimit: 20 });
    });

    it('a plan change back to 20 people sends an empty add-on list, which is how Dodo removes the extra people', async () => {
        const billing = { status: 'ACTIVE', dodoSubscriptionId: 'sub_org_1', dodoProductId: 'pdt_org', seatLimit: 27, dedicatedServerRegion: null };
        const f = makeFetch({ subscription: liveSub() });
        await previewOrgPlanChange('owner-1', 'acme', { people: 20, serverRegion: null, env: process.env, db: makeDb({ billing }), fetchImpl: f.fetchImpl });
        expect(f.log.dodo.find((c) => c.url.endsWith('/change-plan/preview')).body.addons).toEqual([]);
    });

    it('with a server, 20 people send only the server add-on', async () => {
        const f = makeFetch();
        await createOrgCheckout('owner-1', 'acme', { cycle: 'monthly', people: 20, serverRegion: 'EU', env: process.env, db: makeDb(), fetchImpl: f.fetchImpl, now: NOW });
        expect(f.log.dodo.find((c) => c.url.endsWith('/checkouts')).body.product_cart[0]).toEqual({ product_id: 'pdt_org', quantity: 1, addons: [{ addon_id: 'adn_eu', quantity: 1 }] });
    });
});

describe('a one-off setup fee payment cannot change a plan', () => {
    const active = () => makeDb({ billing: { status: 'ACTIVE', dodoSubscriptionId: 'sub_org_1', dodoProductId: 'pdt_org', seatLimit: 27, currentPeriodEnd: new Date(FUTURE), dedicatedServerRegion: null, planTier: 'ORGANIZATION', onboardingStatus: 'ACTIVE' } });
    const setupPayment = { payment_id: 'pay_setup', product_cart: [{ product_id: 'pdt_setup', quantity: 1 }], metadata: { kind: 'org_setup_fee', setupFeeOrganizationId: 'org-1' } };

    it('a paid setup fee is ignored: no activation, no token spent, plan untouched', async () => {
        const db = active();
        const before = { ...db.state.billing };
        const { fetchImpl, log } = makeFetch();
        const result = await webhook(db, 'payment.succeeded', setupPayment, fetchImpl);
        expect(result).toMatchObject({ processed: true, ignored: true });
        expect(db.state.billing).toEqual(before);
        expect(log.dodo).toHaveLength(0);
    });

    it('refunding the setup fee does not end the plan, and ops hear about it', async () => {
        const db = active();
        const before = { ...db.state.billing };
        const { fetchImpl, log } = makeFetch({ payment: { payment_id: 'pay_setup', subscription_id: null } });
        await webhook(db, 'refund.succeeded', { refund_id: 'r_setup', payment_id: 'pay_setup', is_partial: false }, fetchImpl);
        expect(db.state.billing).toEqual(before);
        expect(log.ops.join('\n')).toMatch(/not tracked/);
    });

    it('a dispute on the setup fee does not end the plan either', async () => {
        const db = active();
        const before = { ...db.state.billing };
        const { fetchImpl } = makeFetch({ payment: { payment_id: 'pay_setup', subscription_id: null } });
        await webhook(db, 'dispute.opened', { dispute_id: 'd_setup', payment_id: 'pay_setup' }, fetchImpl);
        expect(db.state.billing).toEqual(before);
    });
});
