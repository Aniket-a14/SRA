import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockPrisma = {
    organization: { findUnique: jest.fn(), update: jest.fn() },
    organizationBilling: { upsert: jest.fn() },
    user: { findUnique: jest.fn(), update: jest.fn() },
    auditLog: { create: jest.fn().mockResolvedValue({}) }
};
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));

const { sendCustomerEmail, setUpByHandEmail } = await import('../../src/services/customerEmail.js');
const { updateOrgBillingOps } = await import('../../src/services/superAdmin/orgOpsService.js');
const { setUserPlanOps } = await import('../../src/services/superAdmin/userPlanOpsService.js');
const { sanitizeOrgPolicies, resolveUpdatedOrgPolicies } = await import('../../src/services/orgService.js');

const ORG = 'org-1';
const savedEnv = { ...process.env };
let sent;

beforeEach(() => {
    jest.clearAllMocks();
    process.env.OPS_NOTIFIER_FORCE_TEST = '1';
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.ADMIN_ALERT_FROM_EMAIL = 'SRA <hello@sra.example>';
    sent = [];
    global.fetch = jest.fn(async (url, init) => {
        sent.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
        return { ok: true, status: 200 };
    });
});

afterEach(() => {
    process.env = { ...savedEnv };
});

const orgRow = (policies = {}, billing = {}) => ({
    id: ORG, slug: 'acme', policies,
    billing: { onboardingStatus: 'NEEDS_SETUP', opsContactEmail: null, intakeJson: null, status: 'TRIALING', dodoSubscriptionId: null, ...billing }
});
const billingRow = (extra = {}) => ({
    organizationId: ORG, planTier: 'ORGANIZATION', status: 'MANUAL', seatLimit: 25, billingCycle: 'annual',
    dedicatedServerRegion: null, onboardingStatus: 'ACTIVE', opsContactEmail: null, ...extra
});

describe('sendCustomerEmail', () => {
    it('does nothing in tests unless forced, without a key, or without an address', async () => {
        delete process.env.OPS_NOTIFIER_FORCE_TEST;
        expect(await sendCustomerEmail({ to: 'a@b.co', subject: 's', text: 't' })).toEqual({ sent: false, reason: 'test' });
        process.env.OPS_NOTIFIER_FORCE_TEST = '1';
        expect(await sendCustomerEmail({ to: '', subject: 's', text: 't' })).toEqual({ sent: false, reason: 'no_recipient' });
        expect(await sendCustomerEmail({ to: 'nope', subject: 's', text: 't' })).toEqual({ sent: false, reason: 'no_recipient' });
        delete process.env.RESEND_API_KEY;
        expect(await sendCustomerEmail({ to: 'a@b.co', subject: 's', text: 't' })).toEqual({ sent: false, reason: 'not_configured' });
        expect(sent).toHaveLength(0);
    });

    it('sends through Resend to one recipient, with replies going to support', async () => {
        const out = await sendCustomerEmail({ to: ' buyer@example.com ', subject: 'Hello', text: 'Body' });
        expect(out).toEqual({ sent: true });
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({ url: 'https://api.resend.com/emails', auth: 'Bearer re_test_key' });
        expect(sent[0].body).toMatchObject({ to: ['buyer@example.com'], subject: 'Hello', text: 'Body', reply_to: 'aniketsahaworkspace@gmail.com' });
    });

    it('reports a provider refusal or a network failure instead of throwing', async () => {
        global.fetch = jest.fn(async () => ({ ok: false, status: 422 }));
        expect(await sendCustomerEmail({ to: 'a@b.co', subject: 's', text: 't' })).toEqual({ sent: false, reason: 'provider_error' });
        global.fetch = jest.fn(async () => { throw new Error('socket hang up'); });
        expect(await sendCustomerEmail({ to: 'a@b.co', subject: 's', text: 't' })).toEqual({ sent: false, reason: 'provider_error' });
    });
});

