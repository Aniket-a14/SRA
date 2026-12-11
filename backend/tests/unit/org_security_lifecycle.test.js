import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { createHash } from 'node:crypto';
import { createFakeOrgDb, seedAcme } from '../setup/fakeOrgDb.js';

const db = createFakeOrgDb();
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: db.prisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));

const { resolveProjectAccess, resolveTeamAccess, resolveOrgAccess } = await import('../../src/utils/ownership.js');
const {
    attachTeamToOrg,
    detachTeamFromOrg,
    listAttachableTeams,
    createOrgInvite,
    acceptOrgInvite,
    updateOrgMemberRole,
    removeOrgMember,
    deleteOrganization,
    transferOrgOwnership
} = await import('../../src/services/orgService.js');
const { moveProjectWorkspace, removeTeamMember, updateTeamMemberRole } = await import('../../src/services/teamService.js');
const { ensureProjectExists } = await import('../../src/services/projectService.js');

const sha = (token) => createHash('sha256').update(token).digest('hex');
const future = () => new Date(Date.now() + 60_000);
const canSee = async (projectId, userId) => Boolean(await resolveProjectAccess(projectId, userId));
const pending = (table, filter) => db.rows[table].filter((r) => filter(r) && !r.revokedAt && !r.acceptedAt);

const orgInvite = (token, extra) => db.seed('organizationInvite', {
    organizationId: 'org',
    tokenHash: sha(token),
    email: 'outsider@acme.test',
    role: 'MEMBER',
    invitedById: 'admin',
    acceptedAt: null,
    revokedAt: null,
    expiresAt: future(),
    ...extra
})[0];

beforeEach(() => {
    seedAcme(db);
});

describe('team attachment requires team ownership', () => {
    beforeEach(() => {
        // `admin` is only a team ADMIN of lead's standalone team, and owns a second org.
        db.seed('teamMember', { teamId: 'freeTeam', userId: 'admin', role: 'ADMIN' });
        db.seed('organization', { id: 'rogue', slug: 'rogue', name: 'Rogue', ownerId: 'admin' });
    });

    it('refuses a team ADMIN who tries to attach the team to their own organization', async () => {
        await expect(attachTeamToOrg('admin', 'rogue', { teamId: 'freeTeam' })).rejects.toMatchObject({ statusCode: 403 });
        expect(db.get('team', 'freeTeam').organizationId).toBeNull();
        expect((await resolveTeamAccess('freeTeam', 'admin')).role).toBe('ADMIN');
    });

    it('offers only teams the caller owns as attachable', async () => {
        await expect(listAttachableTeams('admin', 'rogue')).resolves.toEqual([]);
    });

    it('lets the real owner detach a team from an organization they do not belong to', async () => {
        db.get('team', 'freeTeam').organizationId = 'rogue';
        await detachTeamFromOrg('lead', 'rogue', 'freeTeam');
        expect(db.get('team', 'freeTeam').organizationId).toBeNull();
    });

    it('still hides the organization from outsiders on detach', async () => {
        await expect(detachTeamFromOrg('outsider', 'org', 'orgTeam')).rejects.toMatchObject({ statusCode: 404 });
        await expect(detachTeamFromOrg('member', 'org', 'orgTeam')).rejects.toMatchObject({ statusCode: 403 });
        expect(db.get('team', 'orgTeam').organizationId).toBe('org');
    });
});

