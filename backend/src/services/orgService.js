import crypto from 'node:crypto';
import prisma from '../config/prisma.js';
import { auditOrgAction } from '../middleware/auditLogger.js';
import {
    assertOrgAccess,
    assertOrgCapability,
    assertTeamAccess,
    computeOrgCapabilities,
    invalidateProjectMembersCaches,
    invalidateTeamMembersCaches,
    ORG_ROLE_RANK,
    organizationAccessWhere
} from '../utils/ownership.js';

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
    return cleaned.slice(start, end).slice(0, 48) || 'org';
}

export async function listOrganizations(userId) {
    const orgs = await prisma.organization.findMany({
        where: organizationAccessWhere(userId),
        orderBy: { updatedAt: 'desc' },
        include: {
            owner: { select: { id: true, name: true, email: true, image: true } },
            members: {
                where: { userId },
                select: { role: true }
            },
            _count: {
                select: {
                    members: true,
                    teams: true,
                    projects: true,
                    templates: true,
                    suites: true
                }
            }
        }
    });

    return orgs.map(({ members, brandingJson, ...org }) => {
        const myRole = org.ownerId === userId ? 'OWNER' : (members?.[0]?.role || 'AUDITOR');
        return {
            ...org,
            branding: brandingJson ?? null,
            myRole,
            capabilities: computeOrgCapabilities(myRole)
        };
    });
}

export async function createOrganization(userId, { name, slug = null, domain = null, branding = null, policies = null }) {
    const trimmedName = String(name || '').trim();
    const candidateBase = slug ? baseSlugFromName(slug) : baseSlugFromName(trimmedName);

    let createdOrg = null;
    for (let attempt = 0; attempt < 5; attempt++) {
        const candidateSlug = attempt === 0 && slug
            ? candidateBase
            : `${candidateBase}-${crypto.randomBytes(attempt === 0 ? 2 : 3).toString('hex')}`;
        try {
            createdOrg = await prisma.$transaction(async (tx) => {
                const org = await tx.organization.create({
                    data: {
                        name: trimmedName,
                        slug: candidateSlug,
                        domain: domain ? String(domain).trim().toLowerCase() : null,
                        brandingJson: branding || null,
                        policies: policies || {
                            defaultFormatId: 'ieee830',
                            requireOrgProviderKeys: false,
                            baselineRulesByCategory: {}
                        },
                        ownerId: userId,
                        members: {
                            create: {
                                userId,
                                role: 'OWNER'
                            }
                        }
                    },
                    include: {
                        owner: { select: { id: true, name: true, email: true, image: true } },
                        _count: {
                            select: {
                                members: true,
                                teams: true,
                                projects: true,
                                templates: true,
                                suites: true
                            }
                        }
                    }
                });
                return org;
            });
            break;
        } catch (err) {
            if (err?.code === 'P2002' && (!slug || attempt === 0)) {
                if (slug) {
                    const conflict = new Error(`Organization slug "${candidateSlug}" is already taken`);
                    conflict.statusCode = 409;
                    throw conflict;
                }
                continue;
            }
            throw err;
        }
    }

    await auditOrgAction(userId, createdOrg.id, 'ORG_CREATED', { name: createdOrg.name, slug: createdOrg.slug });

    const { brandingJson: createdBranding, ...createdRest } = createdOrg;
    return {
        ...createdRest,
        branding: createdBranding ?? null,
        myRole: 'OWNER',
        capabilities: computeOrgCapabilities('OWNER')
    };
}

