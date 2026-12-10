import crypto from 'node:crypto';
import prisma from '../config/prisma.js';
import { auditTeamAction, auditProjectAction } from '../middleware/auditLogger.js';
import { publishProjectRoomSignal } from './projectMemberService.js';
import { ErrorCodes } from '../utils/errorCodes.js';
import {
    SEAT_ROLES,
    TEAM_VIEWER_CAP,
    getTeamRoster,
    isTeamPlanActive,
    seatLimitForOwner
} from './planService.js';
import {
    assertProjectCapability,
    assertTeamAccess,
    computeTeamCapabilities,
    evaluateProjectAccess,
    projectAccessInclude,
    invalidateProjectMembersCaches,
    invalidateTeamMembersCaches,
    resolveOrgAccess,
    TEAM_ROLE_RANK
} from '../utils/ownership.js';
import {
    DASHBOARD_CACHE_TTL_S,
    invalidateVersionedUserCache,
    readVersionedUserCache,
    userTeamsCacheKeys,
    writeVersionedUserCache
} from '../utils/userCache.js';

const inFlightTeamLoads = new Map();

/** Unused invites must not outlive the authority of whoever issued them. */
async function revokeTeamInvitesBy(tx, teamId, inviterId) {
    await tx.teamInvite.updateMany({
        where: { teamId, invitedById: inviterId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: new Date() }
    });
}

