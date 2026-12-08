import prisma from '../config/prisma.js';
import logger from '../config/logger.js';
import { assertProjectAccess, assertTeamAccess, invalidateProjectMembersCaches } from '../utils/ownership.js';

export const ensureProjectExists = async (userId, projectId, srsData, text, teamId = null) => {
    const normalizedTeamId = typeof teamId === 'string' && teamId.trim() ? teamId.trim() : null;

    if (projectId) {
        const { project } = await assertProjectAccess(projectId, userId, 'EDITOR');
        return project.id;
    }

    if (normalizedTeamId) {
        await assertTeamAccess(normalizedTeamId, userId, 'EDITOR');
    }

    logger.info({ msg: 'Analysis started without Project ID. Auto-creating in workspace...', teamId: normalizedTeamId });
    let projectName = 'New Project';

    if (srsData?.details?.projectName?.content) {
        projectName = srsData.details.projectName.content.trim();
    } else if (srsData?.details?.fullDescription?.content) {
        projectName = srsData.details.fullDescription.content.split('\n')[0].slice(0, 50).trim();
    } else if (text) {
        projectName = text.split('\n')[0].slice(0, 50).trim();
    }

    if (!projectName || projectName.length < 3) {
        projectName = `Project ${new Date().toLocaleDateString()}`;
    }

    // Scope lookup strictly to the active workspace so personal and team specs with
    // matching titles never hijack each other across boundaries.
    const existingProject = await prisma.project.findFirst({
        where: normalizedTeamId
            ? { teamId: normalizedTeamId, name: projectName }
            : { userId, teamId: null, organizationId: null, name: projectName }
    });

    if (existingProject) {
        logger.info({ msg: 'Reusing existing workspace project', projectId: existingProject.id, teamId: normalizedTeamId });
        return existingProject.id;
    }

    const newProject = await prisma.project.create({
        data: {
            name: projectName,
            description: 'Auto-created from analysis',
            userId,
            ...(normalizedTeamId ? { teamId: normalizedTeamId } : {})
        }
    });
    logger.info({ msg: 'Auto-created workspace project', projectId: newProject.id, teamId: normalizedTeamId });
    await invalidateProjectMembersCaches(newProject.id, userId);
    return newProject.id;
};
