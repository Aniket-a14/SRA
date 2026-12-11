import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockNotifyOps = jest.fn(async () => ({ sentWebhook: true, sentEmail: true }));
const mockNotifyActivated = jest.fn(async () => ({ sent: true }));
const mockAuditLog = jest.fn(async () => ({}));

const mockPrisma = {
    organization: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn()
    },
    organizationBilling: {
        upsert: jest.fn(),
        findUnique: jest.fn()
    },
    organizationInvite: {
        create: jest.fn(),
        count: jest.fn()
    },
    organizationMember: {
        count: jest.fn()
    },
    orgProviderKey: {
        count: jest.fn()
    },
    documentTemplate: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn()
    },
    team: {
        findMany: jest.fn(),
        create: jest.fn(),
        count: jest.fn()
    },
    auditLog: {
        create: jest.fn().mockResolvedValue({})
    },
    // The row lock the seat check runs under (SELECT ... FOR UPDATE on the organization).
    $queryRaw: jest.fn(async () => [{ ownerId: 'user-owner' }]),
    $transaction: jest.fn(async (opsOrFn) => {
        if (typeof opsOrFn === 'function') return opsOrFn(mockPrisma);
        return Promise.all(opsOrFn);
    })
};

jest.unstable_mockModule('node:dns/promises', () => ({
    default: {
        lookup: jest.fn(async (hostname) => (
            hostname.includes('internal') || hostname.includes('127.0')
                ? [{ address: '127.0.0.1', family: 4 }]
                : [{ address: '93.184.216.34', family: 4 }]
        ))
    }
}));

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/middleware/auditLogger.js', () => ({
    auditOrgAction: mockAuditLog,
    auditProjectAction: jest.fn(async () => ({})),
    logAuditEvent: jest.fn(async () => ({}))
}));
jest.unstable_mockModule('../../src/services/superAdmin/opsNotifier.js', () => ({
    notifyPlatformOps: mockNotifyOps,
    notifyCustomerOrgActivated: mockNotifyActivated
}));

const { orgOnboardingSchema } = await import('../../src/utils/validationSchemas.js');
const { createOrgInvite, getOrganization } = await import('../../src/services/orgService.js');
const { getOrgOnboardingState, submitOrgOnboarding, testOrgTeiConnection } = await import('../../src/services/orgOnboardingService.js');
const { updateOrgBillingOps } = await import('../../src/services/superAdmin/orgOpsService.js');

const baseOrg = {
    id: 'org-1',
    name: 'Acme Bio',
    slug: 'acme-bio',
    domain: 'acme-bio.com',
    ownerId: 'user-owner',
    policies: {
        defaultFormatId: 'ieee830',
        requireOrgProviderKeys: false,
        embeddings: { mode: 'lexical_only', provisioningStatus: 'PENDING_DEDICATED_TEI' }
    },
    members: [{ id: 'm1', userId: 'user-owner', role: 'OWNER' }]
};

const validOnboardingBody = {
    organizationName: 'Acme BioSystems',
    domain: 'acme-bio.com',
    opsContactEmail: 'platform@acme-bio.com',
    complianceProfile: 'GxP / 21 CFR Part 11',
    region: 'EU',
    idPrefix: 'URS',
    preferredProviders: ['GEMINI', 'CLAUDE'],
    requireOrgProviderKeys: true,
    indexingMode: 'zero_third_party_tei',
    needsDedicatedTei: true,
    networkNotes: 'EU VPC peering preferred',
    pinnedFormatIds: ['urs', 'frs', 'ds', 'rtm'],
    defaultFormatId: 'urs',
    defaultSuiteBlueprintId: 'gamp5-validation',
    restrictInvitesToDomain: true,
    watermarkExports: true,
    confidentialityLabel: 'CONFIDENTIAL - ACME BIO',
    ssoRequested: true,
    ipAllowlistNotes: '198.51.100.0/24',
    starterTeams: ['Validation QA', 'Regulatory Ops']
};

