import prisma from '../config/prisma.js';
import { successResponse } from '../utils/response.js';
import {
    assertProjectAccess,
    invalidateProjectMembersCaches,
    projectAccessWhere
} from '../utils/ownership.js';
import logger from '../config/logger.js';

export const createProject = async (req, res, next) => {
    try {
        const { name, description } = req.body;

        if (!name) {
            const error = new Error('Project name is required');
            error.statusCode = 400;
            throw error;
        }

        const project = await prisma.project.create({
            data: {
                name,
                description,
                userId: req.user.userId
            }
        });

        return successResponse(res, { ...project, myRole: 'OWNER' }, 'Project created', 201);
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
        const projects = await prisma.project.findMany({
            where: projectAccessWhere(userId),
            orderBy: { updatedAt: 'desc' },
            include: {
                _count: {
                    select: { analyses: true, members: true }
                },
                members: {
                    where: { userId },
                    select: { role: true }
                }
            }
        });

        const formatted = projects.map(({ members, ...rest }) => ({
            ...rest,
            myRole: rest.userId === userId ? 'OWNER' : (members?.[0]?.role || 'VIEWER')
        }));

        return successResponse(res, formatted);
    } catch (error) {
        next(error);
    }
};

export const getProject = async (req, res, next) => {
    try {
        const { id } = req.params;
        const userId = req.user.userId;
        const { role } = await assertProjectAccess(id, userId, 'VIEWER');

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
                _count: { select: { members: true } }
            }
        });

        return successResponse(res, { ...project, myRole: role });
    } catch (error) {
        next(error);
    }
};

export const updateProject = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { name, description } = req.body;

        await assertProjectAccess(id, req.user.userId, 'EDITOR');

        const updated = await prisma.project.update({
            where: { id },
            data: {
                name: name || undefined,
                description: description || undefined,
                settings: req.body.settings || undefined
            }
        });

        return successResponse(res, updated);
    } catch (error) {
        next(error);
    }
};

export const deleteProject = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { project } = await assertProjectAccess(id, req.user.userId, 'OWNER');

        await invalidateProjectMembersCaches(id, req.user.userId);

        // Prevent leaving non-finalized collaborator-authored rows stranded with projectId = NULL
        // (which would leak back to another user's private `Analysis.userId` view). Keep finalized
        // rows re-pinned to the canonical project owner so KnowledgeChunk links remain intact.
        if (typeof prisma.$transaction === 'function') {
            await prisma.$transaction(async (tx) => {
                await tx.analysis.updateMany({
                    where: { projectId: id, isFinalized: true, userId: { not: project.userId } },
                    data: { userId: project.userId, projectId: null }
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
