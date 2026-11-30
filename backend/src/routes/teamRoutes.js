import express from 'express';
import { authenticate, requireScope } from '../middleware/authMiddleware.js';
import { authLimiter } from '../middleware/rateLimiters.js';
import { validate } from '../middleware/validationMiddleware.js';
import {
    acceptTeamInviteSchema,
    assignTeamProjectSchema,
    createTeamInviteSchema,
    createTeamSchema,
    teamInviteParamSchema,
    teamMemberParamSchema,
    teamParamSchema,
    teamProjectParamSchema,
    updateTeamMemberRoleSchema,
    updateTeamSchema
} from '../utils/validationSchemas.js';
import {
    destroyTeam,
    destroyTeamInvite,
    destroyTeamMember,
    destroyTeamProject,
    getTeam,
    getTeams,
    patchTeamMember,
    postAcceptTeamInvite,
    postAssignTeamProject,
    postLeaveTeam,
    postTeam,
    postTeamInvite,
    putTeam
} from '../controllers/teamController.js';

const router = express.Router();

router.use(authenticate);

// Invite redemption (authenticated, rate-limited)
router.post('/invites/accept', authLimiter, requireScope('write'), validate(acceptTeamInviteSchema), postAcceptTeamInvite);

router.get('/', requireScope('read'), getTeams);
router.post('/', requireScope('write'), validate(createTeamSchema), postTeam);
router.get('/:id', requireScope('read'), validate(teamParamSchema), getTeam);
router.put('/:id', requireScope('write'), validate(updateTeamSchema), putTeam);
router.delete('/:id', requireScope('admin'), validate(teamParamSchema), destroyTeam);

router.post('/:id/leave', requireScope('write'), validate(teamParamSchema), postLeaveTeam);
router.post('/:id/invites', requireScope('admin'), validate(createTeamInviteSchema), postTeamInvite);
router.delete('/:id/invites/:inviteId', requireScope('admin'), validate(teamInviteParamSchema), destroyTeamInvite);
router.patch('/:id/members/:memberId', requireScope('admin'), validate(updateTeamMemberRoleSchema), patchTeamMember);
router.delete('/:id/members/:memberId', requireScope('admin'), validate(teamMemberParamSchema), destroyTeamMember);

router.post('/:id/projects', requireScope('write'), validate(assignTeamProjectSchema), postAssignTeamProject);
router.delete('/:id/projects/:projectId', requireScope('write'), validate(teamProjectParamSchema), destroyTeamProject);

export default router;
