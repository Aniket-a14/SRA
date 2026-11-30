import crypto from 'node:crypto';
import prisma from '../config/prisma.js';
import { getRedisClient } from '../config/redis.js';
import { auditProjectAction } from '../middleware/auditLogger.js';
import { assertProjectAccess, invalidateProjectMembersCaches } from '../utils/ownership.js';

const FRONTEND_URL = () => (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');

const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export async function publishProjectRoomSignal(projectId, event, db = prisma) {
    const redis = getRedisClient();
    if (!redis || !projectId) return;
    try {
        const analyses = await db.analysis.findMany({
            where: { projectId, status: 'COMPLETED' },
            select: { id: true }
        });
        await Promise.all(
            analyses.map((a) => redis.publish(`collab:room:${a.id}`, JSON.stringify(event)).catch(() => {}))
        );
    } catch {
        // Non-fatal; active streams also re-verify membership periodically.
    }
}

export async function listProjectMembers(projectId, userId) {
    const { project, role } = await assertProjectAccess(projectId, userId, 'VIEWER');

    const [owner, members, pendingInvites] = await Promise.all([
        prisma.user.findUnique({
            where: { id: project.userId },
            select: { id: true, name: true, email: true, image: true }
        }),
        prisma.projectMember.findMany({
            where: { projectId },
            orderBy: { createdAt: 'asc' },
            include: {
                user: { select: { id: true, name: true, email: true, image: true } }
            }
        }),
        role === 'OWNER'
            ? prisma.projectInvite.findMany({
                where: {
                    projectId,
                    revokedAt: null,
                    acceptedAt: null,
                    expiresAt: { gt: new Date() }
                },
                orderBy: { createdAt: 'desc' },
                select: { id: true, email: true, role: true, expiresAt: true, createdAt: true }
            })
            : Promise.resolve([])
    ]);

    return {
        myRole: role,
        owner: owner ? { ...owner, role: 'OWNER' } : null,
        members: members.map((m) => ({
            id: m.id,
            userId: m.userId,
            role: m.role,
            createdAt: m.createdAt,
            user: m.user
        })),
        pendingInvites
    };
}

export async function createProjectInvite(projectId, userId, { role = 'EDITOR', email, expiresInDays = 7 } = {}) {
    await assertProjectAccess(projectId, userId, 'OWNER');

    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
    const normalizedEmail = email ? email.trim().toLowerCase() : null;

    const invite = await prisma.projectInvite.create({
        data: {
            projectId,
            email: normalizedEmail,
            tokenHash,
            role,
            invitedById: userId,
            expiresAt
        },
        select: {
            id: true,
            projectId: true,
            email: true,
            role: true,
            expiresAt: true,
            createdAt: true
        }
    });

    await auditProjectAction(userId, projectId, 'project.invite.create', {
        inviteId: invite.id,
        role,
        emailTargeted: Boolean(normalizedEmail)
    });

    return {
        invite,
        inviteUrl: `${FRONTEND_URL()}/projects/invite#${rawToken}`
    };
}

export async function acceptProjectInvite(userId, rawToken) {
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
            SELECT id, "projectId", email, role, "expiresAt", "acceptedAt", "acceptedById", "revokedAt"
            FROM project_invites
            WHERE "tokenHash" = ${tokenHash}
            FOR UPDATE
        `;
        const invite = rows?.[0];
        if (!invite || invite.revokedAt) {
            const err = new Error('Invite is invalid or has been revoked');
            err.statusCode = 404;
            throw err;
        }
        if (new Date(invite.expiresAt) <= new Date()) {
            const err = new Error('Invite has expired');
            err.statusCode = 410;
            throw err;
        }
        if (invite.email && invite.email.toLowerCase() !== String(user.email || '').toLowerCase()) {
            const err = new Error('This invite was issued for a different email address');
            err.statusCode = 403;
            throw err;
        }

        const project = await tx.project.findUnique({
            where: { id: invite.projectId },
            select: { id: true, name: true, userId: true }
        });
        if (!project) {
            const err = new Error('Project not found');
            err.statusCode = 404;
            throw err;
        }

        if (project.userId === userId) {
            return { projectId: project.id, projectName: project.name, role: 'OWNER', alreadyMember: true };
        }

        if (invite.acceptedAt) {
            if (invite.acceptedById !== userId) {
                const err = new Error('Invite has already been claimed');
                err.statusCode = 409;
                throw err;
            }
            const existingMember = await tx.projectMember.findUnique({
                where: { projectId_userId: { projectId: invite.projectId, userId } }
            });
            if (!existingMember) {
                const err = new Error('Your project membership was removed; ask the owner for a new invite');
                err.statusCode = 409;
                throw err;
            }
            return { projectId: project.id, projectName: project.name, role: existingMember.role, alreadyMember: true };
        }

        await tx.projectInvite.update({
            where: { id: invite.id },
            data: { acceptedAt: new Date(), acceptedById: userId }
        });

        const existingMember = await tx.projectMember.findUnique({
            where: { projectId_userId: { projectId: invite.projectId, userId } }
        });
        if (existingMember) {
            return { projectId: project.id, projectName: project.name, role: existingMember.role, alreadyMember: true };
        }

        const member = await tx.projectMember.create({
            data: {
                projectId: invite.projectId,
                userId,
                role: invite.role,
                invitedById: null
            }
        });
        return { projectId: project.id, projectName: project.name, role: member.role, alreadyMember: false };
    });

    await invalidateProjectMembersCaches(result.projectId, userId);
    await auditProjectAction(userId, result.projectId, 'project.invite.accept', { role: result.role });
    return result;
}

export async function updateProjectMemberRole(projectId, memberId, actorUserId, nextRole) {
    const { project } = await assertProjectAccess(projectId, actorUserId, 'OWNER');

    const member = await prisma.projectMember.findFirst({
        where: { id: memberId, projectId }
    });
    if (!member) {
        const err = new Error('Project member not found');
        err.statusCode = 404;
        throw err;
    }
    if (member.userId === project.userId) {
        const err = new Error('Cannot change project owner role');
        err.statusCode = 400;
        throw err;
    }

    const updated = await prisma.projectMember.update({
        where: { id: member.id },
        data: { role: nextRole },
        include: { user: { select: { id: true, name: true, email: true, image: true } } }
    });

    await invalidateProjectMembersCaches(projectId, member.userId);
    await publishProjectRoomSignal(projectId, {
        type: 'role_changed',
        userId: member.userId,
        role: nextRole
    });
    await auditProjectAction(actorUserId, projectId, 'project.member.role_update', {
        targetUserId: member.userId,
        role: nextRole
    });

    return updated;
}

export async function removeProjectMember(projectId, memberId, actorUserId) {
    const { project } = await assertProjectAccess(projectId, actorUserId, 'OWNER');

    const member = await prisma.projectMember.findFirst({
        where: { id: memberId, projectId }
    });
    if (!member) {
        const err = new Error('Project member not found');
        err.statusCode = 404;
        throw err;
    }
    if (member.userId === project.userId) {
        const err = new Error('Cannot remove project owner');
        err.statusCode = 400;
        throw err;
    }

    await prisma.projectMember.delete({ where: { id: member.id } });
    await invalidateProjectMembersCaches(projectId, member.userId);
    await publishProjectRoomSignal(projectId, {
        type: 'access_revoked',
        userId: member.userId
    });
    await auditProjectAction(actorUserId, projectId, 'project.member.remove', {
        targetUserId: member.userId
    });
}

export async function revokeProjectInvite(projectId, inviteId, actorUserId) {
    await assertProjectAccess(projectId, actorUserId, 'OWNER');

    const invite = await prisma.projectInvite.findFirst({
        where: { id: inviteId, projectId, revokedAt: null }
    });
    if (!invite) {
        const err = new Error('Invite not found');
        err.statusCode = 404;
        throw err;
    }

    await prisma.projectInvite.update({
        where: { id: invite.id },
        data: { revokedAt: new Date() }
    });
    await auditProjectAction(actorUserId, projectId, 'project.invite.revoke', { inviteId: invite.id });
}