describe('leaving the organization removes the organization link', () => {
    it('detaching a team clears Project.organizationId and suite links so the org loses access', async () => {
        db.seed('analysisSuite', { id: 'suite', organizationId: 'org', teamId: null, projectId: 'orgTeamOwned' });
        await detachTeamFromOrg('owner', 'org', 'orgTeam');

        expect(db.get('project', 'orgTeamOwned').organizationId).toBeNull();
        expect(db.get('analysisSuite', 'suite').organizationId).toBeNull();
        expect(db.get('project', 'orgRoot').organizationId).toBe('org');
        for (const userId of ['owner', 'admin', 'auditor', 'approver']) {
            await expect(canSee('orgTeamOwned', userId)).resolves.toBe(false);
            await expect(canSee('teamLinked', userId)).resolves.toBe(false);
        }
        await expect(canSee('orgTeamOwned', 'teammate')).resolves.toBe(true);
    });

    it('moving an organization project out clears organizationId', async () => {
        db.seed('analysisSuite', { id: 'suite', organizationId: 'org', teamId: 'orgTeam', projectId: 'orgTeamOwned' });
        await moveProjectWorkspace({ projectId: 'orgTeamOwned', actorUserId: 'lead', nextTeamId: null });

        expect(db.get('project', 'orgTeamOwned')).toMatchObject({ teamId: null, organizationId: null, userId: 'lead' });
        expect(db.get('analysisSuite', 'suite')).toMatchObject({ organizationId: null, teamId: null });
        await expect(canSee('orgTeamOwned', 'owner')).resolves.toBe(false);
    });

    it('does not let a team ADMIN without org authority carry an org project out', async () => {
        db.seed('teamMember', { teamId: 'orgTeam', userId: 'outsider', role: 'ADMIN' });
        await expect(moveProjectWorkspace({ projectId: 'orgTeamOwned', actorUserId: 'outsider', nextTeamId: null }))
            .rejects.toMatchObject({ statusCode: 403 });
        expect(db.get('project', 'orgTeamOwned')).toMatchObject({ teamId: 'orgTeam', organizationId: 'org' });
    });

    it('keeps the organization link on a move between teams of the same organization', async () => {
        db.seed('team', { id: 'orgTeam2', name: 'Two', ownerId: 'lead', organizationId: 'org' });
        await moveProjectWorkspace({ projectId: 'orgTeamOwned', actorUserId: 'lead', nextTeamId: 'orgTeam2' });
        expect(db.get('project', 'orgTeamOwned')).toMatchObject({ teamId: 'orgTeam2', organizationId: 'org' });
    });
});

describe('removing an organization member revokes everything they held there', () => {
    beforeEach(() => {
        db.seed('teamMember', { teamId: 'orgTeam', userId: 'member2', role: 'ADMIN' });
        db.seed('teamMember', { teamId: 'freeTeam', userId: 'member2', role: 'EDITOR' });
        db.seed('team', { id: 'theirTeam', name: 'Theirs', ownerId: 'member2', organizationId: 'org' });
        db.seed('teamMember', { teamId: 'theirTeam', userId: 'member2', role: 'OWNER' });
        db.seed('projectMember', { projectId: 'teamLinked', userId: 'member2', role: 'EDITOR' });
        db.seed('projectMember', { projectId: 'shared', userId: 'member2', role: 'VIEWER' });
        orgInvite('their-org-invite-token', { invitedById: 'member2' });
        db.seed('teamInvite', { teamId: 'orgTeam', invitedById: 'member2', role: 'EDITOR', revokedAt: null, acceptedAt: null });
        db.seed('teamInvite', { teamId: 'freeTeam', invitedById: 'member2', role: 'VIEWER', revokedAt: null, acceptedAt: null });
        db.seed('projectInvite', { projectId: 'orgRoot', invitedById: 'member2', revokedAt: null, acceptedAt: null });
        db.seed('knowledgeChunk', { id: 'chunk', userId: 'member2', sourceAnalysisId: 'doc-orgRoot' });
    });

    it('revokes memberships, grants and invites and hands custody to the org owner', async () => {
        await removeOrgMember('admin', 'org', 'member2');

        for (const projectId of ['orgRoot', 'orgTeamOwned', 'teamLinked']) {
            await expect(canSee(projectId, 'member2')).resolves.toBe(false);
        }
        expect(db.get('team', 'theirTeam').ownerId).toBe('owner');
        expect(db.rows.teamMember.filter((m) => m.teamId === 'theirTeam')).toEqual([
            expect.objectContaining({ userId: 'owner', role: 'OWNER' })
        ]);
        expect(db.get('project', 'orgRoot').userId).toBe('owner');
        expect(db.get('project', 'orgTeamOwned').userId).toBe('owner');
        expect(db.get('analysis', 'doc-orgRoot').userId).toBe('owner');
        expect(db.get('analysis', 'doc-orgTeamOwned').userId).toBe('owner');
        expect(db.get('knowledgeChunk', 'chunk').userId).toBe('owner');
        expect(pending('organizationInvite', (r) => r.invitedById === 'member2')).toEqual([]);
        expect(pending('teamInvite', (r) => r.teamId === 'orgTeam')).toEqual([]);
        expect(pending('projectInvite', (r) => r.projectId === 'orgRoot')).toEqual([]);
    });

    it('leaves their access outside the organization alone', async () => {
        await removeOrgMember('admin', 'org', 'member2');
        await expect(canSee('shared', 'member2')).resolves.toBe(true);
        await expect(canSee('freeProject', 'member2')).resolves.toBe(true);
        expect(pending('teamInvite', (r) => r.teamId === 'freeTeam')).toHaveLength(1);
    });
});

