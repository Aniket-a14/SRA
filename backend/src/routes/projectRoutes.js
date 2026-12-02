import express from 'express';
import { authenticate, requireScope } from '../middleware/authMiddleware.js';
import { authLimiter } from '../middleware/rateLimiters.js';
import { createProject, getProjects, getProject, updateProject, deleteProject } from '../controllers/projectController.js';
import {
    acceptInvite,
    createInvite,
    deleteInvite,
    deleteMember,
    getMembers,
    patchMemberRole
} from '../controllers/projectMemberController.js';
import { getFullProjectGraph } from '../services/knowledge/graphService.js';
import { successResponse } from '../utils/response.js';
import { validate } from '../middleware/validationMiddleware.js';
import {
    acceptInviteSchema,
    createInviteSchema,
    inviteParamSchema,
    memberParamSchema,
    projectCreateSchema,
    projectGraphQuerySchema,
    projectIdParamSchema,
    projectUpdateSchema,
    updateMemberRoleSchema
} from '../utils/validationSchemas.js';

const router = express.Router();

router.use(authenticate);

// Invite redemption (authenticated, rate-limited)
router.post('/invites/accept', authLimiter, requireScope('write'), validate(acceptInviteSchema), acceptInvite);

// Get the full Knowledge Graph for a project (accessible to owner & project members)
router.get('/:id/graph', requireScope('read'), validate(projectGraphQuerySchema), async (req, res, next) => {
    try {
        const analysisId = typeof req.query?.analysisId === 'string' ? req.query.analysisId : null;
        const graph = await getFullProjectGraph(req.params.id, req.user.userId, { analysisId });
        return successResponse(res, graph, 'Knowledge Graph retrieved successfully');
    } catch (error) {
        next(error);
    }
});

// Collaborative membership & invite management
router.get('/:id/members', requireScope('read'), validate(projectIdParamSchema), getMembers);
router.post('/:id/invites', requireScope('admin'), validate(createInviteSchema), createInvite);
router.patch('/:id/members/:memberId', requireScope('admin'), validate(updateMemberRoleSchema), patchMemberRole);
router.delete('/:id/members/:memberId', requireScope('admin'), validate(memberParamSchema), deleteMember);
router.delete('/:id/invites/:inviteId', requireScope('admin'), validate(inviteParamSchema), deleteInvite);

router.post('/', requireScope('write'), validate(projectCreateSchema), createProject);
router.get('/', requireScope('read'), getProjects);
router.get('/:id', requireScope('read'), validate(projectIdParamSchema), getProject);
router.put('/:id', requireScope('write'), validate(projectUpdateSchema), updateProject);
router.delete('/:id', requireScope('admin'), validate(projectIdParamSchema), deleteProject);

export default router;
