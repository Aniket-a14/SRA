import express from 'express';
import { authenticate } from '../middleware/authMiddleware.js';
import { authLimiter } from '../middleware/rateLimiters.js';
import { validate } from '../middleware/validationMiddleware.js';
import {
    acceptOrgInviteSchema,
    attachTeamOrgSchema,
    createOrgInviteSchema,
    createOrgProjectSchema,
    createOrgSchema,
    createOrgTeamSchema,
    orgParamSchema,
    orgProviderKeySchema,
    updateOrgMemberRoleSchema,
    updateOrgSchema
} from '../utils/validationSchemas.js';
import {
    deleteDetachTeam,
    deleteOrgInvite,
    deleteOrgKey,
    deleteOrgMember,
    destroyOrg,
    getAttachableTeams,
    getOrg,
    getOrgAuditLogs,
    getOrgDocuments,
    getOrgKeys,
    getOrgProjects,
    getOrgs,
    patchOrgMember,
    postAcceptOrgInvite,
    postAttachTeam,
    postLeaveOrg,
    postOrg,
    postOrgInvite,
    postOrgProject,
    postOrgTeam,
    putOrg,
    putOrgKey
} from '../controllers/orgController.js';

const router = express.Router();

router.use(authenticate);

router.post('/invites/accept', authLimiter, validate(acceptOrgInviteSchema), postAcceptOrgInvite);

router.get('/', getOrgs);
router.post('/', validate(createOrgSchema), postOrg);
router.get('/:id', validate(orgParamSchema), getOrg);
router.put('/:id', validate(updateOrgSchema), putOrg);
router.delete('/:id', validate(orgParamSchema), destroyOrg);

router.post('/:id/leave', validate(orgParamSchema), postLeaveOrg);
router.post('/:id/invites', validate(createOrgInviteSchema), postOrgInvite);
router.delete('/:id/invites/:inviteId', deleteOrgInvite);
router.patch('/:id/members/:memberId', validate(updateOrgMemberRoleSchema), patchOrgMember);
router.delete('/:id/members/:memberId', deleteOrgMember);

router.get('/:id/attachable-teams', validate(orgParamSchema), getAttachableTeams);
router.post('/:id/teams', validate(createOrgTeamSchema), postOrgTeam);
router.post('/:id/teams/attach', validate(attachTeamOrgSchema), postAttachTeam);
router.delete('/:id/teams/:teamId', deleteDetachTeam);

router.get('/:id/projects', validate(orgParamSchema), getOrgProjects);
router.post('/:id/projects', validate(createOrgProjectSchema), postOrgProject);
router.get('/:id/documents', validate(orgParamSchema), getOrgDocuments);
router.get('/:id/audit-logs', validate(orgParamSchema), getOrgAuditLogs);

router.get('/:id/keys', validate(orgParamSchema), getOrgKeys);
router.put('/:id/keys', validate(orgProviderKeySchema), putOrgKey);
router.delete('/:id/keys/:provider', deleteOrgKey);

export default router;
