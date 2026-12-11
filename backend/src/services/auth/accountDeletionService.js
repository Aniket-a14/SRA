import prisma from '../../config/prisma.js';
import { getRedisClient } from '../../config/redis.js';
import logger from '../../config/logger.js';
import { evaluateOrgAccess } from '../planService.js';
import { usersWithOpenTrial } from '../orgService.js';

/**
 * Account erasure (GDPR Art. 17, CCPA right to delete), in two steps.
 *
 * There was no way to delete an account at all, and it was not merely missing — it was
 * blocked. `User → Analysis` and `KnowledgeChunk → Analysis` are both ON DELETE RESTRICT,
 * so a naive `prisma.user.delete()` fails outright for anyone who has ever finalized an
 * analysis. Hence the explicit ordering in `hardDeleteUser` rather than leaning on cascades.
 */

/** How long a deleted account can still be recovered before the data is actually gone. */
export const DELETION_GRACE_DAYS = 30;

const ORG_SUCCESSOR_ORDER = ['ADMIN', 'STANDARDS_ARCHITECT', 'APPROVER', 'MEMBER', 'AUDITOR'];

/**
 * Who inherits an organization whose owner is being erased: live accounts before ones that are
 * themselves awaiting deletion, then by role, then by tenure (`members` arrives oldest first).
 */
export function pickOrgSuccessor(members, trialHolders = new Set()) {
    // Live accounts first, then people who do not already hold an open trial (the new owner would
    // otherwise hold two), then role. Never a reason to refuse: with no better choice, anyone will do.
    const rank = (m) => (m.user?.deletedAt ? 100 : 0) + (trialHolders.has(m.userId) ? 50 : 0) + ORG_SUCCESSOR_ORDER.indexOf(m.role);
    return [...members].sort((a, b) => rank(a) - rank(b))[0] || null;
}

/**
 * Step one: mark the account deleted and end every session immediately.
 *
 * The account stops working the moment this returns — login is refused, refresh tokens are
 * rejected, and existing access tokens fail because `authMiddleware` checks the session
 * behind them. Only the erasure of the data itself waits for the grace window, so that an
 * accidental deletion (or one performed with a stolen token) is recoverable by a human
 * rather than instantly final.
 */
export async function requestAccountDeletion(userId) {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, deletedAt: true }
    });

    if (!user) {
        const error = new Error('User not found');
        error.statusCode = 404;
        throw error;
    }

    if (user.deletedAt) {
        const error = new Error('This account is already scheduled for deletion.');
        error.statusCode = 409;
        throw error;
    }

    // An organization other people work in cannot be left ownerless, and must not be taken
    // down with one account.
    const shared = typeof prisma.organization?.findMany === 'function'
        ? await prisma.organization.findMany({
            where: { ownerId: userId, members: { some: { userId: { not: userId } } } },
            select: { id: true, name: true }
        })
        : [];
    if (shared.length > 0) {
        const error = new Error(
            `You own ${shared.map((o) => `"${o.name}"`).join(', ')}, which still has other members. `
            + 'Transfer ownership or delete the organization before deleting your account.'
        );
        error.statusCode = 409;
        error.code = 'ORG_OWNERSHIP_TRANSFER_REQUIRED';
        throw error;
    }

    const deletedAt = new Date();
    const purgeAt = new Date(deletedAt.getTime() + DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000);

    const activeSessions = typeof prisma.session?.findMany === 'function'
        ? await prisma.session.findMany({ where: { userId }, select: { id: true } })
        : [];

    await prisma.$transaction([
        prisma.user.update({ where: { id: userId }, data: { deletedAt } }),
        prisma.session.deleteMany({ where: { userId } })
    ]);

    const redis = getRedisClient();
    if (redis && activeSessions.length > 0) {
        await Promise.all(
            activeSessions.map((s) => redis.del(`sess:live:${s.id}`).catch(() => {}))
        );
    }

    logger.info({ msg: 'Account deletion requested', userId, purgeAt: purgeAt.toISOString() });

    return { deletedAt: deletedAt.toISOString(), purgeAt: purgeAt.toISOString(), graceDays: DELETION_GRACE_DAYS };
}

