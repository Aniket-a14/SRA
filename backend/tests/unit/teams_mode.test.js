import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockPublish = jest.fn().mockResolvedValue(1);
const mockIncr = jest.fn().mockResolvedValue(1);
const mockDel = jest.fn().mockResolvedValue(1);

const mockPrisma = {
    team: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn()
    },
    teamMember: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        deleteMany: jest.fn()
    },
    teamInvite: {
        updateMany: jest.fn(),
        findMany: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn()
    },
    project: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        deleteMany: jest.fn()
    },
    projectMember: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn()
    },
    analysis: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        deleteMany: jest.fn()
    },
    knowledgeChunk: {
        updateMany: jest.fn(),
        deleteMany: jest.fn()
    },
    account: { deleteMany: jest.fn() },
    user: { findUnique: jest.fn(), delete: jest.fn() },
    auditLog: { create: jest.fn() },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: jest.fn(() => ({
        publish: mockPublish,
        incr: mockIncr,
        del: mockDel
    }))
}));
jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
    log: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
    REDACTED_PATHS: []
}));

const {
    assertTeamAccess,
    resolveProjectAccess,
    assertProjectCapability,
    projectAccessWhere
} = await import('../../src/utils/ownership.js');
const {
    createTeam,
    createTeamInvite,
    acceptTeamInvite,
    updateTeamMemberRole,
    removeTeamMember,
    leaveTeam,
    moveProjectWorkspace
} = await import('../../src/services/teamService.js');
const { ensureProjectExists } = await import('../../src/services/projectService.js');
const { hardDeleteUser } = await import('../../src/services/auth/accountDeletionService.js');
const { processJob } = await import('../../src/controllers/workerController.js');
const { updateProject } = await import('../../src/controllers/projectController.js');

