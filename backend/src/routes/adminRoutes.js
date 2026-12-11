import express from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authMiddleware.js';
import { authLimiter } from '../middleware/rateLimiters.js';
import { validate } from '../middleware/validationMiddleware.js';
import { noStoreHeaders, requireSuperAdmin } from '../middleware/superAdminMiddleware.js';
import {
    deleteAdmin,
    deleteAdminInvite,
    getAdmins,
    getAttention,
    getDatabaseOps,
    getGithub,
    getOrgOps,
    getVercel,
    getVercelLogs,
    patchOrgBilling,
    postOrgSetupFeeLink,
    patchUserPlan,
    patchOrgTei,
    patchOrRevokeAdmin,
    postAcceptAdminInvite,
    postAcknowledgeAlert,
    postAdminInvite,
    postGithubRerun,
    postOrgSetupInvite,
    postRecoverStalled,
    postVercelRedeploy,
    postRefundCheck
} from '../controllers/adminController.js';

const router = express.Router();

const acceptInviteSchema = z.object({
    body: z.object({
        token: z.string().trim().min(16).max(256)
    })
});

const createInviteSchema = z.object({
    body: z.object({
        email: z.string().trim().email().max(254),
        role: z.enum(['FULL_ADMIN', 'VIEWER']).default('VIEWER')
    })
});

const updateAdminRoleSchema = z.object({
    params: z.object({
        adminId: z.string().uuid()
    }),
    body: z.object({
        role: z.enum(['FULL_ADMIN', 'VIEWER'])
    })
});

const ackAlertSchema = z.object({
    body: z.object({
        fingerprint: z.string().trim().min(3).max(160),
        category: z.string().trim().min(2).max(40).optional(),
        hours: z.number().int().min(1).max(168).optional(),
        note: z.string().trim().max(200).optional()
    })
});

const redeploySchema = z.object({
    body: z.object({
        targetKey: z.enum(['frontend', 'backend', 'pdf'])
    })
});

const recoverStalledSchema = z.object({
    body: z.object({
        minAgeMinutes: z.number().int().min(15).max(1440).optional()
    }).optional()
});

const idParamSchema = (paramName) => z.object({
    params: z.object({
        [paramName]: z.string().uuid()
    })
});

const updateOrgBillingSchema = z.object({
    params: z.object({ orgId: z.string().uuid() }),
    body: z.object({
        planTier: z.enum(['TRIAL', 'TEAM', 'ORGANIZATION', 'ENTERPRISE']).optional(),
        status: z.enum(['TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELED', 'MANUAL']).optional(),
        onboardingStatus: z.enum(['NEEDS_SETUP', 'IN_PROGRESS', 'ACTIVE', 'SUSPENDED']).optional(),
        seatLimit: z.number().int().min(1).max(10000).optional(),
        // Where the customer's dedicated embedding server runs. A label for ops, never charged here.
        dedicatedServerRegion: z.enum(['US', 'INDIA', 'EU', 'APAC']).nullable().optional(),
        // Ops tick "the server is already set up": the customer's pages show it as ready.
        dedicatedServerReady: z.boolean().optional(),
        // Ops tick "our team has started work on the server": the setup fee stops being refundable.
        dedicatedServerWorkStarted: z.boolean().optional(),
        // Send the customer a short "your plan is set up" email, to this address and only when given.
        confirmationEmail: z.string().trim().toLowerCase().email().max(254).optional(),
        billingCycle: z.string().trim().max(24).nullable().optional(),
        // Extend (or end) the 7 day trial. Only read while status is TRIALING.
        trialEndsAt: z.string().datetime().nullable().optional(),
        opsNotes: z.string().trim().max(240).nullable().optional()
    }).refine((body) => Object.keys(body).length > 0, { message: 'Provide at least one billing field to update' })
});

const refundCheckSchema = z.object({
    body: z.object({
        kind: z.enum(['plan', 'setup']),
        // The account's sign-in email (Pro or Team). Sent in the body, never the URL, so it stays out of access logs.
        email: z.string().trim().toLowerCase().email().max(254).optional(),
        orgId: z.string().uuid().optional()
    })
});

