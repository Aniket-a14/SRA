import prisma from '../config/prisma.js';
import { successResponse } from '../utils/response.js';
import {
    assertProjectAccess,
    assertProjectCapability,
    assertTeamAccess,
    computeProjectCapabilities,
    evaluateProjectAccess,
    invalidateProjectMembersCaches,
    invalidateTeamMembersCaches,
    projectAccessWhere
} from '../utils/ownership.js';
import { moveProjectWorkspace } from '../services/teamService.js';
import logger from '../config/logger.js';
import {
    DASHBOARD_CACHE_TTL_S,
    invalidateUserDashboardCaches,
    readVersionedUserCache,
    userProjectsCacheKeys,
    writeVersionedUserCache
} from '../utils/userCache.js';

const inFlightProjectLoads = new Map();

export const createProject = async (req, res, next) => {
    try {
        const { name, description, teamId } = req.body;
        const userId = req.user.userId;

        if (!name) {
            const error = new Error('Project name is required');
            error.statusCode = 400;
            throw error;
        }

        const normalizedTeamId = teamId || null;
        let teamRole = null;
        if (normalizedTeamId) {
            const access = await assertTeamAccess(normalizedTeamId, userId, 'EDITOR');
            teamRole = access.role;
        }

        const project = await prisma.project.create({
            data: {
                name: String(name).trim(),
                description: description ? String(description).trim() : null,
                userId,
                teamId: normalizedTeamId
            },
            include: {
                team: { select: { id: true, name: true, slug: true } },
                _count: { select: { analyses: true, members: true } }
            }
        });

        if (normalizedTeamId) {
            await invalidateTeamMembersCaches(normalizedTeamId, userId);
        } else {
            await invalidateUserDashboardCaches(userId);
        }

        const myRole = normalizedTeamId ? (teamRole === 'OWNER' ? 'OWNER' : 'EDITOR') : 'OWNER';
        const capabilities = computeProjectCapabilities({
            effectiveRole: myRole,
            teamRole,
            grantSource: normalizedTeamId ? 'team' : 'direct'
        });

        return successResponse(res, { ...project, myRole, capabilities }, 'Project created', 201);
    } catch (error) {
        next(error);
    }
};

export const getProjects = async (req, res, next) => {
    try {
        if (!req.user || !req.user.userId) {
            logger.error({ msg: 'getProjects reached without a user context', requestId: req.id });
            return res.status(401).json({ error: 'User context missing' });
        }

        const userId = req.user.userId;
        const teamFilter = typeof req.query?.teamId === 'string' && req.query.teamId.trim()
            ? req.query.teamId.trim()
            : null;

        const cacheKeys = !teamFilter ? userProjectsCacheKeys(userId) : null;
        let verBefore = null;
        if (cacheKeys) {
            const { verBefore: v, cached } = await readVersionedUserCache(cacheKeys);
            verBefore = v;
            if (cached) {
                return successResponse(res, cached);
            }
            if (inFlightProjectLoads.has(userId)) {
                return successResponse(res, await inFlightProjectLoads.get(userId));
            }
        }

        const loadPromise = (async () => {
            try {
                const whereClause = teamFilter === 'personal'
                    ? { AND: [projectAccessWhere(userId), { teamId: null }] }
                    : teamFilter
                        ? { AND: [projectAccessWhere(userId), { teamId: teamFilter }] }
                        : projectAccessWhere(userId);

                const projects = await prisma.project.findMany({
                    where: whereClause,
                    orderBy: { updatedAt: 'desc' },
                    select: {
                        id: true,
                        name: true,
                        description: true,
                        userId: true,
                        teamId: true,
                        createdAt: true,
                        updatedAt: true,
                        _count: {
                            select: { analyses: true, members: true }
                        },
                        members: {
                            where: { userId },
                            select: { role: true, userId: true }
                        },
                        team: {
                            select: {
                                id: true,
                                name: true,
                                slug: true,
                                ownerId: true,
                                members: {
                                    where: { userId },
                                    select: { role: true, userId: true }
                                }
                            }
                        }
                    }
                });

                const formatted = projects.map(({ members, team, ...rest }) => {
                    const evaluated = evaluateProjectAccess({ ...rest, members, team }, userId);
                    return {
                        ...rest,
                        team: team ? { id: team.id, name: team.name, slug: team.slug } : null,
                        myRole: evaluated?.role || 'VIEWER',
                        capabilities: evaluated?.capabilities || null
                    };
                });

                if (cacheKeys) {
                    await writeVersionedUserCache(cacheKeys, verBefore, formatted, DASHBOARD_CACHE_TTL_S);
                }

                return formatted;
            } finally {
                if (cacheKeys) inFlightProjectLoads.delete(userId);
            }
        })();

        if (cacheKeys) inFlightProjectLoads.set(userId, loadPromise);
        return successResponse(res, await loadPromise);
    } catch (error) {
        next(error);
    }
};

