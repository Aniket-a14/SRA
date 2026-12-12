import prisma from '../config/prisma.js';
import { Prisma } from '../generated/prisma/index.js';
import { hasMinimumRole } from '../contracts/collab.js';
import { invalidateAnalysisList } from '../services/analysisJobState.js';
import { invalidateUserDashboardCaches, userProjectsCacheKeys, userTeamsCacheKeys, invalidateVersionedUserCache } from './userCache.js';

export const TEAM_ROLE_RANK = Object.freeze({
    VIEWER: 1,
    EDITOR: 2,
    ADMIN: 3,
    OWNER: 4
});

export const PROJECT_ROLE_RANK = Object.freeze({
    VIEWER: 1,
    EDITOR: 2,
    OWNER: 3
});

export const ORG_ROLE_RANK = Object.freeze({
    AUDITOR: 1,
    MEMBER: 2,
    APPROVER: 3,
    STANDARDS_ARCHITECT: 4,
    ADMIN: 5,
    OWNER: 6
});

export function hasMinimumOrgRole(heldRole, requiredRole = 'AUDITOR') {
    return (ORG_ROLE_RANK[heldRole] || 0) >= (ORG_ROLE_RANK[requiredRole] || Number.MAX_SAFE_INTEGER);
}

export function orgRoleToTeamRole(orgRole) {
    if (!orgRole) return null;
    if (orgRole === 'OWNER') return 'OWNER';
    if (orgRole === 'ADMIN') return 'ADMIN';
    if (orgRole === 'STANDARDS_ARCHITECT' || orgRole === 'APPROVER') return 'VIEWER';
    return null;
}

export function orgRoleToProjectRole(orgRole, { hasTeam = false } = {}) {
    if (!orgRole) return null;
    if (orgRole === 'OWNER') return 'OWNER';
    if (orgRole === 'ADMIN') return 'OWNER';
    if (orgRole === 'APPROVER' || orgRole === 'STANDARDS_ARCHITECT') return 'EDITOR';
    if (orgRole === 'MEMBER') return hasTeam ? null : 'EDITOR';
    if (orgRole === 'AUDITOR') return 'VIEWER';
    return null;
}

// Derived from the evaluator's own role mappings so list and search filters cannot drift from it.
const ORG_ROLES_SEEING_TEAM_PROJECTS = Object.freeze(
    Object.keys(ORG_ROLE_RANK).filter((role) => orgRoleToProjectRole(role, { hasTeam: true }))
);
const ORG_ROLES_INHERITING_TEAM_ACCESS = Object.freeze(
    Object.keys(ORG_ROLE_RANK).filter((role) => orgRoleToTeamRole(role))
);

export function computeOrgCapabilities(orgRole) {
    return {
        canView: Boolean(orgRole),
        // The audit trail names every project (team-restricted ones too) and invitee emails.
        canViewAuditLogs: ORG_ROLES_SEEING_TEAM_PROJECTS.includes(orgRole),
        canCreateDocuments: hasMinimumOrgRole(orgRole, 'MEMBER') && orgRole !== 'AUDITOR',
        canApproveBaselines: orgRole === 'APPROVER' || hasMinimumOrgRole(orgRole, 'ADMIN'),
        canManageTemplates: orgRole === 'STANDARDS_ARCHITECT' || hasMinimumOrgRole(orgRole, 'ADMIN'),
        canManageTeams: hasMinimumOrgRole(orgRole, 'ADMIN'),
        canManageMembers: hasMinimumOrgRole(orgRole, 'ADMIN'),
        canManagePolicies: hasMinimumOrgRole(orgRole, 'ADMIN'),
        canManageKeys: hasMinimumOrgRole(orgRole, 'ADMIN'),
        canManageAdmins: orgRole === 'OWNER',
        canDeleteOrg: orgRole === 'OWNER'
    };
}

export const organizationAccessWhere = (userId) => ({
    OR: [
        { ownerId: userId },
        { members: { some: { userId } } }
    ]
});