export async function getOrganization(userId, orgIdOrSlug) {
    const { organization, role, capabilities } = await assertOrgAccess(orgIdOrSlug, userId, 'AUDITOR');

    const full = await prisma.organization.findUnique({
        where: { id: organization.id },
        include: {
            owner: { select: { id: true, name: true, email: true, image: true } },
            members: {
                include: {
                    user: { select: { id: true, name: true, email: true, image: true } }
                },
                orderBy: [{ role: 'desc' }, { createdAt: 'asc' }]
            },
            teams: {
                include: {
                    owner: { select: { id: true, name: true, email: true } },
                    _count: { select: { members: true, projects: true } }
                },
                orderBy: { name: 'asc' }
            },
            invites: capabilities.canManageMembers
                ? {
                    where: { acceptedAt: null, expiresAt: { gt: new Date() } },
                    orderBy: { createdAt: 'desc' },
                    select: {
                        id: true,
                        email: true,
                        role: true,
                        expiresAt: true,
                        createdAt: true,
                        invitedBy: { select: { id: true, name: true, email: true } }
                    }
                }
                : false,
            _count: {
                select: {
                    members: true,
                    teams: true,
                    projects: true,
                    templates: true,
                    suites: true
                }
            }
        }
    });

    const analysesCount = typeof prisma.analysis?.count === 'function'
        ? await prisma.analysis.count({
            where: {
                status: { not: 'DRAFT' },
                project: {
                    OR: [
                        { organizationId: organization.id },
                        { team: { organizationId: organization.id } }
                    ]
                }
            }
        })
        : 0;

    const { brandingJson, ...fullRest } = full;
    return {
        ...fullRest,
        branding: brandingJson ?? null,
        _count: {
            ...(fullRest._count || {}),
            analyses: analysesCount
        },
        myRole: role,
        capabilities
    };
}

export async function updateOrganization(userId, orgIdOrSlug, patch = {}) {
    const { organization, role } = await assertOrgCapability(orgIdOrSlug, userId, 'canManagePolicies');

    const updated = await prisma.organization.update({
        where: { id: organization.id },
        data: {
            ...(patch.name !== undefined ? { name: String(patch.name).trim() } : {}),
            ...(patch.domain !== undefined ? { domain: patch.domain ? String(patch.domain).trim().toLowerCase() : null } : {}),
            ...(patch.branding !== undefined ? { brandingJson: patch.branding } : {}),
            ...(patch.policies !== undefined ? { policies: patch.policies } : {})
        }
    });

    await auditOrgAction(userId, organization.id, 'ORG_UPDATED', { fields: Object.keys(patch) });
    const { brandingJson, ...updatedRest } = updated;
    return {
        ...updatedRest,
        branding: brandingJson ?? null,
        myRole: role,
        capabilities: computeOrgCapabilities(role)
    };
}

export async function deleteOrganization(userId, orgIdOrSlug) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'OWNER');

    await auditOrgAction(userId, organization.id, 'ORG_DELETED', { name: organization.name });

    await prisma.$transaction(async (tx) => {
        // Detach teams cleanly instead of deleting them — standalone teams survive org deletion.
        await tx.team.updateMany({
            where: { organizationId: organization.id },
            data: { organizationId: null }
        });
        await tx.organization.delete({ where: { id: organization.id } });
    });

    return { deleted: true, id: organization.id };
}

export async function listAttachableTeams(userId, orgIdOrSlug) {
    await assertOrgCapability(orgIdOrSlug, userId, 'canManageTeams');
    return prisma.team.findMany({
        where: {
            organizationId: null,
            OR: [
                { ownerId: userId },
                { members: { some: { userId, role: { in: ['OWNER', 'ADMIN'] } } } }
            ]
        },
        orderBy: { updatedAt: 'desc' },
        select: {
            id: true,
            name: true,
            slug: true,
            description: true,
            _count: { select: { members: true, projects: true } }
        }
    });
}

export async function createOrgTeam(userId, orgIdOrSlug, { name, description = null }) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canManageTeams');
    const trimmed = String(name || '').trim();
    const slug = `${baseSlugFromName(trimmed)}-${crypto.randomBytes(3).toString('hex')}`;

    const team = await prisma.$transaction(async (tx) => {
        const created = await tx.team.create({
            data: {
                name: trimmed,
                slug,
                description: description ? String(description).trim() : null,
                ownerId: userId,
                organizationId: organization.id,
                members: {
                    create: { userId, role: 'OWNER' }
                }
            },
            include: {
                owner: { select: { id: true, name: true, email: true } },
                _count: { select: { members: true, projects: true } }
            }
        });
        return created;
    });

    await invalidateTeamMembersCaches(team.id, [userId]);
    await auditOrgAction(userId, organization.id, 'ORG_TEAM_CREATED', { teamId: team.id, name: team.name }, 'team', team.id);
    return team;
}