describe('invites cannot outlive the inviter authority', () => {
    it.each(['ADMIN', 'STANDARDS_ARCHITECT', 'APPROVER', 'AUDITOR'])('requires an email for a %s invite', async (role) => {
        await expect(createOrgInvite('owner', 'org', { role })).rejects.toMatchObject({ statusCode: 400, code: 'INVITE_EMAIL_REQUIRED' });
    });

    it('still issues an open MEMBER link', async () => {
        const invite = await createOrgInvite('owner', 'org', { role: 'MEMBER' });
        // In the fragment, so the token is never sent to a server or written to its logs.
        expect(new URL(invite.inviteUrl).hash).toBe(`#${invite.token}`);
        expect(new URL(invite.inviteUrl).search).toBe('');
    });

    it('never issues an OWNER invite', async () => {
        await expect(createOrgInvite('owner', 'org', { role: 'OWNER', email: 'x@acme.test' })).rejects.toMatchObject({ statusCode: 400 });
    });

    it.each([
        ['the inviter was demoted', { role: 'MEMBER' }, () => { db.rows.organizationMember.find((m) => m.userId === 'admin').role = 'MEMBER'; }],
        ['the inviter no longer exists', { invitedById: null }, () => {}],
        ['an ADMIN invite was issued by a non-owner', { role: 'ADMIN' }, () => {}],
        ['a privileged invite carries no email', { role: 'APPROVER', email: null }, () => {}],
        ['the invite was revoked', { revokedAt: new Date() }, () => {}]
    ])('refuses acceptance when %s', async (_label, extra, mutate) => {
        orgInvite('invite-token-value', extra);
        mutate();
        await expect(acceptOrgInvite('outsider', 'invite-token-value')).rejects.toHaveProperty('statusCode');
        await expect(resolveOrgAccess('org', 'outsider')).resolves.toBeNull();
    });

    it('accepts an invite whose inviter still holds the authority', async () => {
        orgInvite('invite-token-value', { role: 'APPROVER' });
        await expect(acceptOrgInvite('outsider', 'invite-token-value')).resolves.toMatchObject({ membership: { role: 'APPROVER' } });
    });

    it('revokes pending invites when their author is demoted below ADMIN', async () => {
        orgInvite('invite-token-value');
        db.seed('teamInvite', { teamId: 'orgTeam', invitedById: 'admin', role: 'EDITOR', revokedAt: null, acceptedAt: null });
        db.seed('projectInvite', { projectId: 'orgRoot', invitedById: 'admin', revokedAt: null, acceptedAt: null });

        await updateOrgMemberRole('owner', 'org', 'admin', 'MEMBER');

        expect(pending('organizationInvite', (r) => r.invitedById === 'admin')).toEqual([]);
        expect(pending('teamInvite', (r) => r.invitedById === 'admin')).toEqual([]);
        expect(pending('projectInvite', (r) => r.invitedById === 'admin')).toEqual([]);
    });

    it('revokes team invites when the author is removed from or demoted in the team', async () => {
        const [first] = db.seed('teamMember', { teamId: 'freeTeam', userId: 'admin', role: 'ADMIN' });
        const [second] = db.seed('teamMember', { teamId: 'freeTeam', userId: 'teammate', role: 'ADMIN' });
        db.seed('teamInvite', { teamId: 'freeTeam', invitedById: 'admin', role: 'EDITOR', revokedAt: null, acceptedAt: null });
        db.seed('teamInvite', { teamId: 'freeTeam', invitedById: 'teammate', role: 'EDITOR', revokedAt: null, acceptedAt: null });

        await removeTeamMember('freeTeam', first.id, 'lead');
        await updateTeamMemberRole('freeTeam', second.id, 'lead', 'VIEWER');

        expect(pending('teamInvite', (r) => r.teamId === 'freeTeam')).toEqual([]);
    });
});

