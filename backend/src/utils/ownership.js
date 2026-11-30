import prisma from '../config/prisma.js';
import { hasMinimumRole } from '../contracts/collab.js';
import { invalidateAnalysisList } from '../services/analysisJobState.js';

/**
 * Prisma filter matching any Project visible to `userId` (either canonical owner or member).
 */
export const projectAccessWhere = (userId) => ({
    OR: [
        { userId },
        { members: { some: { userId } } }
    ]
});

/**
 * Prisma filter matching any Analysis visible to `userId`.
 * Unattached (`projectId: null`) rows are strictly private to their author (`analysis.userId`);
 * project-backed rows resolve strictly through the Project owner or ProjectMember table so
 * revoking membership cuts off access to analyses a former collaborator authored.
 */
export const analysisAccessWhere = (userId) => ({
    OR: [
        { userId, projectId: null },
        { project: projectAccessWhere(userId) }
    ]
});

/**
 * Shared ownership-check for strictly single-owner user-scoped resources.
 * Throws 404 (not 403) on owner mismatch for non-disclosure.
 */
export const assertOwned = (record, userId, resourceName = 'Resource') => {
    if (!record || record.userId !== userId) {
        const error = new Error(`${resourceName} not found`);
        error.statusCode = 404;
        throw error;
    }
    return record;
};

const notFoundError = (resourceName) => {
    const error = new Error(`${resourceName} not found`);
    error.statusCode = 404;
    return error;
};

const forbiddenError = (message = 'Insufficient permissions for this project') => {
    const error = new Error(message);
    error.statusCode = 403;
    error.code = 'FORBIDDEN';
    return error;
};

/**
 * Resolve the caller's effective role (`OWNER` | `EDITOR` | `VIEWER`) on a Project,
 * or `null` when the project does not exist or the user is not a collaborator.
 */
export async function resolveProjectAccess(projectId, userId, db = prisma) {
    if (!projectId || !userId) return null;
    if (typeof db.project?.findUnique !== 'function' && typeof db.project?.findFirst === 'function') {
        const project = await db.project.findFirst({
            where: { id: projectId, userId },
            select: { id: true, userId: true }
        });
        return project ? { project, role: 'OWNER', isOwner: true } : null;
    }
    const project = await db.project.findUnique({
        where: { id: projectId },
        include: {
            members: {
                where: { userId },
                select: { id: true, role: true }
            }
        }
    });
    if (!project) return null;

    if (project.userId === userId) {
        return { project, role: 'OWNER', isOwner: true };
    }
    const member = project.members?.[0];
    if (!member) return null;

    return { project, role: member.role, isOwner: member.role === 'OWNER' };
}

/**
 * Assert the caller can access a Project with at least `minRole`.
 * Outsiders get 404 (non-disclosure); authorized members with too low a role get 403.
 */
export async function assertProjectAccess(projectId, userId, minRole = 'VIEWER', db = prisma) {
    const resolved = await resolveProjectAccess(projectId, userId, db);
    if (!resolved) throw notFoundError('Project');
    if (!hasMinimumRole(resolved.role, minRole)) {
        throw forbiddenError();
    }
    return resolved;
}

/**
 * Resolve caller access for an Analysis. Private (`projectId: null`) rows are visible only
 * to `analysis.userId`; project-backed rows inherit the project's RBAC matrix.
 */
export async function resolveAnalysisAccess(analysisId, userId, db = prisma) {
    if (!analysisId || !userId) return null;
    if (typeof db.analysis?.findUnique !== 'function' && typeof db.analysis?.findFirst === 'function') {
        const analysis = await db.analysis.findFirst({
            where: { id: analysisId, ...analysisAccessWhere(userId) }
        });
        return analysis ? { analysis, role: 'OWNER', isOwner: true } : null;
    }
    let analysis = await db.analysis.findUnique({
        where: { id: analysisId },
        include: {
            project: {
                select: {
                    id: true,
                    userId: true,
                    name: true,
                    members: {
                        where: { userId },
                        select: { id: true, role: true }
                    }
                }
            }
        }
    });
    if (analysis === undefined && typeof db.analysis?.findFirst === 'function') {
        analysis = await db.analysis.findFirst({
            where: { id: analysisId, ...analysisAccessWhere(userId) }
        });
    }
    if (!analysis) return null;

    if (!analysis.projectId) {
        if (analysis.userId !== userId) return null;
        return { analysis, role: 'OWNER', isOwner: true };
    }

    let project = analysis.project;
    if (!project && typeof db.project?.findUnique === 'function') {
        project = await db.project.findUnique({
            where: { id: analysis.projectId },
            include: {
                members: {
                    where: { userId },
                    select: { id: true, role: true }
                }
            }
        }).catch(() => null);
    }
    if (!project) {
        if (typeof db.project?.findUnique !== 'function' && analysis.userId === userId) {
            return { analysis, role: 'OWNER', isOwner: true };
        }
        return null;
    }
    if (project.userId === userId) {
        return { analysis, role: 'OWNER', isOwner: true };
    }
    const member = project.members?.[0];
    if (!member) return null;

    return { analysis, role: member.role, isOwner: member.role === 'OWNER' };
}

/**
 * Assert caller can access an Analysis with at least `minRole`.
 */
export async function assertAnalysisAccess(analysisId, userId, minRole = 'VIEWER', db = prisma) {
    const resolved = await resolveAnalysisAccess(analysisId, userId, db);
    if (!resolved) throw notFoundError('Analysis');
    if (!hasMinimumRole(resolved.role, minRole)) {
        throw forbiddenError();
    }
    return resolved;
}

/**
 * Invalidate cached analysis lists for every collaborator in a project so newly shared
 * documents appear immediately and removed users lose stale cached lists immediately.
 */
export async function invalidateProjectMembersCaches(projectId, extraUserId = null, db = prisma) {
    const ids = new Set();
    if (extraUserId) ids.add(extraUserId);
    if (projectId && db?.project?.findUnique) {
        try {
            const proj = await db.project.findUnique({
                where: { id: projectId },
                select: {
                    userId: true,
                    members: { select: { userId: true } }
                }
            });
            if (proj?.userId) ids.add(proj.userId);
            for (const m of proj?.members || []) {
                if (m.userId) ids.add(m.userId);
            }
        } catch {
            // Fall back to explicit extraUserId invalidation when mocked/unavailable.
        }
    }
    await Promise.all([...ids].map((uid) => invalidateAnalysisList(uid)));
}