const FRONTEND_URL = () => (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

function baseSlugFromName(name) {
    const cleaned = String(name || '')
        .slice(0, 120)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
    let start = 0;
    let end = cleaned.length;
    while (start < end && cleaned[start] === '-') start++;
    while (end > start && cleaned[end - 1] === '-') end--;
    return cleaned.slice(start, end).slice(0, 40) || 'team';
}

async function publishTeamRoomSignals(teamId, eventForUser, db = prisma) {
    if (!teamId || typeof db.project?.findMany !== 'function') return;
    try {
        const projects = await db.project.findMany({
            where: { teamId },
            select: { id: true }
        });
        await Promise.all(projects.map((p) => publishProjectRoomSignal(p.id, eventForUser, db)));
    } catch {
        // Non-fatal; active SSE streams also periodically re-check DB access.
    }
}

export async function listTeams(userId) {
    const cacheKeys = userTeamsCacheKeys(userId);
    const { verBefore, cached } = await readVersionedUserCache(cacheKeys);
    if (cached) return cached;

    if (inFlightTeamLoads.has(userId)) {
        return await inFlightTeamLoads.get(userId);
    }

    const loadPromise = (async () => {
        try {
            const teams = await prisma.team.findMany({
                where: {
                    OR: [
                        { ownerId: userId },
                        { members: { some: { userId } } }
                    ]
                },
                orderBy: { updatedAt: 'desc' },
                include: {
                    owner: { select: { id: true, name: true, email: true, image: true } },
                    members: {
                        where: { userId },
                        select: { role: true }
                    },
                    _count: {
                        select: { members: true, projects: true }
                    }
                }
            });

            const formatted = teams.map(({ members, ...team }) => {
                const myRole = team.ownerId === userId ? 'OWNER' : (members?.[0]?.role || 'VIEWER');
                return {
                    ...team,
                    myRole,
                    capabilities: computeTeamCapabilities(myRole)
                };
            });

            await writeVersionedUserCache(cacheKeys, verBefore, formatted, DASHBOARD_CACHE_TTL_S);
            return formatted;
        } finally {
            inFlightTeamLoads.delete(userId);
        }
    })();

    inFlightTeamLoads.set(userId, loadPromise);
    return await loadPromise;
}

async function acquireTeamSeatsLock(tx, ownerId) {
    if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`team-seats:${ownerId}`}, 0))::text AS locked`;
    }
}

function planGateError(message) {
    const err = new Error(message);
    err.statusCode = 402;
    err.code = ErrorCodes.PLAN_TRIAL_ENDED;
    return err;
}

/**
 * Checks whether adding or upgrading `targetUserId` to `targetRole` fits within the owner's
 * Team seats / viewer allowance. Must run under `team-seats:<ownerId>` lock for non-org teams.
 */
async function assertTeamCapacity(tx, ownerId, { targetUserId = null, targetRole, requireActiveOwner = true, inactiveMessage }) {
    const owner = await tx.user.findUnique({
        where: { id: ownerId },
        select: { id: true, plan: true, planPeriodEnd: true, teamExtraSeats: true, deletedAt: true }
    });
    if (requireActiveOwner && (!owner || owner.deletedAt || !isTeamPlanActive(owner))) {
        throw planGateError(inactiveMessage);
    }
    const roster = await getTeamRoster(ownerId, { db: tx });
    const seatLimit = seatLimitForOwner(owner);
    if (SEAT_ROLES.has(targetRole)) {
        if (targetUserId && roster.seatHolders.includes(targetUserId)) return;
        if (roster.seatsUsed >= seatLimit) {
            throw planGateError(
                `All ${seatLimit} seats on this Team plan are in use. Remove a member or add extra seats first.`
            );
        }
        return;
    }
    if (targetUserId && (roster.seatHolders.includes(targetUserId) || roster.viewers.includes(targetUserId))) {
        return;
    }
    if (roster.viewersUsed >= TEAM_VIEWER_CAP) {
        throw planGateError(`All ${TEAM_VIEWER_CAP} free viewer places on this Team plan are in use.`);
    }
}

export async function createTeam(userId, { name, description = null }) {
    const owner = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, plan: true, planPeriodEnd: true, deletedAt: true }
    });
    if (!owner || owner.deletedAt || !isTeamPlanActive(owner)) {
        throw planGateError('Shared workspaces come with the Team plan. Upgrade to Team to create a team.');
    }

    const trimmedName = String(name || '').trim();
    const baseSlug = baseSlugFromName(trimmedName);

    let team = null;
    for (let attempt = 0; attempt < 5; attempt++) {
        const suffix = crypto.randomBytes(3).toString('hex');
        const slug = attempt === 0 ? `${baseSlug}-${suffix}` : `${baseSlug}-${crypto.randomBytes(4).toString('hex')}`;
        try {
            team = await prisma.$transaction(async (tx) => {
                const created = await tx.team.create({
                    data: {
                        name: trimmedName,
                        slug,
                        description: description ? String(description).trim() : null,
                        ownerId: userId
                    },
                    include: {
                        owner: { select: { id: true, name: true, email: true, image: true } },
                        _count: { select: { members: true, projects: true } }
                    }
                });
                await tx.teamMember.create({
                    data: {
                        teamId: created.id,
                        userId,
                        role: 'OWNER'
                    }
                });
                return created;
            });
            break;
        } catch (err) {
            if (err?.code === 'P2002' && attempt < 4) continue;
            throw err;
        }
    }

    await Promise.all([
        auditTeamAction(userId, team.id, 'team.create', { name: team.name, slug: team.slug }),
        invalidateVersionedUserCache(userTeamsCacheKeys(userId))
    ]);
    return {
        ...team,
        _count: { ...team._count, members: Math.max(1, team._count?.members || 0) },
        myRole: 'OWNER',
        capabilities: computeTeamCapabilities('OWNER')
    };
}

export async function getTeamDetails(teamId, userId) {
    const { role, capabilities } = await assertTeamAccess(teamId, userId, 'VIEWER');

    const team = await prisma.team.findUnique({
        where: { id: teamId },
        include: {
            owner: { select: { id: true, name: true, email: true, image: true } },
            members: {
                orderBy: { createdAt: 'asc' },
                include: {
                    user: { select: { id: true, name: true, email: true, image: true } }
                }
            },
            projects: {
                orderBy: { updatedAt: 'desc' },
                include: {
                    _count: { select: { analyses: true, members: true } },
                    ...projectAccessInclude(userId)
                }
            }
        }
    });

    if (!team) {
        const err = new Error('Team not found');
        err.statusCode = 404;
        throw err;
    }

    const pendingInvites = capabilities.canInviteEditorsViewers
        ? await prisma.teamInvite.findMany({
            where: {
                teamId,
                revokedAt: null,
                acceptedAt: null,
                expiresAt: { gt: new Date() }
            },
            orderBy: { createdAt: 'desc' },
            select: { id: true, email: true, role: true, expiresAt: true, createdAt: true }
        })
        : [];

    const projects = (team.projects || []).map(({ members: directMembers, team: projTeam, organization, ...proj }) => {
        const evaluated = evaluateProjectAccess({ ...proj, members: directMembers, team: projTeam, organization }, userId);
        return {
            ...proj,
            team: projTeam ? { id: projTeam.id, name: projTeam.name, slug: projTeam.slug } : null,
            myRole: evaluated?.role || 'VIEWER',
            capabilities: evaluated?.capabilities || null
        };
    });

    return {
        id: team.id,
        name: team.name,
        slug: team.slug,
        description: team.description,
        ownerId: team.ownerId,
        createdAt: team.createdAt,
        updatedAt: team.updatedAt,
        owner: team.owner,
        myRole: role,
        capabilities,
        members: team.members.map((m) => ({
            id: m.id,
            userId: m.userId,
            role: m.userId === team.ownerId ? 'OWNER' : m.role,
            createdAt: m.createdAt,
            user: m.user
        })),
        projects,
        pendingInvites
    };
}

export async function updateTeam(teamId, userId, { name, description }) {
    const { role, capabilities } = await assertTeamAccess(teamId, userId, 'ADMIN');

    const updated = await prisma.team.update({
        where: { id: teamId },
        data: {
            ...(name !== undefined ? { name: String(name).trim() } : {}),
            ...(description !== undefined ? { description: description ? String(description).trim() : null } : {})
        },
        include: {
            owner: { select: { id: true, name: true, email: true, image: true } },
            _count: { select: { members: true, projects: true } }
        }
    });

    await Promise.all([
        auditTeamAction(userId, teamId, 'team.update', { name: updated.name }),
        invalidateTeamMembersCaches(teamId, userId)
    ]);
    return {
        ...updated,
        myRole: role,
        capabilities
    };
}

export async function deleteTeam(teamId, userId) {
    await assertTeamAccess(teamId, userId, 'OWNER');

    const team = await prisma.team.findUnique({
        where: { id: teamId },
        select: {
            id: true,
            ownerId: true,
            members: { select: { userId: true } },
            projects: { select: { id: true, userId: true } }
        }
    });
    if (!team) {
        const err = new Error('Team not found');
        err.statusCode = 404;
        throw err;
    }

    const memberIds = [...new Set([team.ownerId, ...team.members.map((m) => m.userId)])];
    const projectIds = team.projects.map((p) => p.id);

    await prisma.$transaction(async (tx) => {
        if (projectIds.length > 0) {
            if (typeof tx.knowledgeChunk?.updateMany === 'function') {
                await tx.knowledgeChunk.updateMany({
                    where: { projectId: { in: projectIds }, isActive: true },
                    data: { isActive: false, supersededAt: new Date() }
                });
            }
            if (typeof tx.graphEdge?.updateMany === 'function') {
                await tx.graphEdge.updateMany({
                    where: { projectId: { in: projectIds }, isActive: true },
                    data: { isActive: false }
                });
            }
        }
        await tx.team.delete({ where: { id: teamId } });
    });

    await invalidateTeamMembersCaches(teamId, memberIds);
    for (const pid of projectIds) {
        await invalidateProjectMembersCaches(pid, memberIds);
        for (const uid of memberIds) {
            if (uid !== team.ownerId) {
                await publishProjectRoomSignal(pid, { type: 'access_revoked', userId: uid }).catch(() => {});
            }
        }
    }

    await auditTeamAction(userId, teamId, 'team.delete', { releasedProjectCount: projectIds.length });
}

export async function createTeamInvite(teamId, userId, { role = 'EDITOR', email, expiresInDays = 7 } = {}) {
    const { team, capabilities } = await assertTeamAccess(teamId, userId, 'ADMIN');

    if (role === 'OWNER') {
        const err = new Error('Cannot issue an invite for OWNER role');
        err.statusCode = 400;
        throw err;
    }
    if (role === 'ADMIN' && !capabilities.canInviteAdmin) {
        const err = new Error('Only the team owner can invite administrators');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
    const normalizedEmail = email ? email.trim().toLowerCase() : null;

    const invite = await prisma.$transaction(async (tx) => {
        if (!team.organizationId) {
            await acquireTeamSeatsLock(tx, team.ownerId);
            const targetUser = normalizedEmail
                ? await tx.user.findUnique({ where: { email: normalizedEmail }, select: { id: true, deletedAt: true } })
                : null;
            await assertTeamCapacity(tx, team.ownerId, {
                targetUserId: targetUser && !targetUser.deletedAt ? targetUser.id : null,
                targetRole: role,
                requireActiveOwner: true,
                inactiveMessage: "This shared workspace's Team plan is not active. Its owner must renew Team to invite new members."
            });
        }
        return await tx.teamInvite.create({
            data: {
                teamId,
                email: normalizedEmail,
                tokenHash,
                role,
                invitedById: userId,
                expiresAt
            },
            select: {
                id: true,
                teamId: true,
                email: true,
                role: true,
                expiresAt: true,
                createdAt: true
            }
        });
    });

    await auditTeamAction(userId, teamId, 'team.invite.create', {
        inviteId: invite.id,
        role,
        emailTargeted: Boolean(normalizedEmail)
    });

    return {
        invite,
        inviteUrl: `${FRONTEND_URL()}/teams/invite#${rawToken}`
    };
}