const organizationRoleWhere = (userId, roles) => ({
    OR: [
        { ownerId: userId },
        { members: { some: { userId, role: { in: [...roles] } } } }
    ]
});

export function hasMinimumTeamRole(heldRole, requiredRole = 'VIEWER') {
    return (TEAM_ROLE_RANK[heldRole] || 0) >= (TEAM_ROLE_RANK[requiredRole] || Number.MAX_SAFE_INTEGER);
}

export function teamRoleToProjectRole(teamRole) {
    if (!teamRole) return null;
    if (teamRole === 'OWNER') return 'OWNER';
    if (teamRole === 'ADMIN' || teamRole === 'EDITOR') return 'EDITOR';
    return 'VIEWER';
}

function pickHigherProjectRole(roleA, roleB) {
    if (!roleA) return roleB || null;
    if (!roleB) return roleA || null;
    return (PROJECT_ROLE_RANK[roleA] || 0) >= (PROJECT_ROLE_RANK[roleB] || 0) ? roleA : roleB;
}

export function computeTeamCapabilities(teamRole) {
    return {
        canView: Boolean(teamRole),
        canCreateProjects: hasMinimumTeamRole(teamRole, 'EDITOR'),
        canAttachProjects: hasMinimumTeamRole(teamRole, 'EDITOR'),
        canDetachProjects: hasMinimumTeamRole(teamRole, 'ADMIN'),
        canUpdateTeam: hasMinimumTeamRole(teamRole, 'ADMIN'),
        canInviteEditorsViewers: hasMinimumTeamRole(teamRole, 'ADMIN'),
        canInviteAdmin: teamRole === 'OWNER',
        canManageRolesBelowOwner: hasMinimumTeamRole(teamRole, 'ADMIN'),
        canManageAdmins: teamRole === 'OWNER',
        canDeleteTeam: teamRole === 'OWNER'
    };
}

export function computeProjectCapabilities({ effectiveRole, teamRole = null, grantSource = null }) {
    const isProjectOwner = effectiveRole === 'OWNER';
    const isTeamAdminOrOwner = teamRole === 'OWNER' || teamRole === 'ADMIN';
    return {
        canView: Boolean(effectiveRole),
        canEditContent: hasMinimumRole(effectiveRole, 'EDITOR'),
        canFinalize: isProjectOwner || isTeamAdminOrOwner,
        canModerateComments: isProjectOwner || isTeamAdminOrOwner,
        canMoveProject: isProjectOwner || isTeamAdminOrOwner,
        canDeleteProject: isProjectOwner,
        canDeleteAnalysis: isProjectOwner,
        canManageProjectShares: isProjectOwner,
        grantSource
    };
}

/**
 * Prisma filter matching any Project visible to `userId`. Must agree with `evaluateProjectAccess`.
 * `Project.userId` grants access only to a purely personal project, so a former contributor cannot
 * retain ghost ownership of a team or organization project. A plain org MEMBER sees the
 * organization's non-team projects, never a team's unless they are on that team.
 */
export const projectAccessWhere = (userId) => ({
    OR: [
        { userId, teamId: null, organizationId: null },
        { members: { some: { userId } } },
        { team: { OR: [{ ownerId: userId }, { members: { some: { userId } } }, { organization: organizationRoleWhere(userId, ORG_ROLES_INHERITING_TEAM_ACCESS) }] } },
        { organization: organizationRoleWhere(userId, ORG_ROLES_SEEING_TEAM_PROJECTS) },
        { teamId: null, organization: organizationAccessWhere(userId) },
        // Linked to an organization only through the team (AUDITOR reads these without a team role).
        { organizationId: null, team: { organization: organizationRoleWhere(userId, ORG_ROLES_SEEING_TEAM_PROJECTS) } }
    ]
});

export const teamAccessWhere = (userId) => ({
    OR: [
        { ownerId: userId },
        { members: { some: { userId } } },
        { organization: organizationRoleWhere(userId, ORG_ROLES_INHERITING_TEAM_ACCESS) }
    ]
});