export const getProject = async (req, res, next) => {
    try {
        const { id } = req.params;
        const userId = req.user.userId;

        const project = await prisma.project.findUnique({
            where: { id },
            include: {
                analyses: {
                    orderBy: { createdAt: 'desc' },
                    take: 20,
                    select: {
                        id: true,
                        title: true,
                        version: true,
                        status: true,
                        resultQuality: true,
                        isFinalized: true,
                        rootId: true,
                        parentId: true,
                        projectId: true,
                        createdAt: true,
                        updatedAt: true
                    }
                },
                members: {
                    where: { userId },
                    select: { id: true, role: true, userId: true }
                },
                team: {
                    select: {
                        id: true,
                        name: true,
                        slug: true,
                        ownerId: true,
                        members: {
                            where: { userId },
                            select: { id: true, role: true, userId: true }
                        }
                    }
                },
                _count: { select: { members: true } }
            }
        });

        const evaluated = project ? evaluateProjectAccess(project, userId) : null;
        if (!evaluated) {
            const err = new Error('Project not found');
            err.statusCode = 404;
            throw err;
        }

        const { members: _omitMembers, team, ...rest } = project;
        return successResponse(res, {
            ...rest,
            team: team ? { id: team.id, name: team.name, slug: team.slug } : null,
            myRole: evaluated.role,
            capabilities: evaluated.capabilities
        });
    } catch (error) {
        next(error);
    }
};

export const updateProject = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { name, description, teamId, expectedTeamId } = req.body;
        const userId = req.user.userId;

        await assertProjectAccess(id, userId, 'EDITOR');

        let latestProject = null;
        if (teamId !== undefined) {
            latestProject = await moveProjectWorkspace({
                projectId: id,
                actorUserId: userId,
                nextTeamId: teamId,
                expectedTeamId
            });
        }

        const hasFieldUpdates = name !== undefined || description !== undefined || req.body.settings !== undefined;
        if (hasFieldUpdates) {
            latestProject = await prisma.project.update({
                where: { id },
                data: {
                    ...(name !== undefined ? { name: String(name).trim() } : {}),
                    ...(description !== undefined ? { description: description ? String(description).trim() : null } : {}),
                    ...(req.body.settings !== undefined ? { settings: req.body.settings } : {})
                },
                include: {
                    team: { select: { id: true, name: true, slug: true } },
                    _count: { select: { analyses: true, members: true } }
                }
            });
        }

        if (!latestProject) {
            const access = await assertProjectAccess(id, userId, 'EDITOR');
            latestProject = access.project;
        }
        if (hasFieldUpdates && teamId === undefined) {
            await invalidateProjectMembersCaches(id, userId);
        }
        return successResponse(res, latestProject);
    } catch (error) {
        next(error);
    }
};

export const deleteProject = async (req, res, next) => {
    try {
        const { id } = req.params;
        await assertProjectCapability(id, req.user.userId, 'canDeleteProject');

        await invalidateProjectMembersCaches(id, req.user.userId);

        if (typeof prisma.$transaction === 'function') {
            await prisma.$transaction(async (tx) => {
                // Retire project-scoped RAG chunks & graph edges so teammates' or creator's
                // historical project context cannot bleed across deleted workspaces.
                if (typeof tx.knowledgeChunk?.updateMany === 'function') {
                    await tx.knowledgeChunk.updateMany({
                        where: {
                            isActive: true,
                            OR: [{ projectId: id }, { sourceAnalysis: { projectId: id } }]
                        },
                        data: { isActive: false, supersededAt: new Date() }
                    });
                }
                if (typeof tx.graphEdge?.updateMany === 'function') {
                    await tx.graphEdge.updateMany({
                        where: { projectId: id, isActive: true },
                        data: { isActive: false }
                    });
                }
                // Detach finalized analyses while keeping each author's original userId intact
                // (never silently transferring teammate-authored docs to project.userId).
                await tx.analysis.updateMany({
                    where: { projectId: id, isFinalized: true },
                    data: { projectId: null }
                });
                await tx.analysis.deleteMany({
                    where: { projectId: id, isFinalized: false }
                });
                await tx.project.delete({ where: { id } });
            });
        } else {
            await prisma.project.delete({ where: { id } });
        }

        return successResponse(res, null, 'Project deleted successfully');
    } catch (error) {
        next(error);
    }
};