export async function attachTeamToOrg(userId, orgIdOrSlug, { teamId }) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canManageTeams');
    const { team } = await assertTeamAccess(teamId, userId, 'ADMIN');

    if (team.organizationId && team.organizationId !== organization.id) {
        const conflict = new Error('This team is already attached to another organization');
        conflict.statusCode = 409;
        conflict.code = 'TEAM_ORG_CONFLICT';
        throw conflict;
    }

    const updated = await prisma.team.update({
        where: { id: team.id },
        data: { organizationId: organization.id },
        include: {
            owner: { select: { id: true, name: true, email: true } },
            _count: { select: { members: true, projects: true } }
        }
    });

    await invalidateTeamMembersCaches(team.id, [userId]);
    await auditOrgAction(userId, organization.id, 'ORG_TEAM_ATTACHED', { teamId: team.id, teamName: team.name }, 'team', team.id);
    return updated;
}

export async function detachTeamFromOrg(userId, orgIdOrSlug, teamId) {
    const { organization, role } = await assertOrgAccess(orgIdOrSlug, userId, 'MEMBER');
    const teamAccess = await assertTeamAccess(teamId, userId, 'OWNER').catch(() => null);
    const canDetachViaOrg = ORG_ROLE_RANK[role] >= ORG_ROLE_RANK.ADMIN;
    if (!canDetachViaOrg && !teamAccess) {
        const err = new Error('Only an Organization Admin/Owner or Team Owner can detach a team');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    const team = await prisma.team.findUnique({ where: { id: teamId } });
    if (!team || team.organizationId !== organization.id) {
        const err = new Error('Team is not attached to this organization');
        err.statusCode = 404;
        throw err;
    }

    const updated = await prisma.team.update({
        where: { id: teamId },
        data: { organizationId: null }
    });

    await invalidateTeamMembersCaches(teamId, [userId]);
    await auditOrgAction(userId, organization.id, 'ORG_TEAM_DETACHED', { teamId, teamName: team.name }, 'team', teamId);
    return updated;
}

export async function createOrgInvite(userId, orgIdOrSlug, { role = 'MEMBER', email = null, expiresInDays = 7 }) {
    const { organization, role: actorRole, capabilities } = await assertOrgCapability(orgIdOrSlug, userId, 'canManageMembers');

    if (role === 'ADMIN' && !capabilities.canManageAdmins) {
        const err = new Error('Only the organization OWNER can invite ADMIN members');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }
    if (role === 'OWNER' && actorRole !== 'OWNER') {
        const err = new Error('Cannot invite OWNER');
        err.statusCode = 403;
        throw err;
    }

    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + Number(expiresInDays || 7) * 24 * 60 * 60 * 1000);

    const invite = await prisma.organizationInvite.create({
        data: {
            organizationId: organization.id,
            invitedById: userId,
            email: email ? String(email).trim().toLowerCase() : null,
            role,
            tokenHash,
            expiresAt
        },
        select: {
            id: true,
            organizationId: true,
            email: true,
            role: true,
            expiresAt: true,
            createdAt: true
        }
    });

    await auditOrgAction(userId, organization.id, 'ORG_INVITE_CREATED', { inviteId: invite.id, role, email: invite.email });

    return {
        invite,
        token: rawToken,
        inviteUrl: `${FRONTEND_URL()}/org/invite?token=${rawToken}`
    };
}

export async function revokeOrgInvite(userId, orgIdOrSlug, inviteId) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canManageMembers');
    const invite = await prisma.organizationInvite.findFirst({
        where: { id: inviteId, organizationId: organization.id }
    });
    if (!invite) {
        const err = new Error('Organization invite not found');
        err.statusCode = 404;
        throw err;
    }
    await prisma.organizationInvite.delete({ where: { id: invite.id } });
    await auditOrgAction(userId, organization.id, 'ORG_INVITE_REVOKED', { inviteId });
    return { revoked: true, id: inviteId };
}