/**
 * Prisma filter matching any Analysis visible to `userId`.
 * Unattached (`projectId: null`) rows remain private to their author (`analysis.userId`);
 * project-backed rows inherit Org + Team + Project membership rules.
 */
export const analysisAccessWhere = (userId) => ({
    OR: [
        { userId, projectId: null },
        { project: projectAccessWhere(userId) }
    ]
});

/**
 * Canonical parameterized SQL visibility predicate for raw queries joining `Analysis a`
 * (`KnowledgeChunk`, document reuse, global chunk search). Enforces explicit `projectId`
 * filtering strictly (fail-closed) when supplied and mirrors `analysisAccessWhere`.
 */
export const analysisVisibilitySql = (userId, projectId = null) => Prisma.sql`
    (
        (${projectId}::text IS NULL OR a."projectId" = ${projectId}::text)
        AND (
            (a."projectId" IS NULL AND a."userId" = ${userId})
            OR a."projectId" IN (
                SELECT id FROM "Project" WHERE "userId" = ${userId} AND "teamId" IS NULL AND "organizationId" IS NULL
                UNION
                SELECT "projectId" FROM "project_members" WHERE "userId" = ${userId}
                UNION
                SELECT op.id FROM "Project" op
                LEFT JOIN "teams" t ON op."teamId" = t.id
                INNER JOIN "organizations" o ON o.id = COALESCE(op."organizationId", t."organizationId")
                WHERE o."ownerId" = ${userId}
                UNION
                SELECT op.id FROM "Project" op
                LEFT JOIN "teams" t ON op."teamId" = t.id
                INNER JOIN "organization_members" om ON om."organizationId" = COALESCE(op."organizationId", t."organizationId")
                WHERE om."userId" = ${userId}
                    AND (om.role::text IN (${Prisma.join([...ORG_ROLES_SEEING_TEAM_PROJECTS])}) OR op."teamId" IS NULL)
                UNION
                SELECT tp.id FROM "Project" tp
                INNER JOIN "teams" t ON tp."teamId" = t.id
                WHERE t."ownerId" = ${userId}
                UNION
                SELECT tp.id FROM "Project" tp
                INNER JOIN "team_members" tm ON tp."teamId" = tm."teamId"
                WHERE tm."userId" = ${userId}
                UNION
                SELECT tp.id FROM "Project" tp
                INNER JOIN "teams" t ON tp."teamId" = t.id
                INNER JOIN "organizations" o ON t."organizationId" = o.id
                LEFT JOIN "organization_members" om ON om."organizationId" = o.id AND om."userId" = ${userId}
                WHERE o."ownerId" = ${userId}
                    OR om.role::text IN (${Prisma.join([...ORG_ROLES_INHERITING_TEAM_ACCESS])})
            )
        )
    )
`;

/** Visibility for retrieval from one shared workspace, intersected with the existing ACL. */
export const analysisWorkspaceVisibilitySql = (userId, project) => {
    if (!project?.id) return analysisVisibilitySql(userId, null);
    const visible = analysisVisibilitySql(userId, null);
    if (project.teamId) {
        return Prisma.sql`${visible} AND a."projectId" IN (
            SELECT p.id FROM "Project" p WHERE p."teamId" = ${project.teamId}
        )`;
    }
    if (project.organizationId) {
        // Only other projects with no team: text from a team's project must not reach a document
        // that organization members outside that team can read.
        return Prisma.sql`${visible} AND a."projectId" IN (
            SELECT p.id FROM "Project" p
            WHERE p."organizationId" = ${project.organizationId} AND p."teamId" IS NULL
        )`;
    }
    return Prisma.sql`${visible} AND a."projectId" = ${project.id}`;
};

/**
 * A retrieval with no project: the caller's loose analyses and their own personal projects, never
 * team or organization content.
 */
export const personalAnalysisVisibilitySql = (userId) => Prisma.sql`
    (
        (a."projectId" IS NULL AND a."userId" = ${userId})
        OR a."projectId" IN (
            SELECT id FROM "Project" WHERE "userId" = ${userId} AND "teamId" IS NULL AND "organizationId" IS NULL
        )
    )
`;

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