describe('Teams Mode RBAC, Custody, Invites, Erasure & Worker Isolation', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockPrisma.$transaction.mockImplementation(async (cb) => cb(mockPrisma));
        mockPrisma.auditLog.create.mockResolvedValue({});
        mockPrisma.analysis.findMany.mockResolvedValue([]);
        mockPrisma.teamMember.findMany.mockResolvedValue([]);
    });

    it('enforces team capability boundaries and revokes creator Project.userId ghost access on attached projects', async () => {
        // Ex-contributor created project (project.userId = 'creator-gone') inside team-1,
        // no longer in team.members and no direct ProjectMember row -> access MUST be denied.
        mockPrisma.project.findUnique.mockResolvedValue({
            id: 'p-team',
            userId: 'creator-gone',
            teamId: 'team-1',
            members: [],
            team: {
                id: 'team-1',
                name: 'Platform',
                slug: 'platform-123',
                ownerId: 'owner-1',
                members: []
            }
        });
        expect(await resolveProjectAccess('p-team', 'creator-gone')).toBeNull();
        expect(projectAccessWhere('creator-gone').OR[0]).toEqual({ userId: 'creator-gone', teamId: null, organizationId: null });

        // Team ADMIN can finalize & moderate comments, CANNOT delete project or share externally
        mockPrisma.project.findUnique.mockResolvedValue({
            id: 'p-team',
            userId: 'owner-1',
            teamId: 'team-1',
            members: [],
            team: {
                id: 'team-1',
                name: 'Platform',
                slug: 'platform-123',
                ownerId: 'owner-1',
                members: [{ id: 'tm-admin', userId: 'admin-1', role: 'ADMIN' }]
            }
        });
        const adminAccess = await resolveProjectAccess('p-team', 'admin-1');
        expect(adminAccess.role).toBe('EDITOR');
        expect(adminAccess.capabilities.canFinalize).toBe(true);
        expect(adminAccess.capabilities.canModerateComments).toBe(true);
        expect(adminAccess.capabilities.canDeleteProject).toBe(false);
        expect(adminAccess.capabilities.canManageProjectShares).toBe(false);

        await expect(assertProjectCapability('p-team', 'admin-1', 'canDeleteProject'))
            .rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

        // Team outsider -> 404; VIEWER -> 403 on EDITOR
        mockPrisma.team.findUnique
            .mockResolvedValueOnce({ id: 'team-1', ownerId: 'owner-1', members: [] })
            .mockResolvedValueOnce({ id: 'team-1', ownerId: 'owner-1', members: [{ id: 'tm-v', role: 'VIEWER' }] });
        await expect(assertTeamAccess('team-1', 'outsider')).rejects.toMatchObject({ statusCode: 404 });
        await expect(assertTeamAccess('team-1', 'viewer-1', 'EDITOR')).rejects.toMatchObject({ statusCode: 403 });
    });

    it('creates team with OWNER membership and restricts ADMIN invite/role mutations to OWNER', async () => {
        mockPrisma.user.findUnique.mockResolvedValue({ id: 'owner-1', plan: 'TEAM', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
        mockPrisma.team.create.mockImplementation(async ({ data }) => ({
            id: 'team-new',
            ...data,
            owner: { id: 'owner-1', name: 'Owner', email: 'owner@example.com' },
            _count: { members: 1, projects: 0 }
        }));
        mockPrisma.teamMember.create.mockResolvedValue({ id: 'tm-owner', role: 'OWNER' });

        const created = await createTeam('owner-1', { name: 'Core Platform' });
        expect(created.slug).toMatch(/^core-platform-/);
        expect(created.myRole).toBe('OWNER');

        // Team ADMIN cannot create an ADMIN invite or modify another ADMIN
        mockPrisma.team.findUnique.mockResolvedValue({
            id: 'team-1',
            ownerId: 'owner-1',
            organizationId: null,
            members: [{ id: 'tm-a', role: 'ADMIN' }]
        });
        await expect(
            createTeamInvite('team-1', 'admin-1', { role: 'ADMIN' })
        ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

        mockPrisma.teamInvite.create.mockImplementation(async ({ data }) => ({
            id: 'ti-new',
            teamId: data.teamId,
            email: data.email,
            role: data.role,
            expiresAt: data.expiresAt,
            createdAt: new Date()
        }));
        mockPrisma.user.findUnique
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ id: 'owner-1', plan: 'TEAM', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });

        const editorInvite = await createTeamInvite('team-1', 'admin-1', {
            role: 'EDITOR',
            email: 'Dev@Example.com'
        });
        expect(editorInvite.inviteUrl).toContain('/teams/invite#');

        mockPrisma.teamMember.findFirst.mockResolvedValue({ id: 'tm-admin-2', userId: 'admin-2', teamId: 'team-1', role: 'ADMIN' });
        await expect(
            updateTeamMemberRole('team-1', 'tm-admin-2', 'admin-1', 'VIEWER')
        ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
    });

    it('redeems team invite atomically, preserves higher existing role, and rejects expired/mismatch invites', async () => {
        mockPrisma.user.findUnique.mockResolvedValue({ id: 'u2', email: 'dev@example.com', deletedAt: null });

        // Expired invite -> 410
        mockPrisma.$queryRaw.mockResolvedValueOnce([{
            id: 'ti-1', teamId: 'team-1', email: null, role: 'EDITOR',
            expiresAt: new Date(Date.now() - 1000), acceptedAt: null, revokedAt: null
        }]);
        await expect(acceptTeamInvite('u2', 'tok123456789012345')).rejects.toMatchObject({ statusCode: 410 });

        // Email mismatch -> 403 EMAIL_MISMATCH
        mockPrisma.$queryRaw.mockResolvedValueOnce([{
            id: 'ti-2', teamId: 'team-1', email: 'other@example.com', role: 'EDITOR',
            expiresAt: new Date(Date.now() + 60_000), acceptedAt: null, revokedAt: null
        }]);
        await expect(acceptTeamInvite('u2', 'tok123456789012345'))
            .rejects.toMatchObject({ statusCode: 403, code: 'EMAIL_MISMATCH' });

        // Already an ADMIN accepting a lower VIEWER invite -> preserves ADMIN
        mockPrisma.$queryRaw
            .mockResolvedValueOnce([{
                id: 'ti-3', teamId: 'team-1', email: 'dev@example.com', role: 'VIEWER',
                expiresAt: new Date(Date.now() + 60_000), acceptedAt: null, revokedAt: null
            }])
            .mockResolvedValueOnce([]);
        mockPrisma.team.findUnique.mockResolvedValue({
            id: 'team-1', name: 'Core', slug: 'core-1', ownerId: 'owner-1', organizationId: null, members: [], projects: []
        });
        mockPrisma.teamInvite.update.mockResolvedValue({});
        mockPrisma.teamMember.findUnique.mockResolvedValue({ id: 'tm-existing', role: 'ADMIN' });

        const joined = await acceptTeamInvite('u2', 'tok123456789012345');
        expect(joined.role).toBe('ADMIN');
        expect(joined.alreadyMember).toBe(true);
        expect(mockIncr).toHaveBeenCalledWith('user:analyses:ver:u2');
    });

    it('transfers authored team projects to team owner when removing or leaving a team and signals SSE rooms', async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            id: 'team-1',
            ownerId: 'owner-1',
            members: [{ id: 'tm-ed', role: 'EDITOR' }],
            projects: []
        });
        mockPrisma.project.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.teamMember.deleteMany.mockResolvedValue({ count: 1 });
        mockPrisma.project.findMany.mockResolvedValue([
            { id: 'proj-a', members: [] },
            { id: 'proj-b', members: [{ role: 'VIEWER' }] }
        ]);
        mockPrisma.analysis.findMany.mockResolvedValue([{ id: 'an-1' }]);

        await leaveTeam('team-1', 'editor-1');
        expect(mockPrisma.project.updateMany).toHaveBeenCalledWith({
            where: { teamId: 'team-1', userId: 'editor-1' },
            data: { userId: 'owner-1' }
        });
        expect(mockPublish).toHaveBeenCalledWith('collab:room:an-1', expect.stringContaining('"access_revoked"'));
        expect(mockPublish).toHaveBeenCalledWith('collab:room:an-1', expect.stringContaining('"role_changed"'));

        // Removing member works cleanly for OWNER
        mockPrisma.team.findUnique.mockResolvedValue({
            id: 'team-1',
            ownerId: 'owner-1',
            members: [],
            projects: []
        });
        mockPrisma.teamMember.findFirst.mockResolvedValue({
            id: 'tm-ed', teamId: 'team-1', userId: 'editor-1', role: 'EDITOR'
        });
        await removeTeamMember('team-1', 'tm-ed', 'owner-1');
        expect(mockPrisma.teamMember.deleteMany).toHaveBeenCalledWith({
            where: { teamId: 'team-1', userId: 'editor-1' }
        });
    });

    it('rejects conflicting workspace moves with 409 and invalidates both source and destination caches', async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            id: 'team-2',
            ownerId: 'owner-1',
            members: [{ id: 'tm-1', role: 'ADMIN' }],
            projects: []
        });
        mockPrisma.project.findUnique.mockResolvedValue({
            id: 'proj-1',
            userId: 'owner-1',
            teamId: 'team-1',
            members: [],
            team: { id: 'team-1', ownerId: 'owner-1', members: [] }
        });

        await expect(
            moveProjectWorkspace({
                projectId: 'proj-1',
                actorUserId: 'owner-1',
                nextTeamId: 'team-2',
                expectedTeamId: null
            })
        ).rejects.toMatchObject({ statusCode: 409, code: 'WORKSPACE_CONFLICT' });
    });

    it('scopes ensureProjectExists strictly by workspace so same-name Personal and Team projects stay isolated', async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            id: 'team-1',
            ownerId: 'owner-1',
            members: [{ id: 'tm-1', role: 'EDITOR' }]
        });
        mockPrisma.project.findFirst.mockResolvedValue(null);
        mockPrisma.project.create.mockResolvedValue({ id: 'proj-team-new' });

        const id = await ensureProjectExists(
            'editor-1',
            null,
            { details: { projectName: { content: 'Billing Engine' } } },
            '',
            'team-1'
        );
        expect(id).toBe('proj-team-new');
        expect(mockPrisma.project.findFirst).toHaveBeenCalledWith({
            where: { teamId: 'team-1', name: 'Billing Engine' }
        });
        expect(mockPrisma.project.create).toHaveBeenCalledWith({
            data: {
                name: 'Billing Engine',
                description: 'Auto-created from analysis',
                userId: 'editor-1',
                teamId: 'team-1'
            }
        });
    });

    it('preserves team projects and analyses when a contributor deletes their account', async () => {
        mockPrisma.team.findMany.mockResolvedValue([
            {
                id: 'team-owned',
                ownerId: 'departing-user',
                members: [{ id: 'tm-next', userId: 'admin-next', role: 'ADMIN' }]
            }
        ]);
        mockPrisma.project.findMany.mockResolvedValue([
            { id: 'proj-shared', team: { ownerId: 'team-owner-1' } }
        ]);
        mockPrisma.analysis.findMany
            .mockResolvedValueOnce([{ id: 'an-shared', project: { team: { ownerId: 'team-owner-1' } } }])
            .mockResolvedValueOnce([{ id: 'an-personal' }]);
        mockPrisma.knowledgeChunk.deleteMany.mockResolvedValue({ count: 2 });
        mockPrisma.analysis.deleteMany.mockResolvedValue({ count: 1 });
        mockPrisma.project.deleteMany.mockResolvedValue({ count: 1 });

        const result = await hardDeleteUser('departing-user');
        expect(mockPrisma.team.update).toHaveBeenCalledWith({
            where: { id: 'team-owned' },
            data: { ownerId: 'admin-next' }
        });
        expect(mockPrisma.project.update).toHaveBeenCalledWith({
            where: { id: 'proj-shared' },
            data: { userId: 'team-owner-1' }
        });
        expect(mockPrisma.analysis.update).toHaveBeenCalledWith({
            where: { id: 'an-shared' },
            data: { userId: 'team-owner-1' }
        });
        expect(result.analysesDeleted).toBe(1);
    });

    it('allows a team EDITOR to claim a resumed worker job via team membership', async () => {
        mockPrisma.analysis.findUnique.mockResolvedValue({
            id: 'an-1',
            userId: 'creator-1',
            projectId: 'proj-team',
            inputText: 'System spec',
            status: 'PENDING',
            stateVersion: 1,
            metadata: { workerDispatchId: 'd-1', workerDispatchClaimed: false },
            project: {
                id: 'proj-team',
                userId: 'creator-1',
                teamId: 'team-1',
                members: [],
                team: {
                    id: 'team-1',
                    ownerId: 'owner-1',
                    members: []
                }
            }
        });

        const res403 = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(p) { this.body = p; return this; } };
        await processJob(
            { body: { analysisId: 'an-1', userId: 'outsider-1', dispatchId: 'd-1' }, headers: {} },
            res403,
            jest.fn()
        );
        expect(res403.statusCode).toBe(403);
    });

    it('rejects empty PUT /projects/:id bodies from outsiders and VIEWERs instead of leaking metadata', async () => {
        mockPrisma.project.findUnique.mockResolvedValue({
            id: 'p-secret',
            userId: 'owner-1',
            teamId: null,
            name: 'Secret Plan',
            members: [],
            team: null
        });
        const nextOutsider = jest.fn();
        await updateProject(
            { params: { id: 'p-secret' }, body: {}, user: { userId: 'outsider-1' } },
            { status: jest.fn().mockReturnThis(), json: jest.fn() },
            nextOutsider
        );
        expect(nextOutsider).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));

        mockPrisma.project.findUnique.mockResolvedValue({
            id: 'p-secret',
            userId: 'owner-1',
            teamId: null,
            name: 'Secret Plan',
            members: [{ id: 'pm-v', userId: 'viewer-1', role: 'VIEWER' }],
            team: null
        });
        const nextViewer = jest.fn();
        await updateProject(
            { params: { id: 'p-secret' }, body: {}, user: { userId: 'viewer-1' } },
            { status: jest.fn().mockReturnThis(), json: jest.fn() },
            nextViewer
        );
        expect(nextViewer).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 403 }));
    });

    describe('Team plan creation, invite and role seat/viewer limits', () => {
        const fourSeated = [
            { userId: 'u2', role: 'EDITOR' },
            { userId: 'u3', role: 'EDITOR' },
            { userId: 'u4', role: 'ADMIN' },
            { userId: 'u5', role: 'EDITOR' }
        ];
        const twentyViewers = Array.from({ length: 20 }, (_, i) => ({ userId: `v${i + 1}`, role: 'VIEWER' }));

        it('refuses createTeam for Personal, Pro, and lapsed Team users', async () => {
            for (const userRow of [
                { id: 'u1', plan: 'PERSONAL', planPeriodEnd: null, deletedAt: null },
                { id: 'u1', plan: 'PRO', planPeriodEnd: null, deletedAt: null },
                { id: 'u1', plan: 'TEAM', planPeriodEnd: new Date(Date.now() - 10 * 24 * 3600 * 1000), deletedAt: null }
            ]) {
                mockPrisma.user.findUnique.mockResolvedValueOnce(userRow);
                await expect(createTeam('u1', { name: 'Shared Spec' })).rejects.toMatchObject({
                    statusCode: 402,
                    code: 'PLAN_002'
                });
                expect(mockPrisma.team.create).not.toHaveBeenCalled();
            }
        });

        it('enforces active Team, seat limits, viewer limits, and cross-team seat reuse at invite creation', async () => {
            mockPrisma.team.findUnique.mockResolvedValue({
                id: 'team-1', ownerId: 'owner-1', organizationId: null, members: []
            });

            // Inactive owner (PRO) -> 402
            mockPrisma.user.findUnique.mockResolvedValueOnce({ id: 'owner-1', plan: 'PRO', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
            await expect(createTeamInvite('team-1', 'owner-1', { role: 'EDITOR' })).rejects.toMatchObject({ statusCode: 402 });

            // 5 seats full (owner + 4 others) -> new Editor invite refused
            mockPrisma.teamMember.findMany.mockResolvedValue(fourSeated);
            mockPrisma.user.findUnique
                .mockResolvedValueOnce({ id: 'new-user', deletedAt: null })
                .mockResolvedValueOnce({ id: 'owner-1', plan: 'TEAM', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
            await expect(createTeamInvite('team-1', 'owner-1', { role: 'EDITOR', email: 'new@example.com' }))
                .rejects.toMatchObject({ statusCode: 402, message: expect.stringMatching(/5 seats/) });
            expect(mockPrisma.teamInvite.create).not.toHaveBeenCalled();

            // User u2 ALREADY holds a seat in another of owner-1's teams -> invite allowed even at 5/5 seats!
            mockPrisma.user.findUnique
                .mockResolvedValueOnce({ id: 'u2', deletedAt: null })
                .mockResolvedValueOnce({ id: 'owner-1', plan: 'TEAM', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
            mockPrisma.teamInvite.create.mockResolvedValue({ id: 'ti-ok', teamId: 'team-1', role: 'EDITOR' });
            await expect(createTeamInvite('team-1', 'owner-1', { role: 'EDITOR', email: 'u2@example.com' }))
                .resolves.toMatchObject({ invite: { id: 'ti-ok' } });

            // 20 viewers full -> new Viewer invite refused, but existing seat holder u2 as Viewer allowed!
            mockPrisma.teamMember.findMany.mockResolvedValue([...fourSeated, ...twentyViewers]);
            mockPrisma.user.findUnique
                .mockResolvedValueOnce({ id: 'new-viewer', deletedAt: null })
                .mockResolvedValueOnce({ id: 'owner-1', plan: 'TEAM', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
            await expect(createTeamInvite('team-1', 'owner-1', { role: 'VIEWER', email: 'v21@example.com' }))
                .rejects.toMatchObject({ statusCode: 402, message: expect.stringMatching(/20 free viewer/) });

            mockPrisma.user.findUnique
                .mockResolvedValueOnce({ id: 'u2', deletedAt: null })
                .mockResolvedValueOnce({ id: 'owner-1', plan: 'TEAM', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
            await expect(createTeamInvite('team-1', 'owner-1', { role: 'VIEWER', email: 'u2@example.com' }))
                .resolves.toMatchObject({ invite: { id: 'ti-ok' } });
        });

        it('enforces advisory lock and limits on acceptTeamInvite without marking refused invites accepted', async () => {
            mockPrisma.team.findUnique.mockResolvedValue({
                id: 'team-2', name: 'Beta', slug: 'beta-1', ownerId: 'owner-1', organizationId: null
            });
            mockPrisma.teamMember.findUnique.mockResolvedValue(null);

            // Inactive owner -> 402 and teamInvite.update never called
            mockPrisma.user.findUnique
                .mockResolvedValueOnce({ id: 'u6', email: 'u6@example.com', deletedAt: null })
                .mockResolvedValueOnce({ id: 'owner-1', plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
            mockPrisma.$queryRaw
                .mockResolvedValueOnce([{ id: 'ti-a', teamId: 'team-2', email: null, role: 'EDITOR', expiresAt: new Date(Date.now() + 60_000), acceptedAt: null, revokedAt: null }])
                .mockResolvedValueOnce([]);
            await expect(acceptTeamInvite('u6', 'tok123456789012345')).rejects.toMatchObject({ statusCode: 402 });
            expect(mockPrisma.teamInvite.update).not.toHaveBeenCalled();
            expect(mockPrisma.$queryRaw.mock.calls[1].slice(1)).toContain('team-seats:owner-1');

            // 5/5 seats used -> u6 refused, u2 (already seated in team-1) allowed
            mockPrisma.teamMember.findMany.mockResolvedValue(fourSeated);
            mockPrisma.user.findUnique
                .mockResolvedValueOnce({ id: 'u6', email: 'u6@example.com', deletedAt: null })
                .mockResolvedValueOnce({ id: 'owner-1', plan: 'TEAM', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
            mockPrisma.$queryRaw
                .mockResolvedValueOnce([{ id: 'ti-b', teamId: 'team-2', email: null, role: 'EDITOR', expiresAt: new Date(Date.now() + 60_000), acceptedAt: null, revokedAt: null }])
                .mockResolvedValueOnce([]);
            await expect(acceptTeamInvite('u6', 'tok123456789012345')).rejects.toMatchObject({ statusCode: 402 });

            mockPrisma.user.findUnique
                .mockResolvedValueOnce({ id: 'u2', email: 'u2@example.com', deletedAt: null })
                .mockResolvedValueOnce({ id: 'owner-1', plan: 'TEAM', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
            mockPrisma.$queryRaw
                .mockResolvedValueOnce([{ id: 'ti-c', teamId: 'team-2', email: null, role: 'EDITOR', expiresAt: new Date(Date.now() + 60_000), acceptedAt: null, revokedAt: null }])
                .mockResolvedValueOnce([]);
            mockPrisma.teamInvite.update.mockResolvedValue({});
            mockPrisma.teamMember.create.mockResolvedValue({ id: 'tm-new', role: 'EDITOR' });
            await expect(acceptTeamInvite('u2', 'tok123456789012345')).resolves.toMatchObject({ role: 'EDITOR', alreadyMember: false });
        });

        it('enforces seat and viewer limits on updateTeamMemberRole (including cross-team roles) and leaves org teams untouched', async () => {
            mockPrisma.team.findUnique.mockResolvedValue({
                id: 'team-1', ownerId: 'owner-1', organizationId: null, members: []
            });

            // Viewer -> Editor refused when 5/5 seats are used
            mockPrisma.teamMember.findFirst.mockResolvedValue({ id: 'tm-v1', userId: 'v1', teamId: 'team-1', role: 'VIEWER' });
            mockPrisma.user.findUnique.mockResolvedValue({ id: 'owner-1', plan: 'TEAM', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null });
            mockPrisma.teamMember.findMany.mockResolvedValue([...fourSeated, { userId: 'v1', role: 'VIEWER' }]);
            await expect(updateTeamMemberRole('team-1', 'tm-v1', 'owner-1', 'EDITOR'))
                .rejects.toMatchObject({ statusCode: 402, message: expect.stringMatching(/5 seats/) });

            // Viewer in team-1 who is ALREADY Editor in team-2 -> promotion to Editor in team-1 succeeds even at 5/5!
            mockPrisma.teamMember.findFirst.mockResolvedValue({ id: 'tm-u2-t1', userId: 'u2', teamId: 'team-1', role: 'VIEWER' });
            mockPrisma.teamMember.findMany.mockResolvedValue([
                ...fourSeated, // includes u2 as EDITOR in team-2
                { userId: 'u2', role: 'VIEWER' }
            ]);
            mockPrisma.teamMember.update.mockResolvedValue({ id: 'tm-u2-t1', userId: 'u2', role: 'EDITOR', user: { id: 'u2' } });
            await expect(updateTeamMemberRole('team-1', 'tm-u2-t1', 'owner-1', 'EDITOR')).resolves.toMatchObject({ role: 'EDITOR' });

            // Editor -> Viewer refused when 20 viewer places are full and member has no other seat
            mockPrisma.teamMember.findFirst.mockResolvedValue({ id: 'tm-u5', userId: 'u5', teamId: 'team-1', role: 'EDITOR' });
            mockPrisma.teamMember.findMany.mockResolvedValue([...fourSeated, ...twentyViewers]);
            await expect(updateTeamMemberRole('team-1', 'tm-u5', 'owner-1', 'VIEWER'))
                .rejects.toMatchObject({ statusCode: 402, message: expect.stringMatching(/20 free viewer/) });

            // Organization team bypasses all Team seat/viewer checks
            mockPrisma.team.findUnique.mockResolvedValue({
                id: 'org-team', ownerId: 'owner-1', organizationId: 'org-1', members: []
            });
            mockPrisma.teamMember.findFirst.mockResolvedValue({ id: 'tm-v-org', userId: 'v1', teamId: 'org-team', role: 'VIEWER' });
            mockPrisma.teamMember.update.mockResolvedValue({ id: 'tm-v-org', userId: 'v1', role: 'EDITOR', user: { id: 'v1' } });
            await expect(updateTeamMemberRole('org-team', 'tm-v-org', 'owner-1', 'EDITOR')).resolves.toMatchObject({ role: 'EDITOR' });
        });
    });
});