describe('moving a member between viewer and person', () => {
    const people = () => db.rows.organizationMember.filter((m) => m.organizationId === 'org' && m.role !== 'AUDITOR').length;
    const viewers = () => db.rows.organizationMember.filter((m) => m.organizationId === 'org' && m.role === 'AUDITOR').length;

    it('refuses to make an Auditor a person when every paid seat is taken, and changes nothing', async () => {
        db.seed('organizationBilling', { organizationId: 'org', status: 'ACTIVE', dodoSubscriptionId: 'sub_1', seatLimit: people() });
        await expect(updateOrgMemberRole('owner', 'org', 'auditor', 'MEMBER')).rejects.toMatchObject({ statusCode: 403, code: 'SEAT_LIMIT_REACHED' });
        expect(db.rows.organizationMember.find((m) => m.userId === 'auditor').role).toBe('AUDITOR');
    });

    it('lets an Auditor become a person once a seat is free', async () => {
        db.seed('organizationBilling', { organizationId: 'org', status: 'ACTIVE', dodoSubscriptionId: 'sub_1', seatLimit: people() + 1 });
        await updateOrgMemberRole('owner', 'org', 'auditor', 'MEMBER');
        expect(db.rows.organizationMember.find((m) => m.userId === 'auditor').role).toBe('MEMBER');
    });

    it('making a person an Auditor frees their seat and is allowed while viewers have room', async () => {
        db.seed('organizationBilling', { organizationId: 'org', status: 'ACTIVE', dodoSubscriptionId: 'sub_1', seatLimit: people() });
        const before = people();
        await updateOrgMemberRole('owner', 'org', 'approver', 'AUDITOR');
        expect(people()).toBe(before - 1);
    });

    it('refuses to add a 31st viewer by role change', async () => {
        for (let i = viewers(); i < 30; i++) db.seed('organizationMember', { organizationId: 'org', userId: `viewer-${i}`, role: 'AUDITOR' });
        expect(viewers()).toBe(30);
        await expect(updateOrgMemberRole('owner', 'org', 'approver', 'AUDITOR')).rejects.toMatchObject({ statusCode: 403, code: 'VIEWER_LIMIT_REACHED' });
    });
});

describe('deleting an organization', () => {
    it('hands non-team org projects and their documents to the org owner, not their creators', async () => {
        await deleteOrganization('owner', 'org');

        expect(db.get('project', 'orgRoot').userId).toBe('owner');
        expect(db.get('analysis', 'doc-orgRoot').userId).toBe('owner');
        expect(db.get('project', 'stale').userId).toBe('owner');
        // Team projects stay governed by their surviving team.
        expect(db.get('project', 'teamLinked').userId).toBe('teammate');
        expect(db.get('team', 'orgTeam').organizationId).toBeNull();
    });
});

describe('ownership transfer and viewers', () => {
    const people = () => db.rows.organizationMember.filter((m) => m.organizationId === 'org' && m.role !== 'AUDITOR').length;

    it('refuses to hand ownership to an Auditor when no paid seat is free, and changes nothing', async () => {
        db.seed('organizationBilling', { organizationId: 'org', status: 'TRIALING', dodoSubscriptionId: null, seatLimit: people() });
        await expect(transferOrgOwnership('owner', 'org', { userId: 'auditor' })).rejects.toMatchObject({ statusCode: 403, code: 'SEAT_LIMIT_REACHED' });
        expect(db.get('organization', 'org').ownerId).toBe('owner');
        expect(db.rows.organizationMember.find((m) => m.userId === 'auditor').role).toBe('AUDITOR');
    });

    it('hands ownership to an Auditor when a seat is free', async () => {
        db.seed('organizationBilling', { organizationId: 'org', status: 'TRIALING', dodoSubscriptionId: null, seatLimit: people() + 1 });
        await transferOrgOwnership('owner', 'org', { userId: 'auditor' });
        expect(db.get('organization', 'org').ownerId).toBe('auditor');
    });

    it('open person invites count against a viewer becoming a person', async () => {
        db.seed('organizationBilling', { organizationId: 'org', status: 'ACTIVE', dodoSubscriptionId: 'sub_1', seatLimit: people() + 1 });
        orgInvite('open-person-invite', { role: 'MEMBER' });
        await expect(updateOrgMemberRole('owner', 'org', 'auditor', 'MEMBER')).rejects.toMatchObject({ code: 'SEAT_LIMIT_REACHED' });
    });

    it('open viewer invites count toward the 30 viewer cap', async () => {
        const viewers = () => db.rows.organizationMember.filter((m) => m.organizationId === 'org' && m.role === 'AUDITOR').length;
        for (let i = viewers(); i < 28; i++) db.seed('organizationMember', { organizationId: 'org', userId: `viewer-${i}`, role: 'AUDITOR' });
        orgInvite('open-viewer-invite', { role: 'AUDITOR' }); // 28 members + 1 open invite = 29 viewers
        await expect(updateOrgMemberRole('owner', 'org', 'approver', 'AUDITOR')).resolves.toBeTruthy(); // the 30th
        await expect(createOrgInvite('owner', 'org', { role: 'AUDITOR', email: 'v31@acme.test' })).rejects.toMatchObject({ code: 'VIEWER_LIMIT_REACHED' });
    });
});

