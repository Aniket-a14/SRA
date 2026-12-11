import { successResponse } from '../utils/response.js';
import {
    acceptPlatformAdminInvite,
    createPlatformAdminInvite,
    listPlatformAdminsOverview,
    revokePlatformAdminInvite,
    updatePlatformAdmin
} from '../services/superAdmin/adminService.js';
import { getVercelDeploymentLogs, getVercelOverview, triggerVercelRedeploy } from '../services/superAdmin/vercelService.js';
import { getGithubOverview, rerunFailedGithubWorkflow } from '../services/superAdmin/githubService.js';
import { getDbOpsOverview, recoverStalledAnalyses } from '../services/superAdmin/dbOpsService.js';
import { acknowledgeAlert, getAttentionOverview } from '../services/superAdmin/attentionService.js';
import { setUserPlanOps } from '../services/superAdmin/userPlanOpsService.js';
import {
    createOrgSetupInviteOps,
    listOrgOnboardingOps,
    provisionOrgTeiOps,
    updateOrgBillingOps
} from '../services/superAdmin/orgOpsService.js';
import { createOrgSetupFeeLink } from '../services/billing/orgSetupFeeService.js';
import { checkRefundEligibility } from '../services/superAdmin/refundCheckService.js';

export const getAttention = async (req, res, next) => {
    try {
        const includeAcknowledged = req.query.includeAck === 'true';
        const bypassCache = req.query.refresh === 'true';
        const data = await getAttentionOverview({ includeAcknowledged, bypassCache });
        return successResponse(res, { ...data, callerRole: req.platformAdmin.role }, 'Attention overview retrieved');
    } catch (error) {
        return next(error);
    }
};