const updateUserPlanSchema = z.object({
    body: z.object({
        email: z.string().trim().toLowerCase().email().max(254),
        plan: z.enum(['PERSONAL', 'PRO', 'TEAM']),
        planPeriodEnd: z.string().datetime().nullable().optional(),
        teamExtraSeats: z.number().int().min(0).max(50).optional(),
        // What was agreed (price, invoice number). Kept in the audit trail only.
        note: z.string().trim().max(240).nullable().optional(),
        // Send the customer a short "your plan is set up" email.
        notifyCustomer: z.boolean().optional()
    })
});

const provisionOrgTeiSchema = z.object({
    params: z.object({ orgId: z.string().uuid() }),
    body: z.object({
        opsManagedTeiUrl: z.string().trim().max(500).nullable().optional(),
        teiModelName: z.string().trim().max(120).nullable().optional()
    })
});

const createOrgSetupInviteSchema = z.object({
    params: z.object({ orgId: z.string().uuid() }),
    body: z.object({
        email: z.string().trim().email().max(254)
    })
});

router.use(noStoreHeaders);
router.use(authenticate);

// Invited user accepts before becoming an active PlatformAdmin (session-only + email match)
router.post('/invites/accept', authLimiter, validate(acceptInviteSchema), postAcceptAdminInvite);

// Read endpoints (VIEWER and FULL_ADMIN)
router.get('/attention', requireSuperAdmin('VIEWER'), getAttention);
router.get('/vercel/overview', requireSuperAdmin('VIEWER'), getVercel);
router.get('/vercel/logs', requireSuperAdmin('VIEWER'), getVercelLogs);
router.get('/github/overview', requireSuperAdmin('VIEWER'), getGithub);
router.get('/db/overview', requireSuperAdmin('VIEWER'), getDatabaseOps);
router.get('/admins', requireSuperAdmin('VIEWER'), getAdmins);
router.get('/orgs', requireSuperAdmin('VIEWER'), getOrgOps);

// Mutation endpoints (FULL_ADMIN only)
router.post('/attention/ack', requireSuperAdmin('FULL_ADMIN'), validate(ackAlertSchema), postAcknowledgeAlert);
router.post('/vercel/redeploy', requireSuperAdmin('FULL_ADMIN'), validate(redeploySchema), postVercelRedeploy);
router.post('/github/workflows/:runId/rerun', requireSuperAdmin('FULL_ADMIN'), postGithubRerun);
router.post('/db/recover-stalled', requireSuperAdmin('FULL_ADMIN'), validate(recoverStalledSchema), postRecoverStalled);
router.patch('/orgs/:orgId/billing', requireSuperAdmin('FULL_ADMIN'), validate(updateOrgBillingSchema), patchOrgBilling);
// Answers a question and changes nothing, but it finds an account by email and reads Dodo, so it is
// FULL_ADMIN like the other lookups by email. POST only to keep the email out of the URL.
router.post('/billing/refund-check', requireSuperAdmin('FULL_ADMIN'), validate(refundCheckSchema), postRefundCheck);
router.patch('/users/plan', requireSuperAdmin('FULL_ADMIN'), validate(updateUserPlanSchema), patchUserPlan);
router.patch('/orgs/:orgId/tei', requireSuperAdmin('FULL_ADMIN'), validate(provisionOrgTeiSchema), patchOrgTei);
router.post('/orgs/:orgId/setup-invite', requireSuperAdmin('FULL_ADMIN'), validate(createOrgSetupInviteSchema), postOrgSetupInvite);
router.post('/orgs/:orgId/setup-fee-link', requireSuperAdmin('FULL_ADMIN'), validate(createOrgSetupInviteSchema), postOrgSetupFeeLink);
router.post('/admins/invites', requireSuperAdmin('FULL_ADMIN'), validate(createInviteSchema), postAdminInvite);
router.delete('/admins/invites/:inviteId', requireSuperAdmin('FULL_ADMIN'), validate(idParamSchema('inviteId')), deleteAdminInvite);
router.patch('/admins/:adminId', requireSuperAdmin('FULL_ADMIN'), validate(updateAdminRoleSchema), patchOrRevokeAdmin);
router.delete('/admins/:adminId', requireSuperAdmin('FULL_ADMIN'), validate(idParamSchema('adminId')), deleteAdmin);

export default router;
