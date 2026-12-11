import { jest } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const mockPrisma = {
    organization: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn()
    },
    organizationBilling: {
        upsert: jest.fn()
    },
    organizationInvite: {
        create: jest.fn()
    },
    user: {
        findUnique: jest.fn(),
        update: jest.fn()
    },
    auditLog: {
        create: jest.fn().mockResolvedValue({})
    }
};

jest.unstable_mockModule('node:dns/promises', () => ({
    default: {
        lookup: jest.fn(async (hostname) => (
            hostname.includes('169.254') ? [{ address: '169.254.169.254', family: 4 }] : [{ address: '93.184.216.34', family: 4 }]
        ))
    }
}));
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
    authenticate: (req, _res, next) => {
        req.user = { userId: req.headers['x-user-id'] || 'admin-1', email: 'ops@sra.test', authMethod: 'session' };
        next();
    },
    requireScope: () => (_req, _res, next) => next()
}));
jest.unstable_mockModule('../../src/middleware/superAdminMiddleware.js', () => ({
    noStoreHeaders: (_req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    },
    requireSuperAdmin: (minRole = 'VIEWER') => (req, _res, next) => {
        const held = req.headers['x-admin-role'] || 'VIEWER';
        if (minRole === 'FULL_ADMIN' && held !== 'FULL_ADMIN') {
            const err = new Error('FULL_ADMIN role required');
            err.statusCode = 403;
            return next(err);
        }
        req.platformAdmin = { role: held };
        return next();
    }
}));

const {
    listOrgOnboardingOps,
    updateOrgBillingOps,
    provisionOrgTeiOps,
    createOrgSetupInviteOps
} = await import('../../src/services/superAdmin/orgOpsService.js');
const { getVercelOverview } = await import('../../src/services/superAdmin/vercelService.js');
const { getGithubOverview } = await import('../../src/services/superAdmin/githubService.js');
const adminRoutes = (await import('../../src/routes/adminRoutes.js')).default;

const app = express();
app.use(express.json());
app.use('/api/v1/admin', adminRoutes);
app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ message: err.message, code: err.code }));