const ORG_ACCESS_INCLUDE = {
    select: {
        id: true,
        name: true,
        slug: true,
        ownerId: true,
        policies: true,
        members: {
            select: { id: true, role: true, userId: true }
        }
    }
};

const TEAM_ACCESS_INCLUDE = {
    select: {
        id: true,
        name: true,
        slug: true,
        ownerId: true,
        organizationId: true,
        members: {
            select: { id: true, role: true, userId: true }
        },
        organization: ORG_ACCESS_INCLUDE
    }
};

/**
 * Every relation `evaluateProjectAccess` reads, narrowed to the caller's own memberships.
 * A query that uses `select` must also pick `userId`, `teamId` and `organizationId`.
 * Callers strip `members`, `team` and `organization` before responding.
 */
export const projectAccessInclude = (userId) => {
    const members = { where: { userId }, select: { id: true, role: true, userId: true } };
    const organization = { select: { ownerId: true, members } };
    return {
        members,
        organization,
        team: { select: { id: true, name: true, slug: true, ownerId: true, organizationId: true, members, organization } }
    };
};

function resolveOrgMemberRole(org, userId) {
    if (!org || !userId) return null;
    if (org.ownerId === userId) return 'OWNER';
    const m = Array.isArray(org.members) ? org.members.find((row) => !row.userId || row.userId === userId) : null;
    return m?.role || null;
}

export function evaluateProjectAccess(project, userId) {
    if (!project || !userId) return null;

    const directOwner = !project.teamId && !project.organizationId && project.userId === userId;
    const directMember = Array.isArray(project.members)
        ? project.members.find((m) => !m.userId || m.userId === userId)
        : null;
    const directRole = directOwner ? 'OWNER' : (directMember?.role || null);

    let teamRole = null;
    if (project.teamId && project.team) {
        if (project.team.ownerId === userId) {
            teamRole = 'OWNER';
        } else {
            const tm = Array.isArray(project.team.members)
                ? project.team.members.find((m) => !m.userId || m.userId === userId)
                : null;
            teamRole = tm?.role || null;
        }
        if (!teamRole && project.team.organizationId && project.team.organization) {
            const viaOrgRole = resolveOrgMemberRole(project.team.organization, userId);
            teamRole = orgRoleToTeamRole(viaOrgRole);
        }
    }

    const orgRecord = project.organization || project.team?.organization || null;
    const orgRole = resolveOrgMemberRole(orgRecord, userId);
    const orgProjectRole = orgRoleToProjectRole(orgRole, { hasTeam: Boolean(project.teamId) });

    const inheritedTeamProjectRole = teamRoleToProjectRole(teamRole);
    const inheritedRole = pickHigherProjectRole(inheritedTeamProjectRole, orgProjectRole);
    const effectiveRole = pickHigherProjectRole(directRole, inheritedRole);
    if (!effectiveRole) return null;

    let grantSource = 'direct';
    if (!directRole || (PROJECT_ROLE_RANK[inheritedRole] || 0) > (PROJECT_ROLE_RANK[directRole] || 0)) {
        grantSource = (PROJECT_ROLE_RANK[orgProjectRole] || 0) > (PROJECT_ROLE_RANK[inheritedTeamProjectRole] || 0)
            ? 'organization'
            : 'team';
    }

    const capabilities = computeProjectCapabilities({ effectiveRole, teamRole, grantSource });
    return {
        role: effectiveRole,
        teamRole,
        orgRole,
        grantSource,
        capabilities,
        isOwner: effectiveRole === 'OWNER'
    };
}