/** Undo a deletion request inside the grace window. */
export async function cancelAccountDeletion(userId) {
    const { count } = await prisma.user.updateMany({
        where: { id: userId, deletedAt: { not: null } },
        data: { deletedAt: null }
    });

    if (count === 0) {
        const error = new Error('This account is not scheduled for deletion.');
        error.statusCode = 409;
        throw error;
    }

    logger.info({ msg: 'Account deletion cancelled', userId });
    return { restored: true };
}

/**
 * Settle every organization the departing user owns, before anything is deleted. One with
 * other members changes hands (the request is refused in that case, but a member can join or
 * ownership can move during the grace window). One with no other member is the user's own
 * data and goes with them; teams attached to it survive on their own.
 */
async function settleOwnedOrganizations(tx, userId) {
    if (typeof tx.organization?.findMany !== 'function') return;

    // Hold the rows so an invite accepted mid-purge cannot join an organization being deleted.
    if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "ownerId" = ${userId} FOR UPDATE`;
    }

    const owned = await tx.organization.findMany({
        where: { ownerId: userId },
        select: {
            id: true,
            createdAt: true,
            billing: { select: { status: true, onboardingStatus: true, trialEndsAt: true } },
            members: {
                where: { userId: { not: userId } },
                orderBy: { createdAt: 'asc' },
                select: { id: true, userId: true, role: true, user: { select: { deletedAt: true } } }
            }
        }
    });

    for (const org of owned) {
        // An organization still in its trial must not give its new owner a second open trial, so
        // prefer a member who holds none. A paid organization carries no trial, so any member will do.
        let trialHolders = new Set();
        if (org.members.length > 1 && ['trial', 'trial_ended'].includes(evaluateOrgAccess(org).reason)) {
            trialHolders = await usersWithOpenTrial(tx, org.members.map((m) => m.userId));
        }
        const successor = pickOrgSuccessor(org.members, trialHolders);
        if (successor) {
            await tx.organization.update({
                where: { id: org.id },
                data: { ownerId: successor.userId, authVersion: { increment: 1 } }
            });
            await tx.organizationMember.update({ where: { id: successor.id }, data: { role: 'OWNER' } });
            // Whoever holds an organization has had its trial; the new owner must not be able to delete
            // it and start another. The purge itself is never refused over trials.
            if (typeof tx.$executeRaw === 'function') {
                await tx.$executeRaw`UPDATE "User" SET "orgTrialUsedAt" = NOW() WHERE id = ${successor.userId} AND "orgTrialUsedAt" IS NULL`;
            }
            logger.warn({ msg: 'Organization ownership transferred during account purge', organizationId: org.id, newOwnerId: successor.userId });
        } else {
            await tx.analysisSuite.deleteMany({ where: { organizationId: org.id } });
            await tx.team.updateMany({ where: { organizationId: org.id }, data: { organizationId: null } });
            await tx.organization.delete({ where: { id: org.id } });
        }
    }
}

/**
 * Hand everything the departing user holds inside an organization to its owner: projects
 * (their own or an organization team's), analyses, the knowledge chunks and source files
 * behind them, and suites. Runs after `settleOwnedOrganizations`, so no remaining
 * organization is owned by `userId`.
 */
async function reassignOrganizationContent(tx, userId) {
    if (typeof tx.organization?.findMany !== 'function') return;

    const holds = {
        OR: [
            { userId },
            { sourceArtifacts: { some: { userId } } },
            { analyses: { some: { OR: [{ userId }, { knowledgeChunks: { some: { userId } } }, { sourceArtifacts: { some: { userId } } }] } } }
        ]
    };
    const organizations = await tx.organization.findMany({
        where: {
            OR: [
                { projects: { some: holds } },
                { teams: { some: { projects: { some: holds } } } },
                { suites: { some: { createdById: userId } } }
            ]
        },
        select: { id: true, ownerId: true }
    });

    for (const org of organizations) {
        const inOrg = { OR: [{ organizationId: org.id }, { team: { organizationId: org.id } }] };
        const heir = { userId: org.ownerId };
        await tx.knowledgeChunk.updateMany({ where: { userId, sourceAnalysis: { project: inOrg } }, data: heir });
        await tx.analysisSourceArtifact.updateMany({
            where: { userId, OR: [{ project: inOrg }, { analysis: { project: inOrg } }] },
            data: heir
        });
        await tx.analysis.updateMany({ where: { userId, project: inOrg }, data: heir });
        await tx.analysisSuite.updateMany({
            where: { createdById: userId, OR: [{ organizationId: org.id }, { project: inOrg }] },
            data: { createdById: org.ownerId }
        });
        await tx.project.updateMany({ where: { userId, ...inOrg }, data: heir });
    }
}

/** Suites outside any organization follow their team or project if it survives, else are erased. */
async function settleRemainingSuites(tx, userId) {
    if (typeof tx.analysisSuite?.findMany !== 'function') return;
    const suites = await tx.analysisSuite.findMany({
        where: { createdById: userId },
        select: { id: true, team: { select: { ownerId: true } }, project: { select: { userId: true } } }
    });
    for (const suite of suites) {
        const heir = [suite.team?.ownerId, suite.project?.userId].find((id) => id && id !== userId);
        if (heir) await tx.analysisSuite.update({ where: { id: suite.id }, data: { createdById: heir } });
        else await tx.analysisSuite.delete({ where: { id: suite.id } });
    }
}

/**
 * Step two: irreversibly remove the user and everything belonging to them.
 *
 * Shared organization and team work is not theirs to erase: it is reassigned first.
 *
 * The order is dictated by the foreign keys, not by preference:
 *
 *   KnowledgeChunk → Analysis   is RESTRICT, so chunks go before analyses
 *   Analysis(parent/root/self)  self-references, so the whole set is deleted in one
 *                               statement and Postgres resolves it within the transaction
 *   Analysis → User             is RESTRICT, so analyses go before the user
 *   Project → User              is RESTRICT, so projects go before the user
 *   Organization → owner        is RESTRICT, so owned organizations are settled first
 *   ChatMessage, Session, ApiKey, UserProviderKey cascade from the user;
 *   GraphNode/Edge cascade from the project
 *
 * AuditLog is deliberately NOT deleted: its FK is ON DELETE SET NULL, so the rows survive
 * with the subject detached. The record that something happened is retained for security
 * and accountability; the link identifying who did it is destroyed, which is what erasure
 * requires.
 */
export async function hardDeleteUser(userId) {
    return prisma.$transaction(async (tx) => {
        await settleOwnedOrganizations(tx, userId);

        // 1. Preserve shared teams if other members exist by transferring ownership to the
        // longest-tenured ADMIN (or EDITOR if no ADMIN exists).
        if (typeof tx.team?.findMany === 'function') {
            const ownedTeams = await tx.team.findMany({
                where: { ownerId: userId },
                include: {
                    ...(typeof tx.organization?.findMany === 'function'
                        ? { organization: { select: { ownerId: true } } }
                        : {}),
                    members: {
                        where: { userId: { not: userId } },
                        orderBy: { createdAt: 'asc' },
                        select: { id: true, userId: true, role: true }
                    }
                }
            });
            for (const team of ownedTeams) {
                const successor =
                    team.members.find((m) => m.role === 'ADMIN') ||
                    team.members.find((m) => m.role === 'EDITOR') ||
                    team.members[0];
                if (successor) {
                    await tx.team.update({
                        where: { id: team.id },
                        data: { ownerId: successor.userId }
                    });
                    await tx.teamMember.update({
                        where: { id: successor.id },
                        data: { role: 'OWNER' }
                    });
                } else if (team.organization) {
                    // An organization's team outlives its last member.
                    const ownerId = team.organization.ownerId;
                    await tx.team.update({ where: { id: team.id }, data: { ownerId } });
                    await tx.teamMember.upsert({
                        where: { teamId_userId: { teamId: team.id, userId: ownerId } },
                        create: { teamId: team.id, userId: ownerId, role: 'OWNER' },
                        update: { role: 'OWNER' }
                    });
                }
            }
        }

        await reassignOrganizationContent(tx, userId);

        // 2. Reassign shared team projects and analyses authored by the departing user to the
        // surviving team owner so GDPR erasure of one contributor never wipes shared team work.
        if (typeof tx.project?.findMany === 'function') {
            const teamProjects = await tx.project.findMany({
                where: { userId, teamId: { not: null } },
                select: { id: true, team: { select: { ownerId: true } } }
            });
            for (const tp of teamProjects) {
                if (tp.team?.ownerId && tp.team.ownerId !== userId) {
                    await tx.project.update({
                        where: { id: tp.id },
                        data: { userId: tp.team.ownerId }
                    });
                }
            }
        }

        const teamAnalyses = await tx.analysis.findMany({
            where: { userId, project: { teamId: { not: null } } },
            select: { id: true, project: { select: { team: { select: { ownerId: true } } } } }
        });
        for (const ta of teamAnalyses) {
            const successorOwnerId = ta.project?.team?.ownerId;
            if (successorOwnerId && successorOwnerId !== userId) {
                await tx.analysis.update({
                    where: { id: ta.id },
                    data: { userId: successorOwnerId }
                });
                if (typeof tx.knowledgeChunk?.updateMany === 'function') {
                    await tx.knowledgeChunk.updateMany({
                        where: { sourceAnalysisId: ta.id, userId },
                        data: { userId: successorOwnerId }
                    });
                }
            }
        }

        await settleRemainingSuites(tx, userId);

        const analyses = await tx.analysis.findMany({
            where: { userId },
            select: { id: true }
        });
        const analysisIds = analyses.map(a => a.id);

        let chunksDeleted = 0;
        if (analysisIds.length > 0) {
            ({ count: chunksDeleted } = await tx.knowledgeChunk.deleteMany({
                where: { sourceAnalysisId: { in: analysisIds } }
            }));
        }

        const { count: analysesDeleted } = await tx.analysis.deleteMany({ where: { userId } });
        const { count: projectsDeleted } = await tx.project.deleteMany({ where: { userId } });
        await tx.account.deleteMany({ where: { userId } });

        await tx.user.delete({ where: { id: userId } });

        return { userId, chunksDeleted, analysesDeleted, projectsDeleted };
    }, { timeout: 30000 });
}

/**
 * Purge every account whose grace window has elapsed. Driven by the existing reconciliation
 * sweep, so erasure happens on a schedule rather than depending on someone remembering.
 */
export async function purgeExpiredDeletions() {
    const cutoff = new Date(Date.now() - DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000);

    const due = await prisma.user.findMany({
        where: { deletedAt: { not: null, lte: cutoff } },
        select: { id: true }
    });

    let purged = 0;
    for (const user of due) {
        try {
            await hardDeleteUser(user.id);
            purged += 1;
            logger.info({ msg: 'Account purged after grace period', userId: user.id });
        } catch (error) {
            // One account that will not delete must not stop the rest of the sweep. It does
            // need to be loud, though — a purge that silently fails is a compliance failure
            // that looks like success.
            logger.error({ msg: 'Account purge failed', userId: user.id, error: error.message });
        }
    }

    return { due: due.length, purged };
}