describe('Super Admin Zero-Content Organization Onboarding Ops', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockPrisma.auditLog.create.mockResolvedValue({});
    });

    it('returns strict zero-content readiness metadata without emails, org names, or document text', async () => {
        mockPrisma.organization.findMany.mockResolvedValue([
            {
                id: '11111111-1111-4111-8111-111111111111',
                slug: 'acme-bio',
                createdAt: new Date('2026-12-08T10:00:00Z'),
                updatedAt: new Date('2026-12-09T01:00:00Z'),
                policies: { embeddings: { mode: 'lexical_only', provisioningStatus: 'PENDING_DEDICATED_TEI' } },
                billing: {
                    planTier: 'ORGANIZATION',
                    status: 'ACTIVE',
                    billingCycle: 'monthly',
                    seatLimit: 25,
                    currentPeriodEnd: null,
                    onboardingStatus: 'NEEDS_SETUP',
                    opsNotes: 'Awaiting TEI provisioning',
                    updatedAt: new Date('2026-12-09T01:00:00Z')
                },
                _count: { members: 3, invites: 2, providerKeys: 0, teams: 1, projects: 2 }
            }
        ]);

        const overview = await listOrgOnboardingOps({ db: mockPrisma });
        expect(overview.summary).toEqual({
            total: 1,
            needsSetup: 1,
            inProgress: 0,
            paidActive: 1,
            pastDue: 0,
            noProviderKeys: 1
        });

        const selectArg = mockPrisma.organization.findMany.mock.calls[0][0].select;
        expect(selectArg.name).toBeUndefined();
        expect(selectArg.owner).toBeUndefined();
        expect(selectArg.analyses).toBeUndefined();
        expect(overview.organizations[0]).toMatchObject({
            slug: 'acme-bio',
            billing: { planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 25, onboardingStatus: 'NEEDS_SETUP' },
            readiness: { hasProviderKey: false, membersCount: 3, invitesCount: 2 }
        });
    });

    it('blocks private/SSRF TEI URLs and saves validated HTTPS managed TEI URLs', async () => {
        mockPrisma.organization.findUnique.mockResolvedValue({
            id: '11111111-1111-4111-8111-111111111111',
            slug: 'acme-bio',
            policies: { embeddings: { mode: 'lexical_only', provisioningStatus: 'PENDING_DEDICATED_TEI' } }
        });

        await expect(
            provisionOrgTeiOps({
                orgId: '11111111-1111-4111-8111-111111111111',
                opsManagedTeiUrl: 'http://169.254.169.254/latest/meta-data',
                actorUserId: 'admin-1',
                db: mockPrisma
            })
        ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_TEI_URL' });

        mockPrisma.organization.update.mockResolvedValue({});
        const provisioned = await provisionOrgTeiOps({
            orgId: '11111111-1111-4111-8111-111111111111',
            opsManagedTeiUrl: 'https://tei.acme-bio.example.com',
            actorUserId: 'admin-1',
            db: mockPrisma
        });
        expect(provisioned.readiness.hasOpsManagedTei).toBe(true);
        expect(provisioned.readiness.provisioningStatus).toBe('ACTIVE');
    });

    it('creates hashed 48h ADMIN setup invite links and gates admin mutations to FULL_ADMIN', async () => {
        const orgId = '11111111-1111-4111-8111-111111111111';
        mockPrisma.organization.findUnique.mockResolvedValue({ id: orgId, slug: 'acme-bio', ownerId: 'owner-1' });
        mockPrisma.organizationInvite.create.mockResolvedValue({
            id: 'inv-1',
            role: 'ADMIN',
            expiresAt: new Date(Date.now() + 48 * 3600 * 1000)
        });

        const invite = await createOrgSetupInviteOps({
            orgId,
            email: 'admin@acme-bio.com',
            actorUserId: 'admin-1',
            db: mockPrisma
        });
        expect(invite.role).toBe('ADMIN');
        expect(invite.inviteUrl).toContain('/org/invite#');

        mockPrisma.organization.findMany.mockResolvedValue([]);
        const viewerRead = await request(app).get('/api/v1/admin/orgs').set('x-admin-role', 'VIEWER');
        expect(viewerRead.status).toBe(200);

        const viewerMutate = await request(app)
            .patch(`/api/v1/admin/orgs/${orgId}/billing`)
            .set('x-admin-role', 'VIEWER')
            .send({ planTier: 'ENTERPRISE' });
        expect(viewerMutate.status).toBe(403);

        mockPrisma.organizationBilling.upsert.mockResolvedValue({
            organizationId: orgId,
            planTier: 'ENTERPRISE',
            status: 'MANUAL',
            seatLimit: 50,
            onboardingStatus: 'ACTIVE'
        });
        const fullAdminMutate = await request(app)
            .patch(`/api/v1/admin/orgs/${orgId}/billing`)
            .set('x-admin-role', 'FULL_ADMIN')
            .send({ planTier: 'ENTERPRISE', status: 'MANUAL', seatLimit: 50, onboardingStatus: 'ACTIVE' });
        expect(fullAdminMutate.status).toBe(200);
        expect(fullAdminMutate.body.data.billing.seatLimit).toBe(50);
    });

    it('updates org billing tier/seats/notes via updateOrgBillingOps', async () => {
        const orgId = '11111111-1111-4111-8111-111111111111';
        mockPrisma.organization.findUnique.mockResolvedValue({ id: orgId, slug: 'acme-bio' });
        mockPrisma.organizationBilling.upsert.mockResolvedValue({
            organizationId: orgId,
            planTier: 'ORGANIZATION',
            status: 'ACTIVE',
            seatLimit: 30,
            onboardingStatus: 'ACTIVE',
            opsNotes: 'Onboarding verified'
        });

        const res = await updateOrgBillingOps({
            orgId,
            patch: { planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 30, onboardingStatus: 'ACTIVE', opsNotes: 'Onboarding verified' },
            actorUserId: 'admin-1',
            db: mockPrisma
        });
        expect(res.billing.seatLimit).toBe(30);
    });

    it('sets up a customer by hand: records the server region, and rejects an unknown one', async () => {
        const orgId = '11111111-1111-4111-8111-111111111111';
        mockPrisma.organization.findUnique.mockResolvedValue({ id: orgId, slug: 'acme-bio', billing: null });
        mockPrisma.organizationBilling.upsert.mockResolvedValue({ organizationId: orgId, planTier: 'ORGANIZATION', status: 'MANUAL', seatLimit: 400, dedicatedServerRegion: 'EU', onboardingStatus: 'IN_PROGRESS' });
        const out = await updateOrgBillingOps({
            orgId,
            patch: { planTier: 'ORGANIZATION', status: 'MANUAL', seatLimit: 400, dedicatedServerRegion: 'eu', billingCycle: 'annual', onboardingStatus: 'IN_PROGRESS', opsNotes: 'Invoice 114, $9,120/yr' },
            actorUserId: 'admin-1',
            db: mockPrisma
        });
        const call = mockPrisma.organizationBilling.upsert.mock.calls.at(-1)[0];
        expect(call.update).toMatchObject({ status: 'MANUAL', seatLimit: 400, dedicatedServerRegion: 'EU', opsNotes: 'Invoice 114, $9,120/yr' });
        expect(call.create.dedicatedServerRegion).toBe('EU');
        expect(out.warning).toBeUndefined();
        expect(mockPrisma.auditLog.create.mock.calls.at(-1)[0].data.metadata).toMatchObject({ dedicatedServerRegion: 'EU' });

        await expect(updateOrgBillingOps({ orgId, patch: { dedicatedServerRegion: 'MOON' }, actorUserId: 'admin-1', db: mockPrisma }))
            .rejects.toMatchObject({ statusCode: 400 });
        const clear = await request(app).patch(`/api/v1/admin/orgs/${orgId}/billing`).set('x-admin-role', 'FULL_ADMIN').send({ dedicatedServerRegion: null });
        expect(clear.status).toBe(200);
        const bad = await request(app).patch(`/api/v1/admin/orgs/${orgId}/billing`).set('x-admin-role', 'FULL_ADMIN').send({ dedicatedServerRegion: 'MOON' });
        expect(bad.status).toBe(400);
    });

    it('the admin route accepts what the Set up customer form sends (a server not yet set up is IN_PROGRESS)', async () => {
        const orgId = '11111111-1111-4111-8111-111111111111';
        mockPrisma.organization.findUnique.mockResolvedValue({ id: orgId, slug: 'acme-bio', billing: null });
        mockPrisma.organizationBilling.upsert.mockResolvedValue({ organizationId: orgId, planTier: 'ORGANIZATION', status: 'MANUAL', seatLimit: 400, dedicatedServerRegion: 'EU', onboardingStatus: 'IN_PROGRESS' });
        const formBody = { planTier: 'ORGANIZATION', status: 'MANUAL', seatLimit: 400, billingCycle: 'annual', dedicatedServerRegion: 'EU', onboardingStatus: 'IN_PROGRESS', opsNotes: 'Invoice 114' };
        const ok = await request(app).patch(`/api/v1/admin/orgs/${orgId}/billing`).set('x-admin-role', 'FULL_ADMIN').send(formBody);
        expect(ok.status).toBe(200);
        expect(mockPrisma.organizationBilling.upsert.mock.calls.at(-1)[0].update.onboardingStatus).toBe('IN_PROGRESS');
        const bad = await request(app).patch(`/api/v1/admin/orgs/${orgId}/billing`).set('x-admin-role', 'FULL_ADMIN').send({ onboardingStatus: 'DONE' });
        expect(bad.status).toBe(400);
    });

    it('keeps the agreed note for an organization in the audit trail, so the next edit cannot erase it', async () => {
        const orgId = '11111111-1111-4111-8111-111111111111';
        mockPrisma.organization.findUnique.mockResolvedValue({ id: orgId, slug: 'acme-bio', billing: null });
        mockPrisma.organizationBilling.upsert.mockResolvedValue({ organizationId: orgId, planTier: 'ORGANIZATION', status: 'MANUAL', seatLimit: 40, onboardingStatus: 'ACTIVE' });
        await updateOrgBillingOps({ orgId, patch: { status: 'MANUAL', opsNotes: `  Invoice 114, $9,120 a year ${'x'.repeat(400)}` }, actorUserId: 'admin-1', db: mockPrisma });
        const note = mockPrisma.auditLog.create.mock.calls.at(-1)[0].data.metadata.note;
        expect(note.startsWith('Invoice 114, $9,120 a year')).toBe(true);
        expect(note.length).toBeLessThanOrEqual(240);
        await updateOrgBillingOps({ orgId, patch: { seatLimit: 41 }, actorUserId: 'admin-1', db: mockPrisma });
        expect(mockPrisma.auditLog.create.mock.calls.at(-1)[0].data.metadata).not.toHaveProperty('note');
    });

    it('warns when a plan is set by hand on an organization that still has a live Dodo subscription', async () => {
        const orgId = '11111111-1111-4111-8111-111111111111';
        mockPrisma.organizationBilling.upsert.mockResolvedValue({ organizationId: orgId, planTier: 'ORGANIZATION', status: 'MANUAL', seatLimit: 40, onboardingStatus: 'ACTIVE' });
        mockPrisma.organization.findUnique.mockResolvedValue({ id: orgId, slug: 'acme-bio', billing: { status: 'ACTIVE', dodoSubscriptionId: 'sub_live_1', onboardingStatus: 'ACTIVE' } });
        const live = await updateOrgBillingOps({ orgId, patch: { status: 'MANUAL', seatLimit: 40 }, actorUserId: 'admin-1', db: mockPrisma });
        expect(live.warning).toMatch(/sub_live_1.*Cancel it in Dodo/);

        // No warning when the subscription is already gone, or when the status is not MANUAL.
        mockPrisma.organization.findUnique.mockResolvedValue({ id: orgId, slug: 'acme-bio', billing: { status: 'CANCELED', dodoSubscriptionId: 'sub_live_1', onboardingStatus: 'ACTIVE' } });
        expect((await updateOrgBillingOps({ orgId, patch: { status: 'MANUAL' }, actorUserId: 'admin-1', db: mockPrisma })).warning).toBeUndefined();
        mockPrisma.organization.findUnique.mockResolvedValue({ id: orgId, slug: 'acme-bio', billing: { status: 'ACTIVE', dodoSubscriptionId: 'sub_live_1', onboardingStatus: 'ACTIVE' } });
        mockPrisma.organizationBilling.upsert.mockResolvedValue({ organizationId: orgId, planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 40, onboardingStatus: 'ACTIVE' });
        expect((await updateOrgBillingOps({ orgId, patch: { seatLimit: 40 }, actorUserId: 'admin-1', db: mockPrisma })).warning).toBeUndefined();
    });

    it('lets ops extend a trial, rejects a bad date, and reads the trial end back in the list', async () => {
        const orgId = '11111111-1111-4111-8111-111111111111';
        mockPrisma.organization.findUnique.mockResolvedValue({ id: orgId, slug: 'acme-bio' });
        mockPrisma.organizationBilling.upsert.mockResolvedValue({ organizationId: orgId, planTier: 'TRIAL', status: 'TRIALING', seatLimit: 10, onboardingStatus: 'NEEDS_SETUP' });

        await updateOrgBillingOps({ orgId, patch: { trialEndsAt: '2026-12-31T23:59:59.000Z' }, actorUserId: 'admin-1', db: mockPrisma });
        expect(mockPrisma.organizationBilling.upsert.mock.calls.at(-1)[0].update.trialEndsAt).toEqual(new Date('2026-12-31T23:59:59.000Z'));

        await expect(updateOrgBillingOps({ orgId, patch: { trialEndsAt: 'not a date' }, actorUserId: 'admin-1', db: mockPrisma }))
            .rejects.toMatchObject({ statusCode: 400 });

        mockPrisma.organization.findMany.mockResolvedValue([{
            id: orgId, slug: 'acme-bio', createdAt: new Date('2026-12-08T10:00:00Z'), updatedAt: new Date('2026-12-09T01:00:00Z'), policies: {},
            billing: { planTier: 'TRIAL', status: 'TRIALING', billingCycle: null, seatLimit: 10, currentPeriodEnd: null, trialEndsAt: new Date('2026-12-15T10:00:00Z'), onboardingStatus: 'NEEDS_SETUP', opsNotes: null },
            _count: { members: 1, invites: 0, providerKeys: 0, teams: 0, projects: 0 }
        }]);
        const listed = await listOrgOnboardingOps({ db: mockPrisma });
        expect(mockPrisma.organization.findMany.mock.calls.at(-1)[0].select.billing.select.trialEndsAt).toBe(true);
        expect(listed.organizations[0].billing.trialEndsAt).toBe('2026-12-15T10:00:00.000Z');
    });

    it('PATCH /admin/users/plan needs FULL_ADMIN and a valid body, then sets the plan', async () => {
        mockPrisma.user.findUnique.mockResolvedValue({ id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, deletedAt: null });
        mockPrisma.user.update.mockResolvedValue({ id: 'u1', plan: 'TEAM', planPeriodEnd: new Date('2027-01-09T12:00:00Z') });

        const viewer = await request(app).patch('/api/v1/admin/users/plan').set('x-admin-role', 'VIEWER')
            .send({ email: 'buyer@example.com', plan: 'TEAM' });
        expect(viewer.status).toBe(403);

        const badBody = await request(app).patch('/api/v1/admin/users/plan').set('x-admin-role', 'FULL_ADMIN')
            .send({ email: 'not-an-email', plan: 'GOLD' });
        expect(badBody.status).toBeGreaterThanOrEqual(400);
        expect(mockPrisma.user.update).not.toHaveBeenCalled();

        const ok = await request(app).patch('/api/v1/admin/users/plan').set('x-admin-role', 'FULL_ADMIN')
            .send({ email: 'Buyer@Example.com', plan: 'TEAM', planPeriodEnd: '2027-01-09T12:00:00.000Z' });
        expect(ok.status).toBe(200);
        expect(ok.body.data).toMatchObject({ userId: 'u1', plan: 'TEAM' });
        expect(JSON.stringify(ok.body)).not.toContain('buyer@example.com');
    });

    it('caches Vercel & GitHub telemetry in Redis for 30s and bypasses cache when refresh=true', async () => {
        const origVercelToken = process.env.VERCEL_TOKEN;
        const origVercelBackend = process.env.VERCEL_BACKEND_PROJECT_ID;
        const origGithubToken = process.env.GITHUB_TOKEN;
        process.env.VERCEL_TOKEN = 'vtok_test';
        process.env.VERCEL_BACKEND_PROJECT_ID = 'prj_backend';
        process.env.GITHUB_TOKEN = 'gtok_test';

        const store = new Map();
        const redisMock = {
            get: jest.fn(async (k) => store.get(k) || null),
            set: jest.fn(async (k, v) => {
                store.set(k, v);
            })
        };
        const vercelFetch = jest.fn(async (url) => ({
            ok: true,
            status: 200,
            json: async () => (url.includes('/deployments') ? { deployments: [] } : { envs: [] })
        }));
        const githubFetch = jest.fn(async (url) => ({
            ok: true,
            status: 200,
            json: async () => {
                if (url.endsWith('/commits/main')) return { sha: 'abcdef1234567', commit: { message: 'ci', committer: { date: '2026-12-09T00:00:00Z' } } };
                if (url.includes('/actions/runs')) return { workflow_runs: [] };
                return [];
            }
        }));

        try {
            await getVercelOverview({ redisClient: redisMock, fetchImpl: vercelFetch });
            await getVercelOverview({ redisClient: redisMock, fetchImpl: vercelFetch });
            expect(vercelFetch).toHaveBeenCalledTimes(2); // populated on miss, served from cache on hit
            await getVercelOverview({ bypassCache: true, redisClient: redisMock, fetchImpl: vercelFetch });
            expect(vercelFetch).toHaveBeenCalledTimes(4);

            await getGithubOverview({ redisClient: redisMock, fetchImpl: githubFetch });
            await getGithubOverview({ redisClient: redisMock, fetchImpl: githubFetch });
            expect(githubFetch).toHaveBeenCalledTimes(3);
            await getGithubOverview({ bypassCache: true, redisClient: redisMock, fetchImpl: githubFetch });
            expect(githubFetch).toHaveBeenCalledTimes(6);
        } finally {
            process.env.VERCEL_TOKEN = origVercelToken;
            process.env.VERCEL_BACKEND_PROJECT_ID = origVercelBackend;
            process.env.GITHUB_TOKEN = origGithubToken;
        }
    });
});