describe('setUpByHandEmail', () => {
    it('says what an organization got and whether its server is ready, with no price anywhere', () => {
        const waiting = setUpByHandEmail({ kind: 'org', orgSlug: 'acme', people: 25, billingCycle: 'annual', serverRegion: 'EU', serverReady: false });
        expect(waiting.subject).toBe('Your SRA Organization workspace is set up');
        expect(waiting.text).toContain('People: 25');
        expect(waiting.text).toContain('Dedicated indexing server: EU, our team is setting it up');
        expect(waiting.text).toContain('/org/acme');
        expect(waiting.text).not.toMatch(/\$|USD|price|invoice/i);
        expect(setUpByHandEmail({ kind: 'org', orgSlug: 'acme', serverRegion: 'EU', serverReady: true }).text).toContain('Dedicated indexing server: EU, set up');
        expect(setUpByHandEmail({ kind: 'org', orgSlug: 'acme' }).text).not.toContain('Dedicated');
    });

    it('says what a Team plan got and when it ends, or that it does not', () => {
        const dated = setUpByHandEmail({ kind: 'team', extraSeats: 3, paidThrough: new Date('2027-03-31T23:59:59Z') });
        expect(dated.text).toContain('People who write and edit: 8');
        expect(dated.text).toContain('Paid through: 31 March 2027');
        expect(setUpByHandEmail({ kind: 'team', extraSeats: 0 }).text).toContain('Your plan has no end date.');
    });
});

describe('switching an organization to hand-managed starts its yearly review clock', () => {
    const run = async (billing, patch) => {
        mockPrisma.organization.findUnique.mockResolvedValue(orgRow({}, billing));
        mockPrisma.organizationBilling.upsert.mockResolvedValue(billingRow());
        await updateOrgBillingOps({ orgId: ORG, patch, actorUserId: 'admin-1', db: mockPrisma });
        return mockPrisma.organizationBilling.upsert.mock.calls[0][0];
    };

    it('stamps activatedAt on the switch to MANUAL when it was empty, even with onboarding already active', async () => {
        const call = await run({ status: 'CANCELED', onboardingStatus: 'ACTIVE', activatedAt: null }, { status: 'MANUAL' });
        expect(call.update.activatedAt).toBeInstanceOf(Date);
        expect(call.update.activatedAt.getTime()).toBeGreaterThan(Date.now() - 5000);
    });

    it('stamps it for an organization with no billing row too, which the upsert creates as MANUAL', async () => {
        mockPrisma.organization.findUnique.mockResolvedValue({ id: ORG, slug: 'acme', policies: {}, billing: null });
        mockPrisma.organizationBilling.upsert.mockResolvedValue(billingRow());
        await updateOrgBillingOps({ orgId: ORG, patch: { opsNotes: 'invoice 5' }, actorUserId: 'admin-1', db: mockPrisma });
        const call = mockPrisma.organizationBilling.upsert.mock.calls[0][0];
        expect(call.create.status).toBe('MANUAL');
        expect(call.create.activatedAt).toBeInstanceOf(Date);
        mockPrisma.organizationBilling.upsert.mockClear();

        // A row that exists and is not MANUAL stays as it is when the patch carries no status.
        const untouched = await run({ status: 'ACTIVE', onboardingStatus: 'ACTIVE', activatedAt: null }, { seatLimit: 30 });
        expect(untouched.update).not.toHaveProperty('activatedAt');
    });

    it('keeps an existing activatedAt, and does not restamp an organization that is already MANUAL', async () => {
        const kept = await run({ status: 'ACTIVE', onboardingStatus: 'ACTIVE', activatedAt: new Date('2026-01-01') }, { status: 'MANUAL' });
        expect(kept.update).not.toHaveProperty('activatedAt');
        mockPrisma.organizationBilling.upsert.mockClear();
        const already = await run({ status: 'MANUAL', onboardingStatus: 'ACTIVE', activatedAt: null }, { status: 'MANUAL', seatLimit: 30 });
        expect(already.update).not.toHaveProperty('activatedAt');
    });
});