describe('Organization post-payment onboarding & SLA workflow', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockPrisma.organization.findFirst.mockResolvedValue(baseOrg);
        mockPrisma.organization.findUnique.mockResolvedValue(baseOrg);
        mockPrisma.documentTemplate.findMany.mockResolvedValue([
            { id: 'tpl-1', name: 'Company GAMP URS', slug: 'company-gamp-urs', category: 'URS', version: 1, specJson: { sections: [{ id: 's1' }] } }
        ]);
        mockPrisma.documentTemplate.count.mockResolvedValue(1);
        mockPrisma.orgProviderKey.count.mockResolvedValue(0);
        mockPrisma.team.count.mockResolvedValue(2);
        mockPrisma.team.findMany.mockResolvedValue([]);
        mockPrisma.team.create.mockImplementation(async ({ data }) => ({ id: `team-${data.slug}`, ...data }));
        mockPrisma.organization.update.mockResolvedValue({ ...baseOrg, name: 'Acme BioSystems' });
        mockPrisma.organizationBilling.upsert.mockImplementation(async ({ create }) => ({
            ...create,
            onboardingStatus: 'IN_PROGRESS',
            planTier: 'ORGANIZATION',
            status: 'ACTIVE',
            seatLimit: 25
        }));
    });

    it('forbids submitting raw API keys inside the onboarding payload', () => {
        const withKey = orgOnboardingSchema.safeParse({
            params: { id: 'acme-bio' },
            body: { ...validOnboardingBody, apiKey: 'AIzaSyFakeKeyValue' }
        });
        expect(withKey.success).toBe(false);
        expect(withKey.error.issues[0].message).toMatch(/API keys cannot be submitted during onboarding/i);

        const clean = orgOnboardingSchema.safeParse({
            params: { id: 'acme-bio' },
            body: validOnboardingBody
        });
        expect(clean.success).toBe(true);
    });

    it('for an organization we run by hand: submits onboarding, creates starter teams, records IN_PROGRESS with 48h SLA, and dispatches zero-secret ops summary', async () => {
        mockPrisma.organizationBilling.findUnique.mockResolvedValue({ status: 'MANUAL', onboardingStatus: 'NEEDS_SETUP', dedicatedServerRegion: null, opsContactEmail: null });
        const result = await submitOrgOnboarding('user-owner', 'acme-bio', validOnboardingBody);

        expect(result.onboardingStatus).toBe('IN_PROGRESS');
        expect(result.createdTeams).toHaveLength(2);
        expect(Date.parse(result.estimatedReadyAt) - Date.parse(result.intakeSubmittedAt)).toBe(48 * 60 * 60 * 1000);

        const upsertArgs = mockPrisma.organizationBilling.upsert.mock.calls[0][0];
        expect(upsertArgs.update.onboardingStatus).toBe('IN_PROGRESS');
        expect(upsertArgs.update.opsContactEmail).toBe('platform@acme-bio.com');
        expect(upsertArgs.update.intakeJson.preferredProviders).toEqual(['GEMINI', 'CLAUDE']);
        expect(upsertArgs.update.intakeJson.customTemplates).toHaveLength(1);

        expect(mockNotifyOps).toHaveBeenCalledWith(expect.objectContaining({
            eventType: 'ORG_ONBOARDING_SUBMITTED',
            fields: expect.objectContaining({
                orgSlug: 'acme-bio',
                setupContact: 'platform@acme-bio.com',
                preferredProviders: 'GEMINI, CLAUDE',
                needsDedicatedTei: true,
                ssoRequested: true
            })
        }));
    });

    describe('the region is no longer asked for, and a saved one is kept', () => {
        const noRegion = { organizationName: 'Acme BioSystems', complianceProfile: 'GxP / 21 CFR Part 11', idPrefix: 'URS', preferredProviders: ['GEMINI'], indexingMode: 'lexical_only', pinnedFormatIds: ['urs'], defaultFormatId: 'urs', starterTeams: [] };
        const paidRow = () => mockPrisma.organizationBilling.findUnique.mockResolvedValue({ status: 'ACTIVE', dodoSubscriptionId: 'sub_1', opsContactEmail: null });

        it('accepts a save with no region, and still accepts one from an older open page', () => {
            expect(orgOnboardingSchema.safeParse({ params: { id: 'acme-bio' }, body: noRegion }).success).toBe(true);
            expect(orgOnboardingSchema.safeParse({ params: { id: 'acme-bio' }, body: { ...noRegion, region: 'EU' } }).success).toBe(true);
            expect(orgOnboardingSchema.safeParse({ params: { id: 'acme-bio' }, body: { ...noRegion, region: 'MARS' } }).success).toBe(false);
        });

        it('keeps the region saved earlier when the save sends none, in the policies and the intake record', async () => {
            paidRow();
            mockPrisma.organization.findFirst.mockResolvedValue({ ...baseOrg, policies: { ...baseOrg.policies, region: 'INDIA' } });
            mockPrisma.organizationBilling.upsert.mockImplementation(async ({ update }) => ({ ...update, onboardingStatus: 'ACTIVE', planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 25, estimatedReadyAt: null }));
            await submitOrgOnboarding('user-owner', 'acme-bio', noRegion);
            expect(mockPrisma.organization.update.mock.calls[0][0].data.policies.region).toBe('INDIA');
            expect(mockPrisma.organizationBilling.upsert.mock.calls[0][0].update.intakeJson.region).toBe('INDIA');
        });

        it('still saves a region an older page sends', async () => {
            paidRow();
            mockPrisma.organizationBilling.upsert.mockImplementation(async ({ update }) => ({ ...update, onboardingStatus: 'ACTIVE', planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 25, estimatedReadyAt: null }));
            await submitOrgOnboarding('user-owner', 'acme-bio', { ...noRegion, region: 'EU' });
            expect(mockPrisma.organization.update.mock.calls[0][0].data.policies.region).toBe('EU');
        });

        it('an organization that never had one simply has none', async () => {
            paidRow();
            mockPrisma.organizationBilling.upsert.mockImplementation(async ({ update }) => ({ ...update, onboardingStatus: 'ACTIVE', planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 25, estimatedReadyAt: null }));
            await submitOrgOnboarding('user-owner', 'acme-bio', noRegion);
            expect(mockPrisma.organization.update.mock.calls[0][0].data.policies).not.toHaveProperty('region');
        });
    });

    describe('an organization that has paid only saves, it does not send a request', () => {
        const savedBody = {
            organizationName: 'Acme BioSystems',
            complianceProfile: 'GxP / 21 CFR Part 11',
            region: 'EU',
            idPrefix: 'URS',
            preferredProviders: ['GEMINI'],
            indexingMode: 'lexical_only',
            starterTeams: ['Validation QA']
        };
        const paid = (status = 'ACTIVE', extra = {}) =>
            mockPrisma.organizationBilling.findUnique.mockResolvedValue({ status, dodoSubscriptionId: 'sub_1', opsContactEmail: null, ...extra });

        it('applies the settings and teams now, asks for no contact email, and starts no 24-48h request', async () => {
            paid('ACTIVE');
            mockPrisma.organizationBilling.upsert.mockImplementation(async ({ update }) => ({ ...update, onboardingStatus: 'ACTIVE', planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 25, estimatedReadyAt: null }));
            const result = await submitOrgOnboarding('user-owner', 'acme-bio', savedBody);

            expect(result).toMatchObject({ saved: true, onboardingStatus: 'ACTIVE', intakeSubmittedAt: null, estimatedReadyAt: null });
            expect(result.createdTeams).toHaveLength(1);
            expect(mockPrisma.organization.update.mock.calls[0][0].data.policies).toMatchObject({ region: 'EU', preferredProviders: ['GEMINI'] });

            const { update } = mockPrisma.organizationBilling.upsert.mock.calls[0][0];
            expect(Object.keys(update)).toEqual(['intakeJson']);
            expect(update).not.toHaveProperty('onboardingStatus');
            expect(update).not.toHaveProperty('estimatedReadyAt');
            expect(mockNotifyOps).not.toHaveBeenCalled();
            expect(mockAuditLog).toHaveBeenCalledWith('user-owner', 'org-1', 'ORG_SETTINGS_SAVED', expect.any(Object));
        });

        it('leaves a dedicated server that is still being set up in progress', async () => {
            paid('ACTIVE');
            mockPrisma.organizationBilling.upsert.mockImplementation(async ({ update }) => ({ ...update, onboardingStatus: 'IN_PROGRESS', planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 25, estimatedReadyAt: new Date('2026-12-12T00:00:00Z') }));
            const result = await submitOrgOnboarding('user-owner', 'acme-bio', savedBody);
            expect(result.onboardingStatus).toBe('IN_PROGRESS');
            expect(result.estimatedReadyAt).toBe('2026-12-12T00:00:00.000Z');
            expect(mockPrisma.organizationBilling.upsert.mock.calls[0][0].update).not.toHaveProperty('onboardingStatus');
        });

        it('treats a past-due paid organization the same, and keeps a contact email only if one is given', async () => {
            paid('PAST_DUE');
            mockPrisma.organizationBilling.upsert.mockImplementation(async ({ update }) => ({ ...update, onboardingStatus: 'ACTIVE', status: 'PAST_DUE', planTier: 'ORGANIZATION', seatLimit: 25 }));
            await submitOrgOnboarding('user-owner', 'acme-bio', { ...savedBody, opsContactEmail: 'Ops@Acme-Bio.com' });
            expect(mockPrisma.organizationBilling.upsert.mock.calls[0][0].update).toEqual(expect.objectContaining({ opsContactEmail: 'ops@acme-bio.com' }));
        });

        it('still tells ops, with no deadline, when the owner asks us for something by hand', async () => {
            paid('ACTIVE');
            mockPrisma.organizationBilling.upsert.mockImplementation(async ({ update }) => ({ ...update, onboardingStatus: 'ACTIVE', planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 25 }));
            await submitOrgOnboarding('user-owner', 'acme-bio', { ...savedBody, customSetupNotes: 'Add our logo to every cover page' });
            expect(mockNotifyOps).toHaveBeenCalledTimes(1);
            expect(mockNotifyOps).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'ORG_SETTINGS_SAVED_WITH_NOTES', summary: expect.stringMatching(/No deadline/) }));
            expect(mockPrisma.organizationBilling.upsert.mock.calls[0][0].update).not.toHaveProperty('onboardingStatus');
        });

        it.each([
            ['custom indexing notes', { customIndexingNotes: 'Use our Qdrant cluster' }],
            ['the custom index mode', { indexingMode: 'custom' }],
            ['security approvals', { customSecurityApprovals: ['Security / AppSec sign-off required'] }],
            ['approval notes', { customApprovalNotes: 'Two approvers for IQ' }],
            ['provider notes', { otherProvidersNotes: 'We also use Mistral' }],
            ['prefix notes', { customPrefixNotes: 'Per-site prefixes' }]
        ])('pages ops when a paid org asks for something by hand through %s, with no contact address in the notice', async (_label, extra) => {
            paid('ACTIVE');
            mockPrisma.organizationBilling.upsert.mockImplementation(async ({ update }) => ({ ...update, onboardingStatus: 'ACTIVE', planTier: 'ORGANIZATION', status: 'ACTIVE', seatLimit: 25 }));
            await submitOrgOnboarding('user-owner', 'acme-bio', { ...savedBody, ...extra });
            expect(mockNotifyOps).toHaveBeenCalledWith(expect.objectContaining({
                eventType: 'ORG_SETTINGS_SAVED_WITH_NOTES',
                fields: expect.not.objectContaining({ setupContact: expect.anything() })
            }));
            expect(JSON.stringify(mockNotifyOps.mock.calls)).not.toMatch(/@/);
        });

        it('still sends a request (and needs the contact email) only for an organization we run by hand', async () => {
            for (const billing of [{ status: 'MANUAL', dodoSubscriptionId: null }, { status: 'MANUAL', dodoSubscriptionId: 'sub_1' }]) {
                mockPrisma.organizationBilling.findUnique.mockResolvedValue(billing);
                await expect(submitOrgOnboarding('user-owner', 'acme-bio', savedBody)).rejects.toMatchObject({ statusCode: 400, message: /contact email/ });
            }
            mockPrisma.organizationBilling.findUnique.mockResolvedValue({ status: 'MANUAL', dodoSubscriptionId: null, opsContactEmail: null });
            const result = await submitOrgOnboarding('user-owner', 'acme-bio', { ...savedBody, opsContactEmail: 'platform@acme-bio.com' });
            expect(result.onboardingStatus).toBe('IN_PROGRESS');
            expect(result.saved).toBe(false);
            expect(mockNotifyOps).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'ORG_ONBOARDING_SUBMITTED' }));
        });

        describe('a trial, cancelled or never-billed organization saves directly too', () => {
            it.each([
                ['no billing row yet', null],
                ['a trial', { status: 'TRIALING', dodoSubscriptionId: null, onboardingStatus: 'NEEDS_SETUP' }],
                ['a cancelled plan', { status: 'CANCELED', dodoSubscriptionId: 'sub_1', onboardingStatus: 'NEEDS_SETUP' }],
                ['an active plan with no subscription', { status: 'ACTIVE', dodoSubscriptionId: null, onboardingStatus: 'NEEDS_SETUP' }]
            ])('%s: applies the settings, needs no contact email, tells ops nothing and starts no clock', async (_label, billing) => {
                mockPrisma.organizationBilling.findUnique.mockResolvedValue(billing);
                mockPrisma.organizationBilling.upsert.mockImplementation(async ({ update, create }) => ({ ...(billing ? update : create), planTier: 'TRIAL', status: 'TRIALING', seatLimit: 10 }));
                const result = await submitOrgOnboarding('user-owner', 'acme-bio', savedBody);

                expect(result).toMatchObject({ saved: true, intakeSubmittedAt: null });
                expect(mockPrisma.organization.update.mock.calls[0][0].data.policies).toMatchObject({ region: 'EU' });
                expect(mockNotifyOps).not.toHaveBeenCalled();
                const { update, create } = mockPrisma.organizationBilling.upsert.mock.calls[0][0];
                expect(update).not.toHaveProperty('intakeSubmittedAt');
                expect(update).not.toHaveProperty('estimatedReadyAt');
                expect(create).not.toHaveProperty('intakeSubmittedAt');
                expect(create).not.toHaveProperty('estimatedReadyAt');
                expect(create.onboardingStatus).toBe('ACTIVE');
            });

            it('turns NEEDS_SETUP into ACTIVE on save, and leaves IN_PROGRESS and SUSPENDED as they are', async () => {
                const run = async (onboardingStatus) => {
                    mockPrisma.organizationBilling.findUnique.mockResolvedValue({ status: 'TRIALING', dodoSubscriptionId: null, onboardingStatus, dedicatedServerRegion: null });
                    mockPrisma.organizationBilling.upsert.mockClear();
                    mockPrisma.organizationBilling.upsert.mockImplementation(async ({ update }) => ({ ...update, planTier: 'TRIAL', status: 'TRIALING', seatLimit: 10 }));
                    await submitOrgOnboarding('user-owner', 'acme-bio', savedBody);
                    return mockPrisma.organizationBilling.upsert.mock.calls[0][0].update;
                };
                expect(await run('NEEDS_SETUP')).toMatchObject({ onboardingStatus: 'ACTIVE' });
                expect(await run('IN_PROGRESS')).not.toHaveProperty('onboardingStatus');
                expect(await run('ACTIVE')).not.toHaveProperty('onboardingStatus');
            });

            it('a suspended organization cannot change its setup, and nothing is written', async () => {
                mockPrisma.organizationBilling.findUnique.mockResolvedValue({ status: 'TRIALING', dodoSubscriptionId: null, onboardingStatus: 'SUSPENDED', dedicatedServerRegion: null });
                await expect(submitOrgOnboarding('user-owner', 'acme-bio', savedBody)).rejects.toMatchObject({ statusCode: 403, code: 'ORG_SUSPENDED' });
                expect(mockPrisma.organization.update).not.toHaveBeenCalled();
                expect(mockPrisma.organizationBilling.upsert).not.toHaveBeenCalled();
                expect(mockPrisma.team.create).not.toHaveBeenCalled();
            });

            it('still pages ops, with no deadline, for the old free dedicated-server request, but not when a server was bought', async () => {
                const body = { ...savedBody, needsDedicatedTei: true, indexingMode: 'zero_third_party_tei' };
                mockPrisma.organizationBilling.upsert.mockImplementation(async ({ update }) => ({ ...update, planTier: 'TRIAL', status: 'TRIALING', seatLimit: 10 }));

                mockPrisma.organizationBilling.findUnique.mockResolvedValue({ status: 'TRIALING', dodoSubscriptionId: null, onboardingStatus: 'NEEDS_SETUP', dedicatedServerRegion: null });
                await submitOrgOnboarding('user-owner', 'acme-bio', body);
                expect(mockNotifyOps).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'ORG_SETTINGS_SAVED_WITH_NOTES', summary: expect.stringMatching(/No deadline/) }));

                mockNotifyOps.mockClear();
                mockPrisma.organizationBilling.findUnique.mockResolvedValue({ status: 'ACTIVE', dodoSubscriptionId: 'sub_1', onboardingStatus: 'ACTIVE', dedicatedServerRegion: 'EU' });
                await submitOrgOnboarding('user-owner', 'acme-bio', body);
                expect(mockNotifyOps).not.toHaveBeenCalled();
            });
        });

        it('the schema accepts a save without a contact email but still rejects a malformed one', () => {
            expect(orgOnboardingSchema.safeParse({ params: { id: 'acme-bio' }, body: { ...validOnboardingBody, opsContactEmail: undefined } }).success).toBe(true);
            expect(orgOnboardingSchema.safeParse({ params: { id: 'acme-bio' }, body: { ...validOnboardingBody, opsContactEmail: 'nope' } }).success).toBe(false);
        });
    });

    it('enforces verified @domain restriction on invites when restrictInvitesToDomain is active', async () => {
        mockPrisma.organization.findFirst.mockResolvedValue({
            ...baseOrg,
            domain: 'acme-bio.com',
            policies: { security: { restrictInvitesToDomain: true } }
        });

        await expect(createOrgInvite('user-owner', 'acme-bio', { role: 'MEMBER', email: 'outsider@gmail.com' }))
            .rejects.toMatchObject({ statusCode: 400, code: 'INVITE_DOMAIN_RESTRICTED' });

        await expect(createOrgInvite('user-owner', 'acme-bio', { role: 'MEMBER', email: 'spoof@evilacme-bio.com' }))
            .rejects.toMatchObject({ statusCode: 400, code: 'INVITE_DOMAIN_RESTRICTED' });

        mockPrisma.organizationInvite.create.mockResolvedValue({
            id: 'inv-1', organizationId: 'org-1', email: 'alice@acme-bio.com', role: 'MEMBER', expiresAt: new Date()
        });
        const ok = await createOrgInvite('user-owner', 'acme-bio', { role: 'MEMBER', email: 'alice@acme-bio.com' });
        expect(ok.invite.email).toBe('alice@acme-bio.com');
    });

    describe('seats are enforced for every organization', () => {
        // `members`/`invites` are everyone; `viewerMembers`/`viewerInvites` are the read-only Auditors among them.
        const counts = (members, invites, viewerMembers = 0, viewerInvites = 0) => {
            mockPrisma.organizationMember.count.mockImplementation(async ({ where }) => (where?.role === 'AUDITOR' ? viewerMembers : members));
            mockPrisma.organizationInvite.count.mockImplementation(async ({ where }) => (where?.role === 'AUDITOR' ? viewerInvites : invites));
            mockPrisma.organizationInvite.create.mockResolvedValue({ id: 'inv-1', organizationId: 'org-1', email: 'a@acme-bio.com', role: 'MEMBER', expiresAt: new Date() });
        };
        const invite = (role = 'MEMBER') => createOrgInvite('user-owner', 'acme-bio', { role, email: 'a@acme-bio.com' });

        it('refuses the invite that would pass the people they bought', async () => {
            counts(2, 1);
            mockPrisma.organizationBilling.findUnique.mockResolvedValue({ seatLimit: 3 });
            await expect(invite()).rejects.toMatchObject({ statusCode: 403, code: 'SEAT_LIMIT_REACHED' });
            counts(2, 0);
            await expect(invite()).resolves.toBeTruthy();
        });

        it.each([
            ['trial', { seatLimit: 3, status: 'TRIALING', dodoSubscriptionId: null }],
            ['hand-managed', { seatLimit: 3, status: 'MANUAL', dodoSubscriptionId: null }],
            ['cancelled', { seatLimit: 3, status: 'CANCELED', dodoSubscriptionId: 'sub_1' }],
            ['paid', { seatLimit: 3, status: 'ACTIVE', dodoSubscriptionId: 'sub_1' }],
            ['past-due', { seatLimit: 3, status: 'PAST_DUE', dodoSubscriptionId: 'sub_1' }]
        ])('applies the limit to a %s organization', async (_label, billing) => {
            counts(2, 1);
            mockPrisma.organizationBilling.findUnique.mockResolvedValue(billing);
            await expect(invite()).rejects.toMatchObject({ code: 'SEAT_LIMIT_REACHED' });
        });

        it('counts an organization with no billing row as 20 people', async () => {
            mockPrisma.organizationBilling.findUnique.mockResolvedValue(null);
            counts(19, 0);
            await expect(invite()).resolves.toBeTruthy();
            counts(18, 2);
            await expect(invite()).rejects.toMatchObject({ code: 'SEAT_LIMIT_REACHED', statusCode: 403 });
        });
    });

    it('counts seats and creates the invite under a lock on the organization row, so two invites cannot take the last seat', async () => {
        mockPrisma.organizationBilling.findUnique.mockResolvedValue({ seatLimit: 10 });
        mockPrisma.organizationMember.count.mockResolvedValue(3);
        mockPrisma.organizationInvite.count.mockResolvedValue(0);
        mockPrisma.organizationInvite.create.mockResolvedValue({ id: 'inv-1', organizationId: 'org-1', email: 'a@acme-bio.com', role: 'MEMBER', expiresAt: new Date() });
        mockPrisma.$queryRaw.mockClear();
        await createOrgInvite('user-owner', 'acme-bio', { role: 'MEMBER', email: 'a@acme-bio.com' });

        const lock = mockPrisma.$queryRaw.mock.calls.at(-1);
        expect(lock[0].join('?')).toMatch(/FOR UPDATE/);
        const lockedAt = mockPrisma.$queryRaw.mock.invocationCallOrder.at(-1);
        expect(lockedAt).toBeLessThan(mockPrisma.organizationMember.count.mock.invocationCallOrder[0]);
        expect(lockedAt).toBeLessThan(mockPrisma.organizationInvite.create.mock.invocationCallOrder[0]);
    });

    describe('read-only Auditors are free viewers', () => {
        const counts = (members, invites, viewerMembers = 0, viewerInvites = 0) => {
            mockPrisma.organizationMember.count.mockImplementation(async ({ where }) => (where?.role === 'AUDITOR' ? viewerMembers : members));
            mockPrisma.organizationInvite.count.mockImplementation(async ({ where }) => (where?.role === 'AUDITOR' ? viewerInvites : invites));
            mockPrisma.organizationInvite.create.mockResolvedValue({ id: 'inv-1', organizationId: 'org-1', email: 'a@acme-bio.com', role: 'AUDITOR', expiresAt: new Date() });
            mockPrisma.organizationBilling.findUnique.mockResolvedValue({ seatLimit: 10 });
        };
        const invite = (role) => createOrgInvite('user-owner', 'acme-bio', { role, email: 'a@acme-bio.com' });

        it('an Auditor invite is allowed when every paid seat is taken', async () => {
            counts(10, 0, 0, 0);
            await expect(invite('MEMBER')).rejects.toMatchObject({ code: 'SEAT_LIMIT_REACHED' });
            await expect(invite('AUDITOR')).resolves.toBeTruthy();
        });

        it('Auditors already in the organization do not use up the paid seats', async () => {
            counts(14, 1, 5, 1); // 9 members + 0 person invites = 9 people, so one more fits
            await expect(invite('MEMBER')).resolves.toBeTruthy();
            counts(15, 1, 5, 0); // 10 members + 1 person invite = 11 people
            await expect(invite('MEMBER')).rejects.toMatchObject({ code: 'SEAT_LIMIT_REACHED' });
        });

        it('allows 30 viewers (members plus open invites) and refuses the 31st', async () => {
            counts(31, 2, 29, 1);
            await expect(invite('AUDITOR')).rejects.toMatchObject({ statusCode: 403, code: 'VIEWER_LIMIT_REACHED' });
            counts(30, 1, 28, 1);
            await expect(invite('AUDITOR')).resolves.toBeTruthy();
        });

        it('the seat message tells people that Auditors are free', async () => {
            counts(10, 0);
            await expect(invite('MEMBER')).rejects.toThrow(/Auditors are free viewers and do not use a seat/);
        });
    });

    it('exposes a paid flag that is the same for every role, and never the subscription id', async () => {
        mockPrisma.organization.findFirst.mockResolvedValue({ ...baseOrg, members: [{ id: 'm2', userId: 'user-admin', role: 'ADMIN' }] });
        const billingRow = { planTier: 'ORGANIZATION', status: 'ACTIVE', billingCycle: 'monthly', seatLimit: 5, dedicatedServerRegion: null, dodoSubscriptionId: 'sub_secret', onboardingStatus: 'ACTIVE' };
        mockPrisma.organization.findUnique.mockResolvedValue({ ...baseOrg, billing: billingRow, _count: { members: 2, teams: 0, projects: 0, templates: 0, suites: 0 } });
        for (const userId of ['user-owner', 'user-admin']) {
            const out = await getOrganization(userId, 'acme-bio');
            expect(out.billing.paidViaCheckout).toBe(true);
            expect(out.billing).not.toHaveProperty('dodoSubscriptionId');
            expect(out.billing.hasBillingPortal).toBe(userId === 'user-owner');
        }
        mockPrisma.organization.findUnique.mockResolvedValue({ ...baseOrg, billing: { ...billingRow, status: 'TRIALING', dodoSubscriptionId: null }, _count: { members: 2, teams: 0, projects: 0, templates: 0, suites: 0 } });
        expect((await getOrganization('user-owner', 'acme-bio')).billing.paidViaCheckout).toBe(false);
    });

    it('tells the billing page the most one online checkout may cost, or null when there is no cap', async () => {
        mockPrisma.organization.findUnique.mockResolvedValue({ ...baseOrg, billing: { planTier: 'TRIAL', status: 'TRIALING', seatLimit: 10, dodoSubscriptionId: null }, _count: { members: 1, teams: 0, projects: 0, templates: 0, suites: 0 } });
        const saved = process.env.BILLING_MAX_ORDER_CENTS;
        try {
            process.env.BILLING_MAX_ORDER_CENTS = '250000';
            expect((await getOrganization('user-owner', 'acme-bio')).billing.orderLimitCents).toBe(250000);
            delete process.env.BILLING_MAX_ORDER_CENTS;
            expect((await getOrganization('user-owner', 'acme-bio')).billing.orderLimitCents).toBeNull();
        } finally {
            if (saved === undefined) delete process.env.BILLING_MAX_ORDER_CENTS; else process.env.BILLING_MAX_ORDER_CENTS = saved;
        }
    });

    it('tests customer TEI server connectivity with SSRF protection', async () => {
        await expect(testOrgTeiConnection('user-owner', 'acme-bio', { url: 'https://127.0.0.1:8080' }))
            .rejects.toMatchObject({ statusCode: 400, code: 'INVALID_TEI_URL' });

        const mockFetch = jest.fn(async () => ({ ok: true, status: 200 }));
        const probe = await testOrgTeiConnection('user-owner', 'acme-bio', {
            url: 'https://tei.acme-bio.com',
            token: 'tei-tok',
            fetchImpl: mockFetch
        });
        expect(probe.reachable).toBe(true);
        expect(probe.endpointHost).toBe('tei.acme-bio.com');
        expect(mockFetch).toHaveBeenCalledWith(
            'https://tei.acme-bio.com/health',
            expect.objectContaining({ headers: { Authorization: 'Bearer tei-tok' }, redirect: 'error' })
        );
    });

    it('returns onboarding state & readiness checklist for org members', async () => {
        mockPrisma.organization.findUnique.mockResolvedValue({
            ...baseOrg,
            policies: {
                defaultFormatId: 'urs',
                security: { restrictInvitesToDomain: true },
                embeddings: { mode: 'zero_third_party_tei', privateTeiUrl: 'https://tei.acme-bio.com' }
            },
            billing: {
                planTier: 'ORGANIZATION',
                status: 'ACTIVE',
                seatLimit: 25,
                onboardingStatus: 'IN_PROGRESS',
                opsContactEmail: 'platform@acme-bio.com',
                intakeJson: { region: 'EU' },
                intakeSubmittedAt: new Date('2026-12-09T02:00:00Z'),
                estimatedReadyAt: new Date('2026-12-11T02:00:00Z'),
                activatedAt: null
            }
        });

        const state = await getOrgOnboardingState('user-owner', 'acme-bio');
        expect(state.onboardingStatus).toBe('IN_PROGRESS');
        expect(state.readiness.domainLocked).toBe(true);
        expect(state.readiness.teiProvisioned).toBe(true);
        expect(state.opsContactEmail).toBe('platform@acme-bio.com');
    });

    it('notifies ops contact email when Super Admin transitions org from IN_PROGRESS to ACTIVE', async () => {
        mockPrisma.organization.findUnique.mockResolvedValue({
            id: 'org-1',
            slug: 'acme-bio',
            policies: { embeddings: { opsManagedTeiUrl: 'https://dedicated-tei.sra.example' } },
            billing: { onboardingStatus: 'IN_PROGRESS', opsContactEmail: 'platform@acme-bio.com', intakeJson: { organizationName: 'Acme Bio' } }
        });
        mockPrisma.organizationBilling.upsert.mockResolvedValue({
            organizationId: 'org-1',
            planTier: 'ORGANIZATION',
            status: 'ACTIVE',
            seatLimit: 25,
            onboardingStatus: 'ACTIVE',
            opsContactEmail: 'platform@acme-bio.com',
            activatedAt: new Date()
        });

        const res = await updateOrgBillingOps({
            orgId: 'org-1',
            patch: { onboardingStatus: 'ACTIVE', planTier: 'ORGANIZATION', seatLimit: 25 },
            actorUserId: 'admin-1'
        });

        expect(res.billing.onboardingStatus).toBe('ACTIVE');
        expect(mockNotifyActivated).toHaveBeenCalledWith(expect.objectContaining({
            toEmail: 'platform@acme-bio.com',
            orgSlug: 'acme-bio',
            dedicatedTeiReady: true
        }));
    });

    it('supports Custom compliance details, multi-category prefixes, custom providers/indexing/approvals, and uploaded reference files', async () => {
        const parsedBad = orgOnboardingSchema.safeParse({
            params: { id: 'acme-bio' },
            body: {
                ...validOnboardingBody,
                complianceProfile: 'Custom',
                customComplianceProfile: ''
            }
        });
        expect(parsedBad.success).toBe(false);

        const parsedGood = orgOnboardingSchema.safeParse({
            params: { id: 'acme-bio' },
            body: {
                ...validOnboardingBody,
                complianceProfile: 'Custom',
                customComplianceProfile: 'DO-178C Level A + ISO 26262 ASIL-D',
                idPrefix: 'AV-SYS',
                idPrefixesByCategory: { URS: 'AV-URS', FRS: 'AV-FRS', DS: 'AV-DSW' },
                customPrefixNotes: 'Use sequential zero-padded IDs per subsystem',
                preferredProviders: [],
                otherProviders: ['AWS Bedrock', 'Self-hosted vLLM'],
                otherProvidersNotes: 'Prefer eu-west-1 Bedrock VPC endpoints',
                indexingMode: 'custom',
                customIndexingProvider: 'Qdrant Enterprise VPC',
                customIndexingNotes: 'Keep tenant collection isolated in eu-central-1',
                customSecurityApprovals: ['Dual Sign-Off', 'Change Control Board'],
                customApprovalNotes: 'Safety Officer must co-sign all ASIL-D changes',
                customSetupNotes: 'Custom header watermark and weekly S3 compliance export',
                referenceFiles: [
                    { id: 'art-1', filename: 'sop-qa-04.pdf', mimeType: 'application/pdf', byteSize: 12000, excerpt: 'Section 4: Dual Approval' }
                ]
            }
        });
        expect(parsedGood.success).toBe(true);

        mockPrisma.organization.findFirst.mockResolvedValue({ ...baseOrg, policies: {} });
        mockPrisma.organization.update.mockResolvedValue({ ...baseOrg });
        mockPrisma.organizationBilling.upsert.mockResolvedValue({
            organizationId: 'org-1',
            planTier: 'TRIAL',
            status: 'TRIALING',
            seatLimit: 10,
            onboardingStatus: 'IN_PROGRESS'
        });
        mockPrisma.documentTemplate.findMany.mockResolvedValue([]);
        mockPrisma.team.findMany.mockResolvedValue([]);

        const result = await submitOrgOnboarding('user-owner', 'acme-bio', parsedGood.data.body);
        expect(result.intake.customComplianceProfile).toBe('DO-178C Level A + ISO 26262 ASIL-D');
        expect(result.intake.idPrefixesByCategory).toEqual({ URS: 'AV-URS', FRS: 'AV-FRS', DS: 'AV-DSW' });
        expect(result.intake.otherProviders).toEqual(['AWS Bedrock', 'Self-hosted vLLM']);
        expect(result.intake.requestedIndexingMode).toBe('custom');
        expect(result.intake.customIndexingProvider).toBe('Qdrant Enterprise VPC');
        expect(result.intake.customSetupNotes).toContain('S3 compliance export');
        expect(result.intake.referenceFiles).toHaveLength(1);

        const orgUpdateData = mockPrisma.organization.update.mock.calls[0][0].data;
        expect(orgUpdateData.policies.embeddings.mode).toBe('lexical_only');
        expect(orgUpdateData.policies.idPrefixesByCategory).toEqual({ URS: 'AV-URS', FRS: 'AV-FRS', DS: 'AV-DSW' });
    });
});

describe('the policy update refuses to clear a saved region', () => {
    it('rejects a null region, accepts none, and accepts a real one', async () => {
        const { updateOrgSchema } = await import('../../src/utils/validationSchemas.js');
        const parse = (policies) => updateOrgSchema.safeParse({ params: { id: 'acme-bio' }, body: { name: 'Acme', policies } }).success;
        expect(parse({ complianceProfile: 'GxP' })).toBe(true);
        expect(parse({ region: 'EU' })).toBe(true);
        expect(parse({ region: null })).toBe(false);
    });
});