export async function resolveOrgAccess(orgIdOrSlug, userId, db = prisma) {
    if (!orgIdOrSlug || !userId || typeof db.organization?.findFirst !== 'function') return null;
    const organization = await db.organization.findFirst({
        where: { OR: [{ id: orgIdOrSlug }, { slug: orgIdOrSlug }] },
        include: {
            members: {
                where: { userId },
                select: { id: true, role: true, userId: true }
            }
        }
    });
    if (!organization) return null;

    const role = resolveOrgMemberRole(organization, userId);
    if (!role) return null;

    return {
        organization,
        role,
        isOwner: role === 'OWNER',
        capabilities: computeOrgCapabilities(role)
    };
}

export async function assertOrgAccess(orgIdOrSlug, userId, minRole = 'AUDITOR', db = prisma) {
    const resolved = await resolveOrgAccess(orgIdOrSlug, userId, db);
    if (!resolved) throw notFoundError('Organization');
    if (!hasMinimumOrgRole(resolved.role, minRole)) {
        throw forbiddenError('Insufficient permissions for this organization');
    }
    return resolved;
}

export async function assertOrgCapability(orgIdOrSlug, userId, capabilityKey, db = prisma) {
    const resolved = await resolveOrgAccess(orgIdOrSlug, userId, db);
    if (!resolved) throw notFoundError('Organization');
    if (!resolved.capabilities?.[capabilityKey]) {
        throw forbiddenError('Insufficient permissions for this organization');
    }
    return resolved;
}

/**
 * Resolve caller role (`OWNER` | `ADMIN` | `EDITOR` | `VIEWER`) on a Team, or `null` if non-member.
 */
export async function resolveTeamAccess(teamId, userId, db = prisma) {
    if (!teamId || !userId || typeof db.team?.findUnique !== 'function') return null;
    const team = await db.team.findUnique({
        where: { id: teamId },
        include: {
            members: {
                where: { userId },
                select: { id: true, role: true }
            },
            ...(typeof db.organization?.findUnique === 'function' ? { organization: ORG_ACCESS_INCLUDE } : {})
        }
    });
    if (!team) return null;

    let role = team.ownerId === userId ? 'OWNER' : (team.members?.[0]?.role || null);
    let orgRole = null;
    if (team.organization) {
        orgRole = resolveOrgMemberRole(team.organization, userId);
        const inherited = orgRoleToTeamRole(orgRole);
        if (inherited && (TEAM_ROLE_RANK[inherited] || 0) > (TEAM_ROLE_RANK[role] || 0)) {
            role = inherited;
        }
    }
    if (!role) return null;

    return {
        team,
        role,
        orgRole,
        isOwner: role === 'OWNER',
        capabilities: computeTeamCapabilities(role)
    };
}

export async function assertTeamAccess(teamId, userId, minRole = 'VIEWER', db = prisma) {
    const resolved = await resolveTeamAccess(teamId, userId, db);
    if (!resolved) throw notFoundError('Team');
    if (!hasMinimumTeamRole(resolved.role, minRole)) {
        throw forbiddenError('Insufficient permissions for this team');
    }
    return resolved;
}

/**
 * Resolve the caller's effective role and capabilities on a Project, or `null` if non-member.
 */
export async function resolveProjectAccess(projectId, userId, db = prisma) {
    if (!projectId || !userId) return null;
    if (typeof db.project?.findUnique !== 'function') {
        if (typeof db.project?.findFirst === 'function') {
            const project = await db.project.findFirst({
                where: { id: projectId, ...projectAccessWhere(userId) },
                select: { id: true, userId: true, teamId: true }
            });
            if (!project) return null;
            const role = !project.teamId && (!project.userId || project.userId === userId) ? 'OWNER' : 'VIEWER';
            return {
                project,
                role,
                teamRole: null,
                grantSource: role === 'OWNER' ? 'direct' : 'team',
                capabilities: computeProjectCapabilities({ effectiveRole: role, teamRole: null, grantSource: 'direct' }),
                isOwner: role === 'OWNER'
            };
        }
        return null;
    }

    const includeOrg = typeof db.organization?.findUnique === 'function';
    const project = await db.project.findUnique({
        where: { id: projectId },
        include: {
            members: {
                where: { userId },
                select: { id: true, role: true, userId: true }
            },
            team: includeOrg
                ? TEAM_ACCESS_INCLUDE
                : {
                    select: {
                        id: true, name: true, slug: true, ownerId: true,
                        members: { select: { id: true, role: true, userId: true } }
                    }
                },
            ...(includeOrg ? { organization: ORG_ACCESS_INCLUDE } : {})
        }
    });
    if (!project) return null;

    const evaluated = evaluateProjectAccess(project, userId);
    if (!evaluated) return null;

    return { project, ...evaluated };
}