describe('the server-ready mark on an organization', () => {
    it('is set by ops, keeps every other embeddings setting, and shows as serverMarkedReady', async () => {
        const policies = { region: 'US', embeddings: { mode: 'zero_third_party_tei', provisioningStatus: 'PENDING_DEDICATED_TEI', opsManagedTeiUrl: null } };
        mockPrisma.organization.findUnique.mockResolvedValue(orgRow(policies));
        mockPrisma.organizationBilling.upsert.mockResolvedValue(billingRow({ dedicatedServerRegion: 'EU' }));
        const out = await updateOrgBillingOps({ orgId: ORG, patch: { dedicatedServerRegion: 'EU', dedicatedServerReady: true }, actorUserId: 'admin-1', db: mockPrisma });
        const written = mockPrisma.organization.update.mock.calls[0][0].data.policies;
        expect(written.region).toBe('US');
        expect(written.embeddings).toMatchObject({ mode: 'zero_third_party_tei', provisioningStatus: 'PENDING_DEDICATED_TEI' });
        expect(new Date(written.embeddings.serverReadyAt).getTime()).toBeGreaterThan(Date.now() - 5000);
        expect(out.serverMarkedReady).toBe(true);
    });

    it('is removed when ops untick it, and left alone when nothing changes', async () => {
        const marked = { embeddings: { mode: 'lexical_only', serverReadyAt: '2026-12-01T00:00:00.000Z' } };
        mockPrisma.organization.findUnique.mockResolvedValue(orgRow(marked));
        mockPrisma.organizationBilling.upsert.mockResolvedValue(billingRow());
        const off = await updateOrgBillingOps({ orgId: ORG, patch: { dedicatedServerReady: false }, actorUserId: 'admin-1', db: mockPrisma });
        expect(mockPrisma.organization.update.mock.calls[0][0].data.policies.embeddings).toEqual({ mode: 'lexical_only' });
        expect(off.serverMarkedReady).toBe(false);

        mockPrisma.organization.update.mockClear();
        const same = await updateOrgBillingOps({ orgId: ORG, patch: { dedicatedServerReady: true }, actorUserId: 'admin-1', db: mockPrisma });
        expect(mockPrisma.organization.update).not.toHaveBeenCalled();
        expect(same.serverMarkedReady).toBe(true);

        const untouched = await updateOrgBillingOps({ orgId: ORG, patch: { seatLimit: 30 }, actorUserId: 'admin-1', db: mockPrisma });
        expect(mockPrisma.organization.update).not.toHaveBeenCalled();
        expect(untouched.serverMarkedReady).toBe(true);
    });

    it('reaches the owner in their policies, survives the owner saving settings, and cannot be set by the owner', async () => {
        const stored = { embeddings: { mode: 'lexical_only', provisioningStatus: 'PENDING_DEDICATED_TEI', serverReadyAt: '2026-12-01T00:00:00.000Z', encryptedTeiToken: 'secret' } };
        const shown = sanitizeOrgPolicies(stored);
        expect(shown.embeddings.serverReadyAt).toBe('2026-12-01T00:00:00.000Z');
        expect(JSON.stringify(shown)).not.toContain('secret');

        const { mergedPolicies } = await resolveUpdatedOrgPolicies(stored, { embeddings: { mode: 'platform_hybrid', serverReadyAt: '1999-01-01T00:00:00.000Z' } });
        expect(mergedPolicies.embeddings.serverReadyAt).toBe('2026-12-01T00:00:00.000Z');

        const { mergedPolicies: fromNothing } = await resolveUpdatedOrgPolicies({ embeddings: { mode: 'lexical_only' } }, { embeddings: { serverReadyAt: '2026-12-02T00:00:00.000Z' } });
        expect(fromNothing.embeddings.serverReadyAt).toBeUndefined();
    });
});

describe('the work-started mark on an organization (setup fee refund rule)', () => {
    it('is set by ops with a time, keeps the ready mark and every other setting, and is kept when ticked again', async () => {
        const policies = { embeddings: { mode: 'zero_third_party_tei', serverReadyAt: '2026-12-01T00:00:00.000Z' } };
        mockPrisma.organization.findUnique.mockResolvedValue(orgRow(policies));
        mockPrisma.organizationBilling.upsert.mockResolvedValue(billingRow());
        await updateOrgBillingOps({ orgId: ORG, patch: { dedicatedServerWorkStarted: true }, actorUserId: 'admin-1', db: mockPrisma });
        const written = mockPrisma.organization.update.mock.calls[0][0].data.policies.embeddings;
        expect(new Date(written.serverWorkStartedAt).getTime()).toBeGreaterThan(Date.now() - 5000);
        expect(written).toMatchObject({ mode: 'zero_third_party_tei', serverReadyAt: '2026-12-01T00:00:00.000Z' });

        mockPrisma.organization.update.mockClear();
        mockPrisma.organization.findUnique.mockResolvedValue(orgRow({ embeddings: { mode: 'lexical_only', serverWorkStartedAt: '2026-12-02T00:00:00.000Z' } }));
        await updateOrgBillingOps({ orgId: ORG, patch: { dedicatedServerWorkStarted: true }, actorUserId: 'admin-1', db: mockPrisma });
        expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    });

    it('is removed when ops untick it', async () => {
        mockPrisma.organization.findUnique.mockResolvedValue(orgRow({ embeddings: { mode: 'lexical_only', serverWorkStartedAt: '2026-12-02T00:00:00.000Z' } }));
        mockPrisma.organizationBilling.upsert.mockResolvedValue(billingRow());
        await updateOrgBillingOps({ orgId: ORG, patch: { dedicatedServerWorkStarted: false }, actorUserId: 'admin-1', db: mockPrisma });
        expect(mockPrisma.organization.update.mock.calls[0][0].data.policies.embeddings).toEqual({ mode: 'lexical_only' });
    });

    it('survives the owner saving settings and cannot be set or cleared by the owner', async () => {
        const stored = { embeddings: { mode: 'lexical_only', serverWorkStartedAt: '2026-12-02T00:00:00.000Z' } };
        expect(sanitizeOrgPolicies(stored).embeddings.serverWorkStartedAt).toBe('2026-12-02T00:00:00.000Z');
        const { mergedPolicies } = await resolveUpdatedOrgPolicies(stored, { embeddings: { mode: 'platform_hybrid', serverWorkStartedAt: null } });
        expect(mergedPolicies.embeddings.serverWorkStartedAt).toBe('2026-12-02T00:00:00.000Z');
        const { mergedPolicies: fromNothing } = await resolveUpdatedOrgPolicies({ embeddings: { mode: 'lexical_only' } }, { embeddings: { serverWorkStartedAt: '2026-12-03T00:00:00.000Z' } });
        expect(fromNothing.embeddings.serverWorkStartedAt).toBeUndefined();
    });
});