export async function acceptOrgInvite(userId, rawToken) {
    const tokenHash = hashToken(rawToken);
    const invite = await prisma.organizationInvite.findUnique({
        where: { tokenHash },
        include: { organization: { select: { id: true, name: true, slug: true } } }
    });
    if (!invite) {
        const err = new Error('Invalid or expired organization invite');
        err.statusCode = 404;
        throw err;
    }
    if (invite.acceptedAt) {
        const err = new Error('This organization invite has already been used');
        err.statusCode = 409;
        throw err;
    }
    if (new Date(invite.expiresAt) <= new Date()) {
        const err = new Error('This organization invite has expired');
        err.statusCode = 410;
        throw err;
    }

    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true }
    });
    if (invite.email && user?.email?.toLowerCase() !== invite.email.toLowerCase()) {
        const err = new Error(`This invite was issued for ${invite.email}`);
        err.statusCode = 403;
        err.code = 'EMAIL_MISMATCH';
        throw err;
    }

    const membership = await prisma.$transaction(async (tx) => {
        const claimed = await tx.organizationInvite.updateMany({
            where: { id: invite.id, acceptedAt: null },
            data: { acceptedAt: new Date() }
        });
        if (claimed.count === 0) {
            const err = new Error('This organization invite was already accepted');
            err.statusCode = 409;
            throw err;
        }

        const existing = await tx.organizationMember.findUnique({
            where: {
                organizationId_userId: {
                    organizationId: invite.organizationId,
                    userId
                }
            }
        });
        if (existing) {
            const nextRole = (ORG_ROLE_RANK[existing.role] || 0) >= (ORG_ROLE_RANK[invite.role] || 0)
                ? existing.role
                : invite.role;
            return tx.organizationMember.update({
                where: { id: existing.id },
                data: { role: nextRole }
            });
        }
        return tx.organizationMember.create({
            data: {
                organizationId: invite.organizationId,
                userId,
                role: invite.role
            }
        });
    });

    await auditOrgAction(userId, invite.organizationId, 'ORG_INVITE_ACCEPTED', { role: membership.role });
    return {
        organization: invite.organization,
        membership
    };
}

export async function updateOrgMemberRole(userId, orgIdOrSlug, targetUserId, nextRole) {
    const { organization, capabilities } = await assertOrgCapability(orgIdOrSlug, userId, 'canManageMembers');

    if (targetUserId === organization.ownerId) {
        const err = new Error('Cannot change the role of the organization owner');
        err.statusCode = 400;
        throw err;
    }

    const existing = await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: organization.id, userId: targetUserId } }
    });
    if (!existing) {
        const err = new Error('Organization member not found');
        err.statusCode = 404;
        throw err;
    }

    if ((existing.role === 'ADMIN' || nextRole === 'ADMIN') && !capabilities.canManageAdmins) {
        const err = new Error('Only the organization OWNER can assign or modify ADMIN roles');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    const updated = await prisma.organizationMember.update({
        where: { id: existing.id },
        data: { role: nextRole }
    });

    await auditOrgAction(userId, organization.id, 'ORG_MEMBER_ROLE_UPDATED', {
        targetUserId,
        previousRole: existing.role,
        newRole: nextRole
    });
    return updated;
}

