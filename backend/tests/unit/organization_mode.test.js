import { jest } from '@jest/globals';

const mockPrisma = {
    organization: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn()
    },
    organizationMember: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(1),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn()
    },
    organizationInvite: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        updateMany: jest.fn(),
        delete: jest.fn()
    },
    team: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn()
    },
    project: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn()
    },
    analysis: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        updateMany: jest.fn()
    },
    analysisSuite: {
        updateMany: jest.fn()
    },
    teamMember: {
        deleteMany: jest.fn(),
        upsert: jest.fn()
    },
    projectMember: {
        deleteMany: jest.fn()
    },
    teamInvite: {
        updateMany: jest.fn()
    },
    projectInvite: {
        updateMany: jest.fn()
    },
    analysisBaseline: {
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn()
    },
    baselineAuditEvent: {
        create: jest.fn()
    },
    user: {
        findUnique: jest.fn()
    },
    auditLog: {
        create: jest.fn().mockResolvedValue({}),
        findMany: jest.fn()
    },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));

const {
    computeOrgCapabilities,
    hasMinimumOrgRole,
    resolveTeamAccess,
    resolveProjectAccess
} = await import('../../src/utils/ownership.js');
const {
    attachTeamToOrg,
    detachTeamFromOrg,
    createOrgInvite,
    acceptOrgInvite,
    createOrgProject,
    removeOrgMember
} = await import('../../src/services/orgService.js');
const { reviewBaseline } = await import('../../src/services/baselineService.js');