describe('the confirmation email when ops set a plan up by hand', () => {
    it('is sent to the address ops typed, and only then, for an organization', async () => {
        mockPrisma.organization.findUnique.mockResolvedValue(orgRow({}));
        mockPrisma.organizationBilling.upsert.mockResolvedValue(billingRow({ dedicatedServerRegion: 'US' }));

        const quiet = await updateOrgBillingOps({ orgId: ORG, patch: { seatLimit: 25 }, actorUserId: 'admin-1', db: mockPrisma });
        expect(sent).toHaveLength(0);
        expect(quiet.confirmation).toBeUndefined();

        const out = await updateOrgBillingOps({
            orgId: ORG, patch: { seatLimit: 25, dedicatedServerRegion: 'US', dedicatedServerReady: true, confirmationEmail: 'buyer@acme.test' },
            actorUserId: 'admin-1', db: mockPrisma
        });
        expect(sent).toHaveLength(1);
        expect(sent[0].body.to).toEqual(['buyer@acme.test']);
        expect(sent[0].body.text).toContain('Dedicated indexing server: US, set up');
        expect(out.confirmation).toEqual({ sent: true });
    });

    it('says why it was not sent when email is not set up, without failing the plan change', async () => {
        delete process.env.RESEND_API_KEY;
        mockPrisma.organization.findUnique.mockResolvedValue(orgRow({}));
        mockPrisma.organizationBilling.upsert.mockResolvedValue(billingRow());
        const out = await updateOrgBillingOps({ orgId: ORG, patch: { confirmationEmail: 'buyer@acme.test' }, actorUserId: 'admin-1', db: mockPrisma });
        expect(out.confirmation).toEqual({ sent: false, reason: 'not_configured' });
        expect(out.billing.status).toBe('MANUAL');
    });

    it('is sent for a Team plan only when ticked, and never leaks the address back in the result', async () => {
        mockPrisma.user.findUnique.mockResolvedValue({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, teamExtraSeats: 0, deletedAt: null });
        mockPrisma.user.update.mockResolvedValue({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date('2027-03-31T23:59:59Z') });

        const quiet = await setUserPlanOps({ email: 'Buyer@Acme.test', plan: 'TEAM', planPeriodEnd: '2027-03-31T23:59:59Z', teamExtraSeats: 2, actorUserId: 'admin-1', db: mockPrisma });
        expect(sent).toHaveLength(0);
        expect(quiet.confirmation).toBeUndefined();

        const out = await setUserPlanOps({ email: 'Buyer@Acme.test', plan: 'TEAM', planPeriodEnd: '2027-03-31T23:59:59Z', teamExtraSeats: 2, notifyCustomer: true, actorUserId: 'admin-1', db: mockPrisma });
        expect(sent).toHaveLength(1);
        expect(sent[0].body.to).toEqual(['buyer@acme.test']);
        expect(sent[0].body.text).toContain('People who write and edit: 7');
        expect(out.confirmation).toEqual({ sent: true });
        expect(JSON.stringify(out)).not.toContain('acme.test');
    });

    it('is not sent for a plan that is not Team', async () => {
        mockPrisma.user.findUnique.mockResolvedValue({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, planSubscriptionId: null, teamExtraSeats: 0, deletedAt: null });
        mockPrisma.user.update.mockResolvedValue({ id: 'u1', plan: 'PRO', planPeriodEnd: null });
        const out = await setUserPlanOps({ email: 'a@b.co', plan: 'PRO', notifyCustomer: true, actorUserId: 'admin-1', db: mockPrisma });
        expect(sent).toHaveLength(0);
        expect(out.confirmation).toBeUndefined();
    });
});
