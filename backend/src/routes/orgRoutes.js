import express from 'express';
import { authenticate, requireScope } from '../middleware/authMiddleware.js';
import { authLimiter, billingPreviewLimiter, quoteRequestLimiter } from '../middleware/rateLimiters.js';
import { validate } from '../middleware/validationMiddleware.js';
import {
    acceptOrgInviteSchema,
    attachTeamOrgSchema,
    createOrgInviteSchema,
    createOrgProjectSchema,
    createOrgSchema,
    createOrgTeamSchema,
    orgOnboardingFileSchema,
    orgOnboardingSchema,
    orgParamSchema,
    orgBillingCheckoutSchema,
    orgBillingPreviewSchema,
    orgPlanChangeSchema,
    orgQuoteRequestSchema,
    orgProviderKeySchema,
    orgTestTeiSchema,
    updateOrgMemberRoleSchema,
    updateOrgSchema
} from '../utils/validationSchemas.js';
import { transferOrgOwnershipSchema } from '../utils/orgOwnershipSchemas.js';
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
    getOrgOnboarding,
    getOrgProjects,
    getOrgs,
    patchOrgMember,
    postAcceptOrgInvite,
    postAttachTeam,
    postLeaveOrg,
    postOrg,
    postOrgInvite,
    postOrgOnboarding,
    postOrgOnboardingFile,
    postOrgBillingCheckout,
    postOrgBillingPortal,
    postOrgBillingPreview,
    postOrgPlanChange,
    postOrgPlanPreview,
    postOrgQuoteRequest,
    postOrgProject,
    postOrgTeam,
    postOrgTestTei,
    postTransferOwnership,
    putOrg,
    putOrgKey
} from '../controllers/orgController.js';

const router = express.Router();

router.use(authenticate);

// API-key scopes follow teamRoutes.js: reads need `read`, ordinary work `write`, and anything
// that grants, revokes or destroys access (or handles provider credentials) needs `admin`.
router.post('/invites/accept', authLimiter, requireScope('write'), validate(acceptOrgInviteSchema), postAcceptOrgInvite);

router.get('/', requireScope('read'), getOrgs);
router.post('/', requireScope('write'), validate(createOrgSchema), postOrg);
router.get('/:id', requireScope('read'), validate(orgParamSchema), getOrg);
router.put('/:id', requireScope('admin'), validate(updateOrgSchema), putOrg);
router.delete('/:id', requireScope('admin'), validate(orgParamSchema), destroyOrg);

router.post('/:id/leave', requireScope('write'), validate(orgParamSchema), postLeaveOrg);
router.post('/:id/transfer-ownership', requireScope('admin'), validate(transferOrgOwnershipSchema), postTransferOwnership);
router.post('/:id/invites', requireScope('admin'), validate(createOrgInviteSchema), postOrgInvite);
router.delete('/:id/invites/:inviteId', requireScope('admin'), deleteOrgInvite);
router.patch('/:id/members/:memberId', requireScope('admin'), validate(updateOrgMemberRoleSchema), patchOrgMember);
router.delete('/:id/members/:memberId', requireScope('admin'), deleteOrgMember);

router.get('/:id/attachable-teams', requireScope('read'), validate(orgParamSchema), getAttachableTeams);
router.post('/:id/teams', requireScope('write'), validate(createOrgTeamSchema), postOrgTeam);
router.post('/:id/teams/attach', requireScope('admin'), validate(attachTeamOrgSchema), postAttachTeam);
router.delete('/:id/teams/:teamId', requireScope('admin'), deleteDetachTeam);

router.get('/:id/projects', requireScope('read'), validate(orgParamSchema), getOrgProjects);
router.post('/:id/projects', requireScope('write'), validate(createOrgProjectSchema), postOrgProject);
router.get('/:id/documents', requireScope('read'), validate(orgParamSchema), getOrgDocuments);
router.get('/:id/audit-logs', requireScope('read'), validate(orgParamSchema), getOrgAuditLogs);

router.get('/:id/keys', requireScope('admin'), validate(orgParamSchema), getOrgKeys);
router.put('/:id/keys', requireScope('admin'), validate(orgProviderKeySchema), putOrgKey);
router.delete('/:id/keys/:provider', requireScope('admin'), deleteOrgKey);

router.get('/:id/onboarding', requireScope('read'), validate(orgParamSchema), getOrgOnboarding);
router.post('/:id/onboarding', requireScope('admin'), validate(orgOnboardingSchema), postOrgOnboarding);
router.post('/:id/onboarding/files', requireScope('admin'), validate(orgOnboardingFileSchema), postOrgOnboardingFile);
router.post('/:id/servers/test-tei', requireScope('admin'), validate(orgTestTeiSchema), postOrgTestTei);

router.post('/:id/billing/preview', billingPreviewLimiter, requireScope('admin'), validate(orgBillingPreviewSchema), postOrgBillingPreview);
router.post('/:id/billing/checkout', requireScope('admin'), validate(orgBillingCheckoutSchema), postOrgBillingCheckout);
router.post('/:id/billing/plan/preview', billingPreviewLimiter, requireScope('admin'), validate(orgPlanChangeSchema), postOrgPlanPreview);
router.post('/:id/billing/quote', quoteRequestLimiter, requireScope('admin'), validate(orgQuoteRequestSchema), postOrgQuoteRequest);
router.post('/:id/billing/plan', requireScope('admin'), validate(orgPlanChangeSchema), postOrgPlanChange);
router.post('/:id/billing/portal', requireScope('admin'), validate(orgParamSchema), postOrgBillingPortal);

export default router;