export const postAcknowledgeAlert = async (req, res, next) => {
    try {
        const { fingerprint, category, hours, note } = req.body;
        const data = await acknowledgeAlert({
            fingerprint,
            category,
            hours,
            note,
            actorUserId: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, { acknowledgement: data }, 'Alert acknowledged');
    } catch (error) {
        return next(error);
    }
};

export const getVercel = async (req, res, next) => {
    try {
        const logLevel = ['error', 'error_warning', 'all'].includes(req.query.level)
            ? req.query.level
            : 'error_warning';
        const bypassCache = req.query.refresh === 'true';
        const data = await getVercelOverview({ logLevel, bypassCache });
        return successResponse(res, data, 'Vercel telemetry retrieved');
    } catch (error) {
        return next(error);
    }
};

export const getVercelLogs = async (req, res, next) => {
    try {
        const targetKey = String(req.query.target || 'backend');
        const deploymentId = req.query.deploymentId ? String(req.query.deploymentId) : null;
        const level = ['error', 'error_warning', 'all'].includes(req.query.level)
            ? req.query.level
            : 'error_warning';
        const data = await getVercelDeploymentLogs({ targetKey, deploymentId, level });
        return successResponse(res, data, 'Vercel logs retrieved');
    } catch (error) {
        return next(error);
    }
};

export const postVercelRedeploy = async (req, res, next) => {
    try {
        const { targetKey } = req.body;
        const data = await triggerVercelRedeploy({
            targetKey,
            actorUserId: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, data, 'Vercel production redeploy triggered');
    } catch (error) {
        return next(error);
    }
};

export const getGithub = async (req, res, next) => {
    try {
        const bypassCache = req.query.refresh === 'true';
        const vercel = await getVercelOverview({ logLevel: 'error', bypassCache }).catch(() => null);
        const data = await getGithubOverview({ vercelOverview: vercel, bypassCache });
        return successResponse(res, data, 'GitHub telemetry retrieved');
    } catch (error) {
        return next(error);
    }
};

export const postGithubRerun = async (req, res, next) => {
    try {
        const { runId } = req.params;
        const data = await rerunFailedGithubWorkflow({
            runId,
            actorUserId: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, data, 'GitHub failed workflow jobs re-run requested');
    } catch (error) {
        return next(error);
    }
};

export const getDatabaseOps = async (req, res, next) => {
    try {
        const data = await getDbOpsOverview();
        return successResponse(res, data, 'Database operational telemetry retrieved');
    } catch (error) {
        return next(error);
    }
};

export const postRecoverStalled = async (req, res, next) => {
    try {
        const minAgeMinutes = req.body?.minAgeMinutes;
        const data = await recoverStalledAnalyses({
            minAgeMinutes,
            actorUserId: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, data, 'Stalled analyses recovery completed');
    } catch (error) {
        return next(error);
    }
};

export const getAdmins = async (req, res, next) => {
    try {
        const data = await listPlatformAdminsOverview();
        return successResponse(res, { ...data, callerRole: req.platformAdmin.role }, 'Super Admins retrieved');
    } catch (error) {
        return next(error);
    }
};

export const postAdminInvite = async (req, res, next) => {
    try {
        const { email, role } = req.body;
        const data = await createPlatformAdminInvite({
            email,
            role,
            invitedById: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, data, 'Super Admin invitation created', 201);
    } catch (error) {
        return next(error);
    }
};

export const postAcceptAdminInvite = async (req, res, next) => {
    try {
        if (req.user.authMethod !== 'session') {
            const error = new Error('Super Admin invitations must be accepted via an interactive browser session.');
            error.statusCode = 403;
            throw error;
        }
        const { token } = req.body;
        const admin = await acceptPlatformAdminInvite({
            token,
            userId: req.user.userId,
            userEmail: req.user.email,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, { admin }, 'Super Admin access activated');
    } catch (error) {
        return next(error);
    }
};

export const deleteAdminInvite = async (req, res, next) => {
    try {
        const { inviteId } = req.params;
        const data = await revokePlatformAdminInvite({
            inviteId,
            actorUserId: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, data, 'Super Admin invitation revoked');
    } catch (error) {
        return next(error);
    }
};

export const patchOrRevokeAdmin = async (req, res, next) => {
    try {
        const { adminId } = req.params;
        const { role } = req.body;
        const data = await updatePlatformAdmin({
            adminId,
            action: 'role',
            role,
            actorUserId: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, { admin: data }, 'Super Admin role updated');
    } catch (error) {
        return next(error);
    }
};

export const deleteAdmin = async (req, res, next) => {
    try {
        const { adminId } = req.params;
        const data = await updatePlatformAdmin({
            adminId,
            action: 'revoke',
            actorUserId: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, { admin: data }, 'Super Admin access revoked');
    } catch (error) {
        return next(error);
    }
};

export const getOrgOps = async (req, res, next) => {
    try {
        const data = await listOrgOnboardingOps();
        return successResponse(res, { ...data, callerRole: req.platformAdmin.role }, 'Organization onboarding telemetry retrieved');
    } catch (error) {
        return next(error);
    }
};

export const patchUserPlan = async (req, res, next) => {
    try {
        const data = await setUserPlanOps({ ...req.body, actorUserId: req.user.userId });
        return successResponse(res, data, 'Account plan updated');
    } catch (error) {
        return next(error);
    }
};

export const patchOrgBilling = async (req, res, next) => {
    try {
        const data = await updateOrgBillingOps({
            orgId: req.params.orgId,
            patch: req.body,
            actorUserId: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, data, 'Organization billing updated');
    } catch (error) {
        return next(error);
    }
};

export const postOrgSetupFeeLink = async (req, res, next) => {
    try {
        const data = await createOrgSetupFeeLink({
            orgId: req.params.orgId,
            email: req.body?.email,
            actorUserId: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, data, 'Setup fee payment link created', 201);
    } catch (error) {
        return next(error);
    }
};

export const patchOrgTei = async (req, res, next) => {
    try {
        const data = await provisionOrgTeiOps({
            orgId: req.params.orgId,
            opsManagedTeiUrl: req.body?.opsManagedTeiUrl ?? null,
            teiModelName: req.body?.teiModelName ?? null,
            actorUserId: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, data, 'Organization TEI configuration updated');
    } catch (error) {
        return next(error);
    }
};

export const postOrgSetupInvite = async (req, res, next) => {
    try {
        const data = await createOrgSetupInviteOps({
            orgId: req.params.orgId,
            email: req.body?.email,
            actorUserId: req.user.userId,
            ipAddress: req.ip,
            userAgent: req.headers['user-agent']
        });
        return successResponse(res, data, 'Organization setup invite generated', 201);
    } catch (error) {
        return next(error);
    }
};

export const postRefundCheck = async (req, res, next) => {
    try {
        const data = await checkRefundEligibility({
            kind: req.body.kind,
            email: req.body.email,
            orgId: req.body.orgId
        });
        return successResponse(res, data, 'Refund check complete');
    } catch (error) {
        return next(error);
    }
};
