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
const { createOrgInvite } = await import('../../src/services/orgService.js');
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

    it('submits onboarding, creates starter teams, records IN_PROGRESS with 48h SLA, and dispatches zero-secret ops summary', async () => {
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

        it('still sends a request (and needs the contact email) for a trial, a cancelled plan or one we run by hand', async () => {
            for (const billing of [null, { status: 'TRIALING', dodoSubscriptionId: null }, { status: 'CANCELED', dodoSubscriptionId: 'sub_1' }, { status: 'MANUAL', dodoSubscriptionId: null }, { status: 'MANUAL', dodoSubscriptionId: 'sub_1' }, { status: 'TRIALING', dodoSubscriptionId: 'sub_1' }, { status: 'ACTIVE', dodoSubscriptionId: null }]) {
                mockPrisma.organizationBilling.findUnique.mockResolvedValue(billing);
                await expect(submitOrgOnboarding('user-owner', 'acme-bio', savedBody)).rejects.toMatchObject({ statusCode: 400, message: /contact email/ });
            }
            mockPrisma.organizationBilling.findUnique.mockResolvedValue({ status: 'TRIALING', dodoSubscriptionId: null, opsContactEmail: null });
            const result = await submitOrgOnboarding('user-owner', 'acme-bio', { ...savedBody, opsContactEmail: 'platform@acme-bio.com' });
            expect(result.onboardingStatus).toBe('IN_PROGRESS');
            expect(result.saved).toBe(false);
            expect(mockNotifyOps).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'ORG_ONBOARDING_SUBMITTED' }));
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
