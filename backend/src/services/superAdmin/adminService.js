import crypto from 'node:crypto';
import prisma from '../../config/prisma.js';
import { getRedisClient } from '../../config/redis.js';
import { logAuditEvent } from '../../middleware/auditLogger.js';
import logger from '../../config/logger.js';

const DEFAULT_BOOTSTRAP_EMAILS = ['aniketsahaworkspace@gmail.com'];
const ADMIN_CACHE_TTL_S = 30;
const INVITE_TTL_HOURS = 48;

export const normalizeAdminEmail = (email) => String(email || '').trim().toLowerCase();

/** One "@", no whitespace, and a dot inside the domain. Plain string checks, so input length cannot slow it down. */
export function isPlausibleEmail(value) {
    if (typeof value !== 'string' || value.length > 254 || /\s/.test(value)) return false;
    const at = value.indexOf('@');
    if (at < 1 || at !== value.lastIndexOf('@')) return false;
    const domain = value.slice(at + 1);
    const dot = domain.lastIndexOf('.');
    return dot > 0 && dot < domain.length - 1;
}

export function getBootstrapSuperAdminEmails() {
    const raw = process.env.PLATFORM_SUPER_ADMIN_EMAILS;
    if (raw === undefined) {
        return DEFAULT_BOOTSTRAP_EMAILS;
    }
    return raw
        .split(',')
        .map(normalizeAdminEmail)
        .filter(Boolean);
}

export function isBootstrapSuperAdminEmail(email) {
    const normalized = normalizeAdminEmail(email);
    if (!normalized) return false;
    return getBootstrapSuperAdminEmails().includes(normalized);
}

const adminCacheKey = (userId) => `platform:admin:${userId}`;

export async function invalidatePlatformAdminCache(userId) {
    if (!userId) return;
    const redis = getRedisClient();
    if (!redis) return;
    await redis.del(adminCacheKey(userId)).catch(() => {});
}

export function hashInviteToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

/**
 * Ensures bootstrap emails (e.g. aniketsahaworkspace@gmail.com) hold an active
 * immutable FULL_ADMIN record and personal workspace access on verified login.
 */
export async function ensureBootstrapSuperAdmin(user, { db = prisma } = {}) {
    if (!user?.id || !user?.email) return null;
    if (!isBootstrapSuperAdminEmail(user.email)) return null;

    const normalizedEmail = normalizeAdminEmail(user.email);
    const admin = await db.platformAdmin.upsert({
        where: { userId: user.id },
        create: {
            userId: user.id,
            email: normalizedEmail,
            role: 'FULL_ADMIN',
            isBootstrap: true,
            status: 'ACTIVE'
        },
        update: {
            email: normalizedEmail,
            role: 'FULL_ADMIN',
            isBootstrap: true,
            status: 'ACTIVE',
            revokedAt: null,
            revokedById: null
        },
        select: {
            id: true,
            userId: true,
            email: true,
            role: true,
            isBootstrap: true,
            status: true,
            createdAt: true
        }
    });

    if (user.hasPersonalWorkspace === false) {
        await db.user.update({
            where: { id: user.id },
            data: { hasPersonalWorkspace: true }
        }).catch(() => {});
    }

    await invalidatePlatformAdminCache(user.id);
    return admin;
}

/**
 * Fetches active PlatformAdmin status for `userId` with short-TTL Redis caching.
 */
export async function getActivePlatformAdmin(userId, { db = prisma, skipCache = false } = {}) {
    if (!userId) return null;

    const redis = !skipCache ? getRedisClient() : null;
    if (redis) {
        try {
            const cached = await redis.get(adminCacheKey(userId));
            if (cached) {
                const parsed = JSON.parse(cached);
                return parsed && parsed.status === 'ACTIVE' ? parsed : null;
            }
        } catch {
            // Fall through to Postgres
        }
    }

    const row = await db.platformAdmin.findUnique({
        where: { userId },
        select: {
            id: true,
            userId: true,
            email: true,
            role: true,
            isBootstrap: true,
            status: true,
            createdAt: true,
            user: {
                select: {
                    deletedAt: true
                }
            }
        }
    });

    if (!row || row.status !== 'ACTIVE' || row.user?.deletedAt) {
        if (redis) {
            await redis.set(adminCacheKey(userId), JSON.stringify(null), 'EX', ADMIN_CACHE_TTL_S).catch(() => {});
        }
        return null;
    }

    const activeAdmin = {
        id: row.id,
        userId: row.userId,
        email: row.email,
        role: row.role,
        isBootstrap: row.isBootstrap,
        status: row.status,
        createdAt: row.createdAt
    };

    if (redis) {
        await redis.set(adminCacheKey(userId), JSON.stringify(activeAdmin), 'EX', ADMIN_CACHE_TTL_S).catch(() => {});
    }

    return activeAdmin;
}

/**
 * Lists active/revoked super admins, pending invites, and recent admin governance logs.
 */