export async function acceptTeamInvite(userId, rawToken) {
    const tokenHash = hashToken(rawToken);
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, deletedAt: true }
    });
    if (!user || user.deletedAt) {
        const err = new Error('Account unavailable');
        err.statusCode = 403;
        throw err;
    }

    const result = await prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw`
            SELECT id, "teamId", email, role, "expiresAt", "acceptedAt", "acceptedById", "revokedAt"
            FROM team_invites
            WHERE "tokenHash" = ${tokenHash}
            FOR UPDATE
        `;
        const invite = rows?.[0];
        if (!invite || invite.revokedAt) {
            const err = new Error('Team invite is invalid or has been revoked');
            err.statusCode = 404;
            throw err;
        }
        if (new Date(invite.expiresAt) <= new Date()) {
            const err = new Error('Team invite has expired');
            err.statusCode = 410;
            throw err;
        }
        if (invite.email && invite.email.toLowerCase() !== String(user.email || '').toLowerCase()) {
            const err = new Error('This team invite was issued for a different email address');
            err.statusCode = 403;
            err.code = 'EMAIL_MISMATCH';
            throw err;
        }

        const team = await tx.team.findUnique({
            where: { id: invite.teamId },
            select: { id: true, name: true, slug: true, ownerId: true, organizationId: true }
        });
        if (!team) {
            const err = new Error('Team not found');
            err.statusCode = 404;
            throw err;
        }

        if (team.ownerId === userId) {
            return { teamId: team.id, teamName: team.name, slug: team.slug, role: 'OWNER', alreadyMember: true };
        }

        if (invite.acceptedAt) {
            if (invite.acceptedById !== userId) {
                const err = new Error('Invite has already been claimed');
                err.statusCode = 409;
                throw err;
            }
            const existing = await tx.teamMember.findUnique({
                where: { teamId_userId: { teamId: invite.teamId, userId } }
            });
            if (!existing) {
                const err = new Error('Your team membership was removed; ask an admin for a new invite');
                err.statusCode = 409;
                throw err;
            }
            return { teamId: team.id, teamName: team.name, slug: team.slug, role: existing.role, alreadyMember: true };
        }

        const existing = await tx.teamMember.findUnique({
            where: { teamId_userId: { teamId: invite.teamId, userId } }
        });
        const nextMemberRole = existing
            ? ((TEAM_ROLE_RANK[existing.role] || 0) >= (TEAM_ROLE_RANK[invite.role] || 0)
                ? existing.role
                : invite.role)
            : invite.role;

        if (!team.organizationId && (!existing || nextMemberRole !== existing.role)) {
            await acquireTeamSeatsLock(tx, team.ownerId);
            await assertTeamCapacity(tx, team.ownerId, {
                targetUserId: userId,
                targetRole: nextMemberRole,
                requireActiveOwner: true,
                inactiveMessage: "This shared workspace's Team plan is not active, so new members cannot join right now."
            });
        }

        await tx.teamInvite.update({
            where: { id: invite.id },
            data: { acceptedAt: new Date(), acceptedById: userId }
        });

        if (existing) {
            if (nextMemberRole !== existing.role) {
                await tx.teamMember.update({
                    where: { id: existing.id },
                    data: { role: nextMemberRole }
                });
            }
            return { teamId: team.id, teamName: team.name, slug: team.slug, role: nextMemberRole, alreadyMember: true };
        }

        const member = await tx.teamMember.create({
            data: {
                teamId: invite.teamId,
                userId,
                role: invite.role,
                invitedById: null
            }
        });
        return { teamId: team.id, teamName: team.name, slug: team.slug, role: member.role, alreadyMember: false };
    });

    await invalidateTeamMembersCaches(result.teamId, userId);
    await auditTeamAction(userId, result.teamId, 'team.invite.accept', { role: result.role });
    return result;
}

