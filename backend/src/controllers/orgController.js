import {
    acceptOrgInvite,
    attachTeamToOrg,
    createOrganization,
    createOrgInvite,
    createOrgProject,
    createOrgTeam,
    deleteOrganization,
    detachTeamFromOrg,
    getOrganization,
    listAttachableTeams,
    listOrganizations,
    listOrgAuditLogs,
    listOrgDocuments,
    listOrgProjects,
    removeOrgMember,
    revokeOrgInvite,
    transferOrgOwnership,
    updateOrganization,
    updateOrgMemberRole
} from '../services/orgService.js';
import {
    deleteOrgProviderKey,
    listOrgProviderKeys,
    saveOrgProviderKey
} from '../services/providers/providerKeyService.js';
import { discoverModels, ModelDiscoveryError } from '../services/providers/modelDiscovery.js';
import { getOrgOnboardingState, submitOrgOnboarding, testOrgTeiConnection, uploadOrgOnboardingFile } from '../services/orgOnboardingService.js';
import {
    changeOrgPlan,
    createOrgBillingPortal,
    createOrgCheckout,
    previewOrgCheckout,
    previewOrgPlanChange
} from '../services/billing/orgCheckoutService.js';
import { createOrgQuoteRequest } from '../services/billing/orgQuoteService.js';
import { auditOrgAction } from '../middleware/auditLogger.js';
import { assertOrgCapability } from '../utils/ownership.js';
import { successResponse } from '../utils/response.js';

export const getOrgs = async (req, res, next) => {
    try {
        const organizations = await listOrganizations(req.user.userId);
        return successResponse(res, { organizations });
    } catch (error) {
        next(error);
    }
};

export const postOrg = async (req, res, next) => {
    try {
        const organization = await createOrganization(req.user.userId, req.body);
        return successResponse(res, { organization }, 'Organization created', 201);
    } catch (error) {
        next(error);
    }
};

export const getOrg = async (req, res, next) => {
    try {
        const organization = await getOrganization(req.user.userId, req.params.id);
        return successResponse(res, { organization });
    } catch (error) {
        next(error);
    }
};

export const putOrg = async (req, res, next) => {
    try {
        const organization = await updateOrganization(req.user.userId, req.params.id, req.body);
        return successResponse(res, { organization }, 'Organization updated');
    } catch (error) {
        next(error);
    }
};

export const destroyOrg = async (req, res, next) => {
    try {
        const result = await deleteOrganization(req.user.userId, req.params.id);
        return successResponse(res, result, 'Organization deleted');
    } catch (error) {
        next(error);
    }
};

export const postTransferOwnership = async (req, res, next) => {
    try {
        const result = await transferOrgOwnership(req.user.userId, req.params.id, req.body);
        return successResponse(res, result, 'Organization ownership transferred');
    } catch (error) {
        next(error);
    }
};

export const getAttachableTeams = async (req, res, next) => {
    try {
        const teams = await listAttachableTeams(req.user.userId, req.params.id);
        return successResponse(res, { teams });
    } catch (error) {
        next(error);
    }
};

export const postOrgTeam = async (req, res, next) => {
    try {
        const team = await createOrgTeam(req.user.userId, req.params.id, req.body);
        return successResponse(res, { team }, 'Team created in organization', 201);
    } catch (error) {
        next(error);
    }
};

export const postAttachTeam = async (req, res, next) => {
    try {
        const team = await attachTeamToOrg(req.user.userId, req.params.id, req.body);
        return successResponse(res, { team }, 'Team attached to organization');
    } catch (error) {
        next(error);
    }
};

export const deleteDetachTeam = async (req, res, next) => {
    try {
        const team = await detachTeamFromOrg(req.user.userId, req.params.id, req.params.teamId);
        return successResponse(res, { team }, 'Team detached from organization');
    } catch (error) {
        next(error);
    }
};

export const postOrgInvite = async (req, res, next) => {
    try {
        const result = await createOrgInvite(req.user.userId, req.params.id, req.body);
        return successResponse(res, result, 'Organization invite created', 201);
    } catch (error) {
        next(error);
    }
};

export const deleteOrgInvite = async (req, res, next) => {
    try {
        const result = await revokeOrgInvite(req.user.userId, req.params.id, req.params.inviteId);
        return successResponse(res, result, 'Organization invite revoked');
    } catch (error) {
        next(error);
    }
};

export const postAcceptOrgInvite = async (req, res, next) => {
    try {
        const result = await acceptOrgInvite(req.user.userId, req.body.token);
        return successResponse(res, result, 'Organization invite accepted');
    } catch (error) {
        next(error);
    }
};

export const patchOrgMember = async (req, res, next) => {
    try {
        const member = await updateOrgMemberRole(req.user.userId, req.params.id, req.params.memberId, req.body.role);
        return successResponse(res, { member }, 'Member role updated');
    } catch (error) {
        next(error);
    }
};

export const deleteOrgMember = async (req, res, next) => {
    try {
        const result = await removeOrgMember(req.user.userId, req.params.id, req.params.memberId);
        return successResponse(res, result, 'Member removed');
    } catch (error) {
        next(error);
    }
};

export const postLeaveOrg = async (req, res, next) => {
    try {
        const result = await removeOrgMember(req.user.userId, req.params.id, req.user.userId);
        return successResponse(res, result, 'Left organization');
    } catch (error) {
        next(error);
    }
};

export const getOrgProjects = async (req, res, next) => {
    try {
        const projects = await listOrgProjects(req.user.userId, req.params.id);
        return successResponse(res, { projects });
    } catch (error) {
        next(error);
    }
};