export async function listPlatformAdminsOverview({ db = prisma } = {}) {
    const now = new Date();
    const [admins, invites, recentGovernanceLogs] = await Promise.all([
        db.platformAdmin.findMany({
            orderBy: [{ isBootstrap: 'desc' }, { createdAt: 'asc' }],
            select: {
                id: true,
                userId: true,
                email: true,
                role: true,
                isBootstrap: true,
                status: true,
                createdAt: true,
                revokedAt: true
            }
        }),
        db.platformAdminInvite.findMany({
            where: {
                acceptedAt: null,
                revokedAt: null,
                expiresAt: { gt: now }
            },
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                email: true,
                role: true,
                expiresAt: true,
                createdAt: true
            }
        }),
        db.auditLog.findMany({
            where: {
                action: {
                    startsWith: 'PLATFORM_'
                }
            },
            orderBy: { createdAt: 'desc' },
            take: 25,
            select: {
                id: true,
                action: true,
                resource: true,
                status: true,
                metadata: true,
                createdAt: true
            }
        })
    ]);

    return {
        admins,
        pendingInvites: invites,
        recentEvents: recentGovernanceLogs
    };
}

/**
 * Creates a single-use SHA-256 hashed Super Admin invitation bound to an exact email.
 */
export async function createPlatformAdminInvite({
    email,
    role = 'VIEWER',
    invitedById,
    ipAddress = null,
    userAgent = null,
    db = prisma
}) {
    const normalizedEmail = normalizeAdminEmail(email);
    if (!isPlausibleEmail(normalizedEmail)) {
        const error = new Error('A valid email address is required.');
        error.statusCode = 400;
        throw error;
    }

    const normalizedRole = role === 'FULL_ADMIN' ? 'FULL_ADMIN' : 'VIEWER';

    const existingAdmin = await db.platformAdmin.findUnique({
        where: { email: normalizedEmail },
        select: { id: true, status: true }
    });
    if (existingAdmin && existingAdmin.status === 'ACTIVE') {
        const error = new Error(`${normalizedEmail} is already an active Super Admin.`);
        error.statusCode = 409;
        throw error;
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashInviteToken(rawToken);
    const expiresAt = new Date(Date.now() + INVITE_TTL_HOURS * 60 * 60 * 1000);

    const invite = await db.$transaction(async (tx) => {
        await tx.platformAdminInvite.updateMany({
            where: {
                email: normalizedEmail,
                acceptedAt: null,
                revokedAt: null
            },
            data: { revokedAt: new Date() }
        });

        return await tx.platformAdminInvite.create({
            data: {
                email: normalizedEmail,
                role: normalizedRole,
                tokenHash,
                invitedById,
                expiresAt
            },
            select: {
                id: true,
                email: true,
                role: true,
                expiresAt: true,
                createdAt: true
            }
        });
    });

    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3001').replace(/\/$/, '');
    const inviteUrl = `${frontendUrl}/admin/invite?token=${encodeURIComponent(rawToken)}`;

    await logAuditEvent({
        userId: invitedById,
        action: 'PLATFORM_ADMIN_INVITE_CREATED',
        resource: 'PlatformAdminInvite',
        resourceId: invite.id,
        ipAddress,
        userAgent,
        status: 'success',
        metadata: { targetEmail: normalizedEmail, role: normalizedRole }
    });

    return { invite, inviteUrl };
}

/**
 * Accepts a Super Admin invite only when the authenticated user's email matches strictly.
 */
export async function acceptPlatformAdminInvite({
    token,
    userId,
    userEmail,
    ipAddress = null,
    userAgent = null,
    db = prisma
}) {
    if (!token || !userId || !userEmail) {
        const error = new Error('Invite token and signed-in account are required.');
        error.statusCode = 400;
        throw error;
    }

    const tokenHash = hashInviteToken(token);
    const invite = await db.platformAdminInvite.findUnique({
        where: { tokenHash },
        select: {
            id: true,
            email: true,
            role: true,
            invitedById: true,
            expiresAt: true,
            acceptedAt: true,
            revokedAt: true
        }
    });

    if (!invite) {
        const error = new Error('Invalid Super Admin invitation.');
        error.statusCode = 404;
        throw error;
    }
    if (invite.revokedAt) {
        const error = new Error('This Super Admin invitation was revoked.');
        error.statusCode = 410;
        throw error;
    }
    if (invite.acceptedAt) {
        const error = new Error('This Super Admin invitation has already been accepted.');
        error.statusCode = 409;
        throw error;
    }
    if (new Date() > invite.expiresAt) {
        const error = new Error('This Super Admin invitation has expired.');
        error.statusCode = 410;
        throw error;
    }

    const normalizedCallerEmail = normalizeAdminEmail(userEmail);
    if (normalizedCallerEmail !== normalizeAdminEmail(invite.email)) {
        const error = new Error(`This invitation is issued for ${invite.email}. Sign in with that email address to accept.`);
        error.statusCode = 403;
        throw error;
    }

    const now = new Date();
    const admin = await db.$transaction(async (tx) => {
        const existingBootstrap = await tx.platformAdmin.findUnique({
            where: { userId },
            select: { isBootstrap: true }
        });

        await tx.platformAdminInvite.update({
            where: { id: invite.id },
            data: { acceptedAt: now, acceptedById: userId }
        });

        return await tx.platformAdmin.upsert({
            where: { userId },
            create: {
                userId,
                email: normalizedCallerEmail,
                role: invite.role,
                isBootstrap: isBootstrapSuperAdminEmail(normalizedCallerEmail),
                status: 'ACTIVE',
                grantedById: invite.invitedById
            },
            update: {
                email: normalizedCallerEmail,
                role: existingBootstrap?.isBootstrap ? 'FULL_ADMIN' : invite.role,
                status: 'ACTIVE',
                grantedById: invite.invitedById,
                revokedAt: null,
                revokedById: null
            },
            select: {
                id: true,
                userId: true,
                email: true,
                role: true,
                isBootstrap: true,
                status: true,
                createdAt: true
            }
        });
    });

    await invalidatePlatformAdminCache(userId);
    logger.info({ msg: 'PlatformAdmin invite accepted', adminId: admin.id, role: admin.role });

    await logAuditEvent({
        userId,
        action: 'PLATFORM_ADMIN_INVITE_ACCEPTED',
        resource: 'PlatformAdmin',
        resourceId: admin.id,
        ipAddress,
        userAgent,
        status: 'success',
        metadata: { role: admin.role }
    });

    return admin;
}

export async function revokePlatformAdminInvite({
    inviteId,
    actorUserId,
    ipAddress = null,
    userAgent = null,
    db = prisma
}) {
    const invite = await db.platformAdminInvite.findUnique({
        where: { id: inviteId },
        select: { id: true, email: true, revokedAt: true, acceptedAt: true }
    });
    if (!invite) {
        const error = new Error('Invite not found.');
        error.statusCode = 404;
        throw error;
    }
    if (invite.acceptedAt) {
        const error = new Error('Accepted invites cannot be revoked; revoke the admin access instead.');
        error.statusCode = 409;
        throw error;
    }

    await db.platformAdminInvite.update({
        where: { id: inviteId },
        data: { revokedAt: new Date() }
    });

    await logAuditEvent({
        userId: actorUserId,
        action: 'PLATFORM_ADMIN_INVITE_REVOKED',
        resource: 'PlatformAdminInvite',
        resourceId: inviteId,
        ipAddress,
        userAgent,
        status: 'success',
        metadata: { targetEmail: invite.email }
    });

    return { revoked: true };
}

export async function updatePlatformAdmin({
    adminId,
    action,
    role,
    actorUserId,
    ipAddress = null,
    userAgent = null,
    db = prisma
}) {
    const target = await db.platformAdmin.findUnique({
        where: { id: adminId },
        select: { id: true, userId: true, email: true, role: true, isBootstrap: true, status: true }
    });

    if (!target) {
        const error = new Error('Super Admin record not found.');
        error.statusCode = 404;
        throw error;
    }
    if (target.isBootstrap) {
        const error = new Error('The primary bootstrap Super Admin cannot be downgraded or revoked.');
        error.statusCode = 403;
        throw error;
    }
    if (target.userId === actorUserId) {
        const error = new Error('You cannot modify or revoke your own Super Admin access.');
        error.statusCode = 400;
        throw error;
    }

    if (action === 'revoke') {
        const updated = await db.platformAdmin.update({
            where: { id: adminId },
            data: {
                status: 'REVOKED',
                revokedAt: new Date(),
                revokedById: actorUserId
            },
            select: {
                id: true,
                userId: true,
                email: true,
                role: true,
                status: true,
                revokedAt: true
            }
        });
        await invalidatePlatformAdminCache(target.userId);
        await logAuditEvent({
            userId: actorUserId,
            action: 'PLATFORM_ADMIN_REVOKED',
            resource: 'PlatformAdmin',
            resourceId: adminId,
            ipAddress,
            userAgent,
            status: 'success',
            metadata: { targetEmail: target.email }
        });
        return updated;
    }

    const nextRole = role === 'FULL_ADMIN' ? 'FULL_ADMIN' : 'VIEWER';
    const updated = await db.platformAdmin.update({
        where: { id: adminId },
        data: { role: nextRole, status: 'ACTIVE', revokedAt: null, revokedById: null },
        select: {
            id: true,
            userId: true,
            email: true,
            role: true,
            isBootstrap: true,
            status: true,
            createdAt: true
        }
    });
    await invalidatePlatformAdminCache(target.userId);
    await logAuditEvent({
        userId: actorUserId,
        action: 'PLATFORM_ADMIN_ROLE_UPDATED',
        resource: 'PlatformAdmin',
        resourceId: adminId,
        ipAddress,
        userAgent,
        status: 'success',
        metadata: { targetEmail: target.email, role: nextRole }
    });
    return updated;
}