export async function removeOrgMember(userId, orgIdOrSlug, targetUserId) {
    const { organization, capabilities } = await assertOrgAccess(orgIdOrSlug, userId, 'AUDITOR');
    const isSelfLeave = targetUserId === userId;

    if (targetUserId === organization.ownerId) {
        const err = new Error('The organization owner cannot be removed. Delete the organization or transfer ownership first.');
        err.statusCode = 400;
        throw err;
    }
    if (!isSelfLeave && !capabilities.canManageMembers) {
        const err = new Error('Insufficient permissions to remove organization members');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    const existing = await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: organization.id, userId: targetUserId } }
    });
    if (!existing) {
        const err = new Error('Organization member not found');
        err.statusCode = 404;
        throw err;
    }
    if (!isSelfLeave && existing.role === 'ADMIN' && !capabilities.canManageAdmins) {
        const err = new Error('Only the organization OWNER can remove an ADMIN');
        err.statusCode = 403;
        err.code = 'FORBIDDEN';
        throw err;
    }

    const affectedProjectIds = await prisma.$transaction(async (tx) => {
        const authoredProjects = await tx.project.findMany({
            where: { organizationId: organization.id, userId: targetUserId },
            select: { id: true }
        });
        if (authoredProjects.length > 0) {
            // Transfer solo Project.userId custody to organization owner so departing member never retains ghost access.
            await tx.project.updateMany({
                where: { id: { in: authoredProjects.map((p) => p.id) } },
                data: { userId: organization.ownerId }
            });
        }
        await tx.organizationMember.delete({ where: { id: existing.id } });
        return authoredProjects.map((p) => p.id);
    });

    await Promise.all(affectedProjectIds.map((pid) => invalidateProjectMembersCaches(pid, [userId, targetUserId])));
    await auditOrgAction(userId, organization.id, isSelfLeave ? 'ORG_MEMBER_LEFT' : 'ORG_MEMBER_REMOVED', { targetUserId });
    return { removed: true, userId: targetUserId };
}

export async function listOrgProjects(userId, orgIdOrSlug) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'AUDITOR');
    return prisma.project.findMany({
        where: {
            OR: [
                { organizationId: organization.id },
                { team: { organizationId: organization.id } }
            ]
        },
        orderBy: { updatedAt: 'desc' },
        include: {
            team: { select: { id: true, name: true, slug: true } },
            _count: { select: { analyses: true, members: true } }
        }
    });
}

export async function createOrgProject(userId, orgIdOrSlug, { name, description = null, teamId = null }) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canCreateDocuments');
    if (teamId) {
        const { team } = await assertTeamAccess(teamId, userId, 'EDITOR');
        if (team.organizationId !== organization.id) {
            const err = new Error('Selected team does not belong to this organization');
            err.statusCode = 400;
            throw err;
        }
    }

    const project = await prisma.project.create({
        data: {
            name: String(name).trim(),
            description: description ? String(description).trim() : null,
            userId,
            organizationId: organization.id,
            ...(teamId ? { teamId } : {})
        }
    });

    await auditOrgAction(userId, organization.id, 'ORG_PROJECT_CREATED', { projectId: project.id, name: project.name }, 'project', project.id);
    return project;
}

export async function listOrgDocuments(userId, orgIdOrSlug, { category = null, suiteId = null, limit = 50 } = {}) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'AUDITOR');
    const take = Math.min(Math.max(Number(limit) || 50, 1), 200);

    const rows = await prisma.analysis.findMany({
        where: {
            status: { not: 'DRAFT' },
            ...(category ? { documentCategory: category } : {}),
            ...(suiteId ? { suiteId } : {}),
            project: {
                OR: [
                    { organizationId: organization.id },
                    { team: { organizationId: organization.id } }
                ]
            }
        },
        orderBy: { updatedAt: 'desc' },
        take,
        select: {
            id: true,
            title: true,
            version: true,
            status: true,
            resultQuality: true,
            isFinalized: true,
            documentCategory: true,
            templateId: true,
            templateVersion: true,
            suiteId: true,
            suiteSlotKey: true,
            projectId: true,
            createdAt: true,
            updatedAt: true,
            project: { select: { id: true, name: true, teamId: true, organizationId: true } },
            baseline: { select: { state: true, approvedAt: true } }
        }
    });

    return rows.map((row) => ({
        ...row,
        organizationId: row.project?.organizationId || organization.id
    }));
}

export async function listOrgAuditLogs(userId, orgIdOrSlug, { limit = 100, action = null } = {}) {
    const { organization } = await assertOrgCapability(orgIdOrSlug, userId, 'canViewAuditLogs');
    const take = Math.min(Math.max(Number(limit) || 100, 1), 500);
    return prisma.auditLog.findMany({
        where: {
            organizationId: organization.id,
            ...(action ? { action: String(action) } : {})
        },
        orderBy: { createdAt: 'desc' },
        take,
        include: {
            user: { select: { id: true, name: true, email: true } }
        }
    });
}