describe('Super Admin refund check route', () => {
    const ORG = '11111111-1111-4111-8111-111111111111';

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('is for a full admin only, because it finds accounts by email and reads Dodo', async () => {
        const res = await request(app).post('/api/v1/admin/billing/refund-check').send({ kind: 'setup', orgId: ORG });
        expect(res.status).toBe(403);
        expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
    });

    it('lets a full admin ask whether the setup fee is still refundable, with no Dodo call', async () => {
        mockPrisma.organization.findUnique.mockResolvedValue({
            id: ORG, slug: 'acme', policies: { embeddings: { mode: 'lexical_only' } }, billing: { dedicatedServerRegion: 'EU' }
        });
        const res = await request(app).post('/api/v1/admin/billing/refund-check').set('x-admin-role', 'FULL_ADMIN').send({ kind: 'setup', orgId: ORG });
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ kind: 'setup', orgSlug: 'acme', eligible: true, workStarted: false });
    });

    it('says the setup fee is no longer refundable once work started', async () => {
        mockPrisma.organization.findUnique.mockResolvedValue({
            id: ORG, slug: 'acme', policies: { embeddings: { serverWorkStartedAt: '2026-12-05T00:00:00.000Z' } }, billing: { dedicatedServerRegion: 'EU' }
        });
        const res = await request(app).post('/api/v1/admin/billing/refund-check').set('x-admin-role', 'FULL_ADMIN').send({ kind: 'setup', orgId: ORG });
        expect(res.body.data).toMatchObject({ eligible: false, workStarted: true });
    });

    it('reports an organization with no paid subscription as a 409, not a guess', async () => {
        mockPrisma.organization.findUnique.mockResolvedValue({ slug: 'acme', billing: { dodoSubscriptionId: null } });
        const res = await request(app).post('/api/v1/admin/billing/refund-check').set('x-admin-role', 'FULL_ADMIN').send({ kind: 'plan', orgId: ORG });
        expect(res.status).toBe(409);
    });

    it('rejects a body without a kind, a bad email, or a bad organization id', async () => {
        for (const body of [{}, { kind: 'plan', email: 'nope' }, { kind: 'setup', orgId: 'not-a-uuid' }, { kind: 'refund' }]) {
            const res = await request(app).post('/api/v1/admin/billing/refund-check').set('x-admin-role', 'FULL_ADMIN').send(body);
            expect(res.status).toBe(400);
        }
    });

    it('accepts the work-started tick on the billing patch', async () => {
        mockPrisma.organization.findUnique.mockResolvedValue({ id: ORG, slug: 'acme', policies: {}, billing: null });
        mockPrisma.organizationBilling.upsert.mockResolvedValue({
            planTier: 'TRIAL', status: 'MANUAL', seatLimit: 10, onboardingStatus: 'ACTIVE', updatedAt: new Date()
        });
        mockPrisma.organization.update.mockResolvedValue({});
        const res = await request(app)
            .patch(`/api/v1/admin/orgs/${ORG}/billing`)
            .set('x-admin-role', 'FULL_ADMIN')
            .send({ dedicatedServerWorkStarted: true });
        expect(res.status).toBe(200);
        expect(mockPrisma.organization.update.mock.calls[0][0].data.policies.embeddings.serverWorkStartedAt).toBeTruthy();
    });
});