describe('ownership transfer', () => {
    it('makes the target OWNER, demotes the previous owner to ADMIN and drops their ADMIN invites', async () => {
        orgInvite('owner-admin-invite', { role: 'ADMIN', invitedById: 'owner' });

        await transferOrgOwnership('owner', 'org', { userId: 'member' });

        expect(db.get('organization', 'org').ownerId).toBe('member');
        await expect(resolveOrgAccess('org', 'member')).resolves.toMatchObject({ role: 'OWNER' });
        await expect(resolveOrgAccess('org', 'owner')).resolves.toMatchObject({ role: 'ADMIN' });
        expect(pending('organizationInvite', (r) => r.role === 'ADMIN')).toEqual([]);
    });

    it('is OWNER only', async () => {
        await expect(transferOrgOwnership('admin', 'org', { userId: 'member' })).rejects.toMatchObject({ statusCode: 403 });
        expect(db.get('organization', 'org').ownerId).toBe('owner');
    });

    it.each([
        ['a non-member', 'outsider', 404],
        ['the current owner', 'owner', 400]
    ])('refuses %s as the target', async (_label, userId, statusCode) => {
        await expect(transferOrgOwnership('owner', 'org', { userId })).rejects.toMatchObject({ statusCode });
        expect(db.get('organization', 'org').ownerId).toBe('owner');
    });

    it.each(['ACTIVE', 'PAST_DUE'])('is blocked while a Dodo subscription is %s, and says who to write to', async (status) => {
        db.seed('organizationBilling', { organizationId: 'org', status, dodoSubscriptionId: 'sub_1' });
        await expect(transferOrgOwnership('owner', 'org', { userId: 'member' })).rejects.toMatchObject({
            statusCode: 409,
            code: 'ORG_TRANSFER_BLOCKED_BY_BILLING',
            message: expect.stringContaining('aniketsahaworkspace@gmail.com')
        });
        expect(db.get('organization', 'org').ownerId).toBe('owner');
    });

    it.each([
        ['a trial', { status: 'TRIALING', dodoSubscriptionId: null }],
        ['a plan set up by hand', { status: 'MANUAL', dodoSubscriptionId: null }],
        ['a cancelled subscription', { status: 'CANCELED', dodoSubscriptionId: 'sub_1' }]
    ])('is allowed for %s, which no live subscription ties to the owner', async (_label, billing) => {
        db.seed('organizationBilling', { organizationId: 'org', ...billing });
        await transferOrgOwnership('owner', 'org', { userId: 'member' });
        expect(db.get('organization', 'org').ownerId).toBe('member');
    });

    it('refuses an account that is scheduled for deletion', async () => {
        db.get('user', 'member').deletedAt = new Date();
        await expect(transferOrgOwnership('owner', 'org', { userId: 'member' })).rejects.toMatchObject({ statusCode: 409 });
    });
});

describe('personal auto-created projects', () => {
    it('never reuses a same-name organization project for a personal analysis', async () => {
        db.seed('project', { id: 'orgBilling', name: 'Billing', userId: 'member', teamId: null, organizationId: 'org' });
        const projectId = await ensureProjectExists('member', null, { details: { projectName: { content: 'Billing' } } }, '');
        expect(projectId).not.toBe('orgBilling');
        expect(db.get('project', projectId).organizationId ?? null).toBeNull();
    });
});