export const postOrgProject = async (req, res, next) => {
    try {
        const project = await createOrgProject(req.user.userId, req.params.id, req.body);
        return successResponse(res, { project }, 'Organization project created', 201);
    } catch (error) {
        next(error);
    }
};

export const getOrgDocuments = async (req, res, next) => {
    try {
        const documents = await listOrgDocuments(req.user.userId, req.params.id, {
            category: req.query?.category || null,
            suiteId: req.query?.suiteId || null,
            limit: req.query?.limit
        });
        return successResponse(res, { documents });
    } catch (error) {
        next(error);
    }
};

export const getOrgAuditLogs = async (req, res, next) => {
    try {
        const logs = await listOrgAuditLogs(req.user.userId, req.params.id, {
            limit: req.query?.limit,
            action: req.query?.action || null
        });
        return successResponse(res, { logs });
    } catch (error) {
        next(error);
    }
};

export const getOrgKeys = async (req, res, next) => {
    try {
        const { organization } = await assertOrgCapability(req.params.id, req.user.userId, 'canManageKeys');
        const keys = await listOrgProviderKeys(organization.id);
        return successResponse(res, { keys });
    } catch (error) {
        next(error);
    }
};

export const putOrgKey = async (req, res, next) => {
    try {
        const { organization } = await assertOrgCapability(req.params.id, req.user.userId, 'canManageKeys');
        const { provider, apiKey, label } = req.body;
        let availableModels = null;
        try {
            const discovery = await discoverModels(provider, apiKey);
            availableModels = discovery?.models || null;
        } catch (err) {
            if (err instanceof ModelDiscoveryError && err.kind === 'auth') {
                err.statusCode = 400;
                throw err;
            }
            availableModels = null;
        }
        const key = await saveOrgProviderKey({
            organizationId: organization.id,
            provider,
            rawApiKey: apiKey,
            label,
            availableModels
        });
        // The provider only: an audit record must never hold any part of the key.
        await auditOrgAction(req.user.userId, organization.id, 'ORG_PROVIDER_KEY_SAVED', { provider });
        return successResponse(res, { key }, 'Organization provider key saved');
    } catch (error) {
        next(error);
    }
};

export const deleteOrgKey = async (req, res, next) => {
    try {
        const { organization } = await assertOrgCapability(req.params.id, req.user.userId, 'canManageKeys');
        await deleteOrgProviderKey(organization.id, req.params.provider);
        await auditOrgAction(req.user.userId, organization.id, 'ORG_PROVIDER_KEY_DELETED', { provider: req.params.provider });
        return successResponse(res, { deleted: true, provider: req.params.provider });
    } catch (error) {
        next(error);
    }
};

export const getOrgOnboarding = async (req, res, next) => {
    try {
        const onboarding = await getOrgOnboardingState(req.user.userId, req.params.id);
        return successResponse(res, { onboarding });
    } catch (error) {
        next(error);
    }
};

export const postOrgOnboarding = async (req, res, next) => {
    try {
        const onboarding = await submitOrgOnboarding(req.user.userId, req.params.id, req.body);
        return successResponse(res, { onboarding }, 'Organization setup request submitted', 201);
    } catch (error) {
        next(error);
    }
};

export const postOrgOnboardingFile = async (req, res, next) => {
    try {
        const uploaded = await uploadOrgOnboardingFile(req.user.userId, req.params.id, req.body);
        return successResponse(res, uploaded, 'Reference file uploaded for onboarding review', 201);
    } catch (error) {
        next(error);
    }
};

export const postOrgTestTei = async (req, res, next) => {
    try {
        const result = await testOrgTeiConnection(req.user.userId, req.params.id, req.body || {});
        return successResponse(res, result, result.reachable ? 'Indexing server reachable' : 'Indexing server unreachable');
    } catch (error) {
        next(error);
    }
};

export const postOrgBillingPreview = async (req, res, next) => {
    try {
        const result = await previewOrgCheckout(req.user.userId, req.params.id, {
            cycle: req.body?.cycle,
            people: req.body?.people,
            serverRegion: req.body?.serverRegion ?? null,
            billingCountry: req.body?.billingCountry ?? null
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

export const postOrgBillingCheckout = async (req, res, next) => {
    try {
        const result = await createOrgCheckout(req.user.userId, req.params.id, {
            cycle: req.body?.cycle,
            people: req.body?.people,
            serverRegion: req.body?.serverRegion ?? null
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

export const postOrgQuoteRequest = async (req, res, next) => {
    try {
        const result = await createOrgQuoteRequest(req.user.userId, req.params.id, {
            cycle: req.body?.cycle,
            people: req.body?.people,
            serverRegion: req.body?.serverRegion ?? null,
            contactEmail: req.body?.contactEmail,
            note: req.body?.note ?? null
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

export const postOrgPlanPreview = async (req, res, next) => {
    try {
        const result = await previewOrgPlanChange(req.user.userId, req.params.id, {
            people: req.body?.people,
            // Left out means keep the server the plan has; null means remove it.
            serverRegion: req.body?.serverRegion
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

export const postOrgPlanChange = async (req, res, next) => {
    try {
        const result = await changeOrgPlan(req.user.userId, req.params.id, {
            people: req.body?.people,
            serverRegion: req.body?.serverRegion
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

export const postOrgBillingPortal = async (req, res, next) => {
    try {
        const result = await createOrgBillingPortal(req.user.userId, req.params.id);
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};