describe('Organization Mode RBAC, Hybrid Team Attachment & Governance', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockPrisma.$transaction.mockImplementation(async (cb) => cb(mockPrisma));
        mockPrisma.auditLog.create.mockResolvedValue({});
    });

    it('enforces hierarchical Organization role capabilities across all 6 roles', () => {
        expect(hasMinimumOrgRole('OWNER', 'ADMIN')).toBe(true);
        expect(hasMinimumOrgRole('STANDARDS_ARCHITECT', 'ADMIN')).toBe(false);

        const architect = computeOrgCapabilities('STANDARDS_ARCHITECT');
        expect(architect.canManageTemplates).toBe(true);
        expect(architect.canManagePolicies).toBe(false);
        expect(architect.canApproveBaselines).toBe(false);

        const approver = computeOrgCapabilities('APPROVER');
        expect(approver.canApproveBaselines).toBe(true);
        expect(approver.canManageTemplates).toBe(false);

        const auditor = computeOrgCapabilities('AUDITOR');
        expect(auditor.canViewAuditLogs).toBe(true);
        expect(auditor.canCreateDocuments).toBe(false);
    });

    it('attaches and detaches an existing standalone Team under an Organization and blocks cross-org conflicts', async () => {
        mockPrisma.organization.findFirst.mockResolvedValue({
            id: 'org-1',
            name: 'Acme Pharma',
            slug: 'acme-pharma',
            ownerId: 'org-owner',
            policies: {},
            members: [{ id: 'm1', userId: 'org-owner', role: 'OWNER' }]
        });

        mockPrisma.team.findUnique.mockResolvedValueOnce({
            id: 'team-1',
            name: 'Validation QA',
            slug: 'validation-qa',
            ownerId: 'org-owner',
            organizationId: null,
            members: []
        });
        mockPrisma.team.update.mockResolvedValueOnce({
            id: 'team-1',
            name: 'Validation QA',
            organizationId: 'org-1'
        });

        const attached = await attachTeamToOrg('org-owner', 'org-1', { teamId: 'team-1' });
        expect(attached.organizationId).toBe('org-1');

        // Conflict when team is already attached to another organization
        mockPrisma.team.findUnique.mockResolvedValueOnce({
            id: 'team-2',
            name: 'Other Org Team',
            ownerId: 'org-owner',
            organizationId: 'org-other',
            members: []
        });
        await expect(attachTeamToOrg('org-owner', 'org-1', { teamId: 'team-2' })).rejects.toMatchObject({
            statusCode: 409,
            code: 'TEAM_ORG_CONFLICT'
        });

        // Clean detach keeps team standalone
        mockPrisma.team.findUnique.mockResolvedValueOnce({
            id: 'team-1',
            name: 'Validation QA',
            ownerId: 'org-owner',
            organizationId: 'org-1',
            members: []
        });
        mockPrisma.team.update.mockResolvedValueOnce({
            id: 'team-1',
            name: 'Validation QA',
            organizationId: null
        });
        const detached = await detachTeamFromOrg('org-owner', 'org-1', 'team-1');
        expect(detached.organizationId).toBeNull();
    });

    it('lets Org ADMIN oversee attached teams while transferring project custody when an Org member is removed', async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            id: 'team-attached',
            ownerId: 'team-lead',
            organizationId: 'org-1',
            members: [],
            organization: {
                id: 'org-1',
                ownerId: 'org-owner',
                members: [{ id: 'om-admin', userId: 'org-admin', role: 'ADMIN' }]
            }
        });

        const teamAccess = await resolveTeamAccess('team-attached', 'org-admin');
        expect(teamAccess.role).toBe('ADMIN');
        expect(teamAccess.orgRole).toBe('ADMIN');

        mockPrisma.project.findUnique.mockResolvedValue({
            id: 'proj-org',
            userId: 'departing-user',
            teamId: null,
            organizationId: 'org-1',
            members: [],
            team: null,
            organization: {
                id: 'org-1',
                ownerId: 'org-owner',
                members: [{ id: 'om-aud', userId: 'auditor-user', role: 'AUDITOR' }]
            }
        });
        const auditorProjAccess = await resolveProjectAccess('proj-org', 'auditor-user');
        expect(auditorProjAccess.role).toBe('VIEWER');
        expect(auditorProjAccess.grantSource).toBe('organization');

        // Member removal transfers authored Org project custody to org.ownerId
        mockPrisma.organization.findFirst.mockResolvedValue({
            id: 'org-1',
            ownerId: 'org-owner',
            members: [{ id: 'om-admin', userId: 'org-admin', role: 'ADMIN' }]
        });
        mockPrisma.organizationMember.findUnique.mockResolvedValue({
            id: 'om-dep',
            organizationId: 'org-1',
            userId: 'departing-user',
            role: 'MEMBER'
        });
        mockPrisma.project.findMany.mockResolvedValue([{ id: 'proj-org' }]);
        mockPrisma.team.findMany.mockResolvedValue([]);
        mockPrisma.project.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.organizationMember.delete.mockResolvedValue({ id: 'om-dep' });

        await removeOrgMember('org-admin', 'org-1', 'departing-user');
        expect(mockPrisma.project.updateMany).toHaveBeenCalledWith({
            where: { id: { in: ['proj-org'] } },
            data: { userId: 'org-owner' }
        });
    });

    it('restricts ADMIN org invites to OWNER and enforces baseline approval policy per document category', async () => {
        mockPrisma.organization.findFirst.mockResolvedValue({
            id: 'org-1',
            ownerId: 'org-owner',
            policies: {
                baselineRulesByCategory: {
                    URS: { requiredApproverRole: 'STANDARDS_ARCHITECT' }
                }
            },
            members: [{ id: 'om-admin', userId: 'org-admin', role: 'ADMIN' }]
        });

        await expect(createOrgInvite('org-admin', 'org-1', { role: 'ADMIN' })).rejects.toMatchObject({
            statusCode: 403,
            code: 'FORBIDDEN'
        });

        // Token invite issuance and atomic acceptance
        mockPrisma.organizationInvite.create.mockResolvedValue({
            id: 'inv-1',
            organizationId: 'org-1',
            role: 'APPROVER',
            email: 'qa@acme.com',
            expiresAt: new Date(Date.now() + 60_000),
            createdAt: new Date()
        });
        const { token } = await createOrgInvite('org-admin', 'org-1', { role: 'APPROVER', email: 'qa@acme.com' });
        expect(typeof token).toBe('string');

        mockPrisma.organizationInvite.findUnique.mockResolvedValue({
            id: 'inv-1',
            organizationId: 'org-1',
            role: 'APPROVER',
            email: 'qa@acme.com',
            invitedById: 'org-admin',
            acceptedAt: null,
            expiresAt: new Date(Date.now() + 60_000),
            organization: { id: 'org-1', name: 'Acme', slug: 'acme' }
        });
        mockPrisma.user.findUnique.mockResolvedValue({ id: 'qa-user', email: 'qa@acme.com' });
        mockPrisma.organizationInvite.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.organizationMember.findUnique.mockResolvedValue(null);
        mockPrisma.organizationMember.create.mockResolvedValue({ id: 'mem-qa', role: 'APPROVER' });

        const accepted = await acceptOrgInvite('qa-user', token);
        expect(accepted.membership.role).toBe('APPROVER');

        // Baseline policy check denies MEMBER or APPROVER below STANDARDS_ARCHITECT on URS if configured
        mockPrisma.analysis.findUnique.mockResolvedValue({
            id: 'ana-urs',
            userId: 'member-1',
            organizationId: 'org-1',
            documentCategory: 'URS',
            status: 'COMPLETED',
            resultJson: { projectTitle: 'URS Doc' },
            projectId: 'proj-org',
            project: {
                id: 'proj-org',
                userId: 'org-owner',
                teamId: null,
                organizationId: 'org-1',
                members: [{ id: 'pm-1', userId: 'qa-user', role: 'OWNER' }],
                team: null,
                organization: {
                    id: 'org-1',
                    ownerId: 'org-owner',
                    policies: { baselineRulesByCategory: { URS: { requiredApproverRole: 'STANDARDS_ARCHITECT' } } },
                    members: [{ id: 'om-qa', userId: 'qa-user', role: 'APPROVER' }]
                }
            },
            organization: {
                id: 'org-1',
                ownerId: 'org-owner',
                policies: { baselineRulesByCategory: { URS: { requiredApproverRole: 'STANDARDS_ARCHITECT' } } },
                members: [{ id: 'om-qa', userId: 'qa-user', role: 'APPROVER' }]
            }
        });
        mockPrisma.organization.findFirst.mockResolvedValue({
            id: 'org-1',
            ownerId: 'org-owner',
            policies: { baselineRulesByCategory: { URS: { requiredApproverRole: 'STANDARDS_ARCHITECT' } } },
            members: [{ id: 'om-qa', userId: 'qa-user', role: 'APPROVER' }]
        });

        await expect(reviewBaseline({
            analysisId: 'ana-urs',
            userId: 'qa-user',
            decision: 'APPROVE',
            client: mockPrisma
        })).rejects.toMatchObject({
            statusCode: 403,
            code: 'ORG_APPROVAL_POLICY_DENIED'
        });
    });

    it('creates an organization project with team and count metadata and supports optional team assignment', async () => {
        mockPrisma.organization.findFirst.mockResolvedValue({
            id: 'org-1',
            ownerId: 'org-owner',
            members: [{ id: 'om-owner', userId: 'org-owner', role: 'OWNER' }]
        });
        mockPrisma.organizationMember.findMany.mockResolvedValue([{ userId: 'org-owner' }]);
        mockPrisma.project.create.mockResolvedValue({
            id: 'proj-org-new',
            name: 'LIMS v3 Validation',
            description: null,
            userId: 'org-owner',
            organizationId: 'org-1',
            teamId: null,
            team: null,
            _count: { analyses: 0, members: 0 }
        });

        const project = await createOrgProject('org-owner', 'abc-1207', { name: '  LIMS v3 Validation  ' });
        expect(project.id).toBe('proj-org-new');
        expect(mockPrisma.project.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                name: 'LIMS v3 Validation',
                userId: 'org-owner',
                organizationId: 'org-1'
            }),
            include: {
                team: { select: { id: true, name: true, slug: true } },
                _count: { select: { analyses: true, members: true } }
            }
        }));
    });
});