/**
 * Assert caller can access a Project with at least `minRole`.
 * Outsiders get 404 (non-disclosure); low-privilege members get 403.
 */
export async function assertProjectAccess(projectId, userId, minRole = 'VIEWER', db = prisma) {
    const resolved = await resolveProjectAccess(projectId, userId, db);
    if (!resolved) throw notFoundError('Project');
    if (!hasMinimumRole(resolved.role, minRole)) {
        throw forbiddenError();
    }
    return resolved;
}

export async function assertProjectCapability(projectId, userId, capabilityKey, db = prisma) {
    const resolved = await resolveProjectAccess(projectId, userId, db);
    if (!resolved) throw notFoundError('Project');
    if (!resolved.capabilities?.[capabilityKey]) {
        throw forbiddenError();
    }
    return resolved;
}

/**
 * Resolve caller access for an Analysis. Private (`projectId: null`) rows are visible only
 * to `analysis.userId`; project-backed rows inherit Team + ProjectMember permissions.
 */
export async function resolveAnalysisAccess(analysisId, userId, db = prisma) {
    if (!analysisId || !userId) return null;
    if (typeof db.analysis?.findUnique !== 'function') {
        if (typeof db.analysis?.findFirst === 'function') {
            const analysis = await db.analysis.findFirst({
                where: { id: analysisId, ...analysisAccessWhere(userId) }
            });
            if (!analysis) return null;
            const role = !analysis.projectId && analysis.userId === userId ? 'OWNER' : 'VIEWER';
            return {
                analysis,
                role,
                teamRole: null,
                grantSource: role === 'OWNER' ? 'direct' : 'team',
                capabilities: computeProjectCapabilities({ effectiveRole: role, teamRole: null, grantSource: 'direct' }),
                isOwner: role === 'OWNER'
            };
        }
        return null;
    }

    const includeOrg = typeof db.organization?.findUnique === 'function';
    const teamInclude = includeOrg
        ? TEAM_ACCESS_INCLUDE
        : {
            select: {
                id: true, name: true, slug: true, ownerId: true,
                members: { select: { id: true, role: true, userId: true } }
            }
        };

    let analysis = await db.analysis.findUnique({
        where: { id: analysisId },
        include: {
            project: {
                select: {
                    id: true,
                    userId: true,
                    teamId: true,
                    organizationId: true,
                    name: true,
                    members: {
                        where: { userId },
                        select: { id: true, role: true, userId: true }
                    },
                    team: teamInclude,
                    ...(includeOrg ? { organization: ORG_ACCESS_INCLUDE } : {})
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
        return {
            analysis,
            role: 'OWNER',
            teamRole: null,
            grantSource: 'direct',
            capabilities: computeProjectCapabilities({ effectiveRole: 'OWNER', teamRole: null, grantSource: 'direct' }),
            isOwner: true
        };
    }

    let project = analysis.project;
    if (!project && typeof db.project?.findUnique === 'function') {
        project = await db.project.findUnique({
            where: { id: analysis.projectId },
            include: {
                members: {
                    where: { userId },
                    select: { id: true, role: true, userId: true }
                },
                team: teamInclude,
                ...(includeOrg ? { organization: ORG_ACCESS_INCLUDE } : {})
            }
        }).catch(() => null);
    }
    if (!project) {
        if (typeof db.project?.findUnique !== 'function' && analysis.userId === userId) {
            return {
                analysis,
                role: 'OWNER',
                teamRole: null,
                grantSource: 'direct',
                capabilities: computeProjectCapabilities({ effectiveRole: 'OWNER', teamRole: null, grantSource: 'direct' }),
                isOwner: true
            };
        }
        return null;
    }

    const evaluated = evaluateProjectAccess(project, userId);
    if (!evaluated) return null;

    return { analysis, ...evaluated };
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

export async function assertAnalysisCapability(analysisId, userId, capabilityKey, db = prisma) {
    const resolved = await resolveAnalysisAccess(analysisId, userId, db);
    if (!resolved) throw notFoundError('Analysis');
    if (!resolved.capabilities?.[capabilityKey]) {
        throw forbiddenError();
    }
    return resolved;
}

const ORG_CACHE_AUDIENCE_SELECT = {
    select: { ownerId: true, members: { select: { userId: true } } }
};

/**
 * Invalidate cached analysis lists for every collaborator in a project (direct + team + org)
 * plus any explicitly specified removed/former user IDs.
 */
export async function invalidateProjectMembersCaches(projectId, extraUserIds = null, db = prisma) {
    const ids = new Set();
    const extras = Array.isArray(extraUserIds) ? extraUserIds : (extraUserIds ? [extraUserIds] : []);
    for (const uid of extras) {
        if (uid) ids.add(uid);
    }
    if (projectId && db?.project?.findUnique) {
        try {
            const proj = await db.project.findUnique({
                where: { id: projectId },
                select: {
                    userId: true,
                    teamId: true,
                    members: { select: { userId: true } },
                    // Organization owners and members can see a project too (projectAccessWhere),
                    // directly or through its team. Leaving them out left their cached project
                    // and analysis lists stale after a change, until the cache expired.
                    organization: ORG_CACHE_AUDIENCE_SELECT,
                    team: {
                        select: {
                            ownerId: true,
                            members: { select: { userId: true } },
                            organization: ORG_CACHE_AUDIENCE_SELECT
                        }
                    }
                }
            });
            if (proj?.userId) ids.add(proj.userId);
            for (const m of proj?.members || []) {
                if (m.userId) ids.add(m.userId);
            }
            if (proj?.team?.ownerId) ids.add(proj.team.ownerId);
            for (const tm of proj?.team?.members || []) {
                if (tm.userId) ids.add(tm.userId);
            }
            for (const org of [proj?.organization, proj?.team?.organization]) {
                if (org?.ownerId) ids.add(org.ownerId);
                for (const om of org?.members || []) {
                    if (om.userId) ids.add(om.userId);
                }
            }
        } catch {
            // Fall back to explicit extraUserIds invalidation when mocked/unavailable.
        }
    }
    await Promise.all([...ids].map(async (uid) => {
        await invalidateAnalysisList(uid);
        await invalidateVersionedUserCache(userProjectsCacheKeys(uid));
        await invalidateVersionedUserCache(userTeamsCacheKeys(uid));
    }));
}

export async function invalidateTeamMembersCaches(teamId, extraUserIds = null, db = prisma) {
    const ids = new Set();
    const extras = Array.isArray(extraUserIds) ? extraUserIds : (extraUserIds ? [extraUserIds] : []);
    for (const uid of extras) {
        if (uid) ids.add(uid);
    }
    if (teamId && db?.team?.findUnique) {
        try {
            const team = await db.team.findUnique({
                where: { id: teamId },
                select: {
                    ownerId: true,
                    members: { select: { userId: true } },
                    projects: { select: { members: { select: { userId: true } } } }
                }
            });
            if (team?.ownerId) ids.add(team.ownerId);
            for (const tm of team?.members || []) {
                if (tm.userId) ids.add(tm.userId);
            }
            for (const p of team?.projects || []) {
                for (const pm of p.members || []) {
                    if (pm.userId) ids.add(pm.userId);
                }
            }
        } catch {
            // Best effort when mocked.
        }
    }
    await Promise.all([...ids].map(async (uid) => {
        await invalidateAnalysisList(uid);
        await invalidateUserDashboardCaches(uid);
    }));
}