export async function updateTeamMemberRole(teamId, memberId, actorUserId, nextRole) {
    const { team, capabilities } = await assertTeamAccess(teamId, actorUserId, 'ADMIN');

    if (nextRole === 'OWNER') {
        const err = new Error('Use team ownership transfer to assign OWNER');
        err.statusCode = 400;
        throw err;
    }

    const member = await prisma.teamMember.findFirst({
        where: { id: memberId, teamId }
    });
    if (!member) {
        const err = new Error('Team member not found');
        err.statusCode = 404;
        throw err;
    }
    if (member.userId === team.ownerId) {
        const err = new Error('Cannot modify team owner role');
        err.statusCode = 400;
        throw err;
    }
    if ((member.role === 'ADMIN' || nextRole === 'ADMIN') && !capabilities.canManageAdmins) {
        const err = new Error('Only the team owner can manage administrator roles');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    const updated = await prisma.$transaction(async (tx) => {
        if (!team.organizationId && member.role !== nextRole) {
            await acquireTeamSeatsLock(tx, team.ownerId);
            const wasSeat = SEAT_ROLES.has(member.role);
            const willBeSeat = SEAT_ROLES.has(nextRole);
            if (!wasSeat && willBeSeat) {
                await assertTeamCapacity(tx, team.ownerId, {
                    targetUserId: member.userId,
                    targetRole: nextRole,
                    requireActiveOwner: false
                });
            } else if (wasSeat && !willBeSeat) {
                const roster = await getTeamRoster(team.ownerId, { db: tx });
                const holdsOtherSeat = (roster.seatCountByUserId.get(member.userId) || 0) > 1;
                if (!holdsOtherSeat && roster.viewersUsed >= TEAM_VIEWER_CAP) {
                    throw planGateError(`All ${TEAM_VIEWER_CAP} free viewer places on this Team plan are in use.`);
                }
            }
        }
        const next = await tx.teamMember.update({
            where: { id: member.id },
            data: { role: nextRole },
            include: { user: { select: { id: true, name: true, email: true, image: true } } }
        });
        if (member.role === 'ADMIN' && nextRole !== 'ADMIN') {
            await revokeTeamInvitesBy(tx, teamId, member.userId);
        }
        return next;
    });

    await invalidateTeamMembersCaches(teamId, member.userId);
    await publishTeamRoomSignals(teamId, {
        type: 'role_changed',
        userId: member.userId,
        role: nextRole
    });
    await auditTeamAction(actorUserId, teamId, 'team.member.role_update', {
        targetUserId: member.userId,
        previousRole: member.role,
        role: nextRole
    });

    return updated;
}

async function detachTeamMembershipTx(tx, team, targetUserId) {
    await tx.project.updateMany({
        where: { teamId: team.id, userId: targetUserId },
        data: { userId: team.ownerId }
    });
    await tx.teamMember.deleteMany({
        where: { teamId: team.id, userId: targetUserId }
    });
    await revokeTeamInvitesBy(tx, team.id, targetUserId);
}

async function notifyUserAfterTeamLoss(teamId, targetUserId) {
    await invalidateTeamMembersCaches(teamId, targetUserId);
    const projects = await prisma.project.findMany({
        where: { teamId },
        select: {
            id: true,
            members: {
                where: { userId: targetUserId },
                select: { role: true }
            }
        }
    });
    await Promise.all(
        projects.map((p) => {
            const direct = p.members?.[0];
            if (direct) {
                return publishProjectRoomSignal(p.id, {
                    type: 'role_changed',
                    userId: targetUserId,
                    role: direct.role
                });
            }
            return publishProjectRoomSignal(p.id, {
                type: 'access_revoked',
                userId: targetUserId
            });
        })
    );
}

export async function removeTeamMember(teamId, memberId, actorUserId) {
    const { team, capabilities } = await assertTeamAccess(teamId, actorUserId, 'ADMIN');

    const member = await prisma.teamMember.findFirst({
        where: { id: memberId, teamId }
    });
    if (!member) {
        const err = new Error('Team member not found');
        err.statusCode = 404;
        throw err;
    }
    if (member.userId === team.ownerId) {
        const err = new Error('Cannot remove team owner');
        err.statusCode = 400;
        throw err;
    }
    if (member.role === 'ADMIN' && !capabilities.canManageAdmins) {
        const err = new Error('Only the team owner can remove an administrator');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    await prisma.$transaction(async (tx) => {
        await detachTeamMembershipTx(tx, team, member.userId);
    });

    await notifyUserAfterTeamLoss(teamId, member.userId);
    await auditTeamAction(actorUserId, teamId, 'team.member.remove', { targetUserId: member.userId });
}

export async function leaveTeam(teamId, userId) {
    const { team } = await assertTeamAccess(teamId, userId, 'VIEWER');
    if (team.ownerId === userId) {
        const err = new Error('Team owner cannot leave without deleting or transferring the team');
        err.statusCode = 400;
        throw err;
    }

    await prisma.$transaction(async (tx) => {
        await detachTeamMembershipTx(tx, team, userId);
    });

    await notifyUserAfterTeamLoss(teamId, userId);
    await auditTeamAction(userId, teamId, 'team.member.leave', { targetUserId: userId });
}

export async function revokeTeamInvite(teamId, inviteId, actorUserId) {
    await assertTeamAccess(teamId, actorUserId, 'ADMIN');

    const invite = await prisma.teamInvite.findFirst({
        where: { id: inviteId, teamId, revokedAt: null }
    });
    if (!invite) {
        const err = new Error('Invite not found');
        err.statusCode = 404;
        throw err;
    }

    await prisma.teamInvite.update({
        where: { id: invite.id },
        data: { revokedAt: new Date() }
    });
    await auditTeamAction(actorUserId, teamId, 'team.invite.revoke', { inviteId: invite.id });
}

/**
 * Single authoritative workspace transfer path shared by /projects/:id and /teams/:id/projects.
 * Serializes against concurrent moves with FOR UPDATE and invalidates all old + new collaborators.
 */
export async function moveProjectWorkspace({ projectId, actorUserId, nextTeamId = null, expectedTeamId }) {
    const normalizedNextTeamId = nextTeamId || null;
    let nextOrganizationId = null;
    if (normalizedNextTeamId) {
        const { team } = await assertTeamAccess(normalizedNextTeamId, actorUserId, 'EDITOR');
        nextOrganizationId = team.organizationId || null;
    }

    const access = await assertProjectCapability(projectId, actorUserId, 'canMoveProject');
    const sourceTeamId = access.project.teamId || null;

    if (sourceTeamId === normalizedNextTeamId) {
        return access.project;
    }

    if (expectedTeamId !== undefined && sourceTeamId !== (expectedTeamId || null)) {
        const err = new Error('Project workspace changed concurrently');
        err.statusCode = 409;
        err.code = 'WORKSPACE_CONFLICT';
        throw err;
    }

    // Project.organizationId grants org access by itself, so a move out of the organization has
    // to clear it. That takes the same authority as detaching the whole team.
    const currentOrganizationId = access.project.organizationId || null;
    const leavingOrganizationId = currentOrganizationId !== nextOrganizationId ? currentOrganizationId : null;
    if (leavingOrganizationId && access.project.team?.ownerId !== actorUserId) {
        const organization = await resolveOrgAccess(leavingOrganizationId, actorUserId);
        if (!organization?.capabilities.canManageTeams) {
            const err = new Error('Only an organization admin or the team owner can move this project out of the organization');
            err.statusCode = 403;
            err.code = 'FORBIDDEN';
            throw err;
        }
    }

    // Snapshot all affected users BEFORE the move completes so detached team users are invalidated.
    const preAffectedIds = new Set([actorUserId, access.project.userId]);
    if (sourceTeamId) {
        const srcTeam = await prisma.team.findUnique({
            where: { id: sourceTeamId },
            select: { ownerId: true, members: { select: { userId: true } } }
        });
        if (srcTeam?.ownerId) preAffectedIds.add(srcTeam.ownerId);
        for (const m of srcTeam?.members || []) preAffectedIds.add(m.userId);
    }
    if (leavingOrganizationId && typeof prisma.organizationMember?.findMany === 'function') {
        const orgMembers = await prisma.organizationMember.findMany({
            where: { organizationId: leavingOrganizationId },
            select: { userId: true }
        });
        for (const m of orgMembers) preAffectedIds.add(m.userId);
    }

    const updated = await prisma.$transaction(async (tx) => {
        if (typeof tx.$queryRaw === 'function') {
            const rows = await tx.$queryRaw`SELECT id, "teamId" FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
            const liveRow = rows?.[0];
            if (!liveRow) {
                const err = new Error('Project not found');
                err.statusCode = 404;
                throw err;
            }
            if ((liveRow.teamId || null) !== sourceTeamId) {
                const err = new Error('Project workspace changed concurrently');
                err.statusCode = 409;
                err.code = 'WORKSPACE_CONFLICT';
                throw err;
            }
        }

        // When detaching from a team into Personal, ensure the recipient (`userId`) is the
        // actor performing the authorized detach unless the existing `userId` is already a personal recipient.
        const nextOwnerUserId = !normalizedNextTeamId && sourceTeamId
            ? actorUserId
            : access.project.userId;

        if (leavingOrganizationId) {
            await tx.analysisSuite.updateMany({
                where: { projectId, organizationId: leavingOrganizationId },
                data: { organizationId: null, teamId: normalizedNextTeamId }
            });
        }

        return await tx.project.update({
            where: { id: projectId },
            data: {
                teamId: normalizedNextTeamId,
                userId: nextOwnerUserId,
                ...(leavingOrganizationId ? { organizationId: null } : {})
            },
            include: {
                team: { select: { id: true, name: true, slug: true } },
                _count: { select: { analyses: true, members: true } }
            }
        });
    });

    await invalidateProjectMembersCaches(projectId, [...preAffectedIds]);
    if (sourceTeamId) {
        for (const uid of preAffectedIds) {
            if (uid !== updated.userId) {
                await publishProjectRoomSignal(projectId, { type: 'role_changed', userId: uid }).catch(() => {});
            }
        }
    }

    await auditProjectAction(actorUserId, projectId, 'project.workspace.move', {
        fromTeamId: sourceTeamId,
        toTeamId: normalizedNextTeamId
    });
    if (normalizedNextTeamId) {
        await auditTeamAction(actorUserId, normalizedNextTeamId, 'team.project.attach', {
            projectId,
            fromTeamId: sourceTeamId
        });
    } else if (sourceTeamId) {
        await auditTeamAction(actorUserId, sourceTeamId, 'team.project.detach', { projectId });
    }

    return updated;
}
