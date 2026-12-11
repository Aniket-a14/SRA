import { listProviderKeys, upsertProviderKey, deleteProviderKey, refreshProviderModels } from '../services/providers/providerKeyService.js';
import { discoverModels, ModelDiscoveryError } from '../services/providers/modelDiscovery.js';
import { listQuotaStates } from '../services/providers/modelQuotaService.js';
import { assertProjectAccess } from '../utils/ownership.js';
import { successResponse } from '../utils/response.js';
import { getPlanUsage } from '../services/planService.js';
import { getIndexingChoice, setIndexingChoice } from '../services/indexingChoiceService.js';
import { getSharedKnowledge, setSharedKnowledge } from '../services/sharedKnowledgeService.js';
import {
    changeTeamExtraSeats,
    createBillingPortal,
    createTeamCheckout,
    previewProToTeamUpgrade,
    previewTeamExtraSeats,
    upgradeProToTeam
} from '../services/billing/dodoCheckoutService.js';

/**
 * Per-model quota state, so the picker can grey out a spent model and Settings can show what
 * is left. Each row carries its `source`: PROVIDER rows are the provider's own headers (and
 * therefore already correct for the key's tier), COUNTED rows are our own tally because the
 * provider publishes nothing. The client must label the two differently.
 */
export const getModelQuota = async (req, res, next) => {
    try {
        return successResponse(res, await listQuotaStates(req.user.userId));
    } catch (error) {
        next(error);
    }
};

/**
 * The caller's plan and how much of the daily allowance is used, so the new-analysis screen can
 * say "2 of 3 left today" before a run is refused. Read-only and discloses no credential.
 */
export const getPlan = async (req, res, next) => {
    try {
        return successResponse(res, await getPlanUsage(req.user.userId));
    } catch (error) {
        next(error);
    }
};

/**
 * Starts a Pro or Team checkout for the signed-in user and returns Dodo's hosted checkout URL.
 * The session carries the user id, so the webhook credits this account whatever email is paid with.
 */
export const startTeamCheckout = async (req, res, next) => {
    try {
        const result = await createTeamCheckout(req.user.userId, {
            plan: req.body?.plan,
            cycle: req.body?.cycle,
            extraSeats: req.body?.extraSeats
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

/**
 * Previews a Pro-to-Team upgrade charge for the signed-in subscriber.
 */
export const previewUpgradeToTeam = async (req, res, next) => {
    try {
        const result = await previewProToTeamUpgrade(req.user.userId, {
            extraSeats: req.body?.extraSeats
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

/**
 * Upgrades an active Pro subscriber to Team via Dodo's Change Plan API.
 */
export const upgradeToTeam = async (req, res, next) => {
    try {
        const result = await upgradeProToTeam(req.user.userId, {
            extraSeats: req.body?.extraSeats
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

/**
 * Shows what an extra-seat change would charge today, before anything is charged.
 */
export const previewTeamSeats = async (req, res, next) => {
    try {
        const result = await previewTeamExtraSeats(req.user.userId, {
            extraSeats: req.body?.extraSeats
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

/**
 * Updates extra Team seats on the signed-in user's active Team subscription.
 */
export const updateTeamSeats = async (req, res, next) => {
    try {
        const result = await changeTeamExtraSeats(req.user.userId, {
            extraSeats: req.body?.extraSeats
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

/**
 * Opens a Dodo customer portal session for the signed-in user's Team subscription and returns
 * the hosted portal URL. Always reads the user id from req.user, never the request body.
 */
export const startBillingPortal = async (req, res, next) => {
    try {
        const result = await createBillingPortal(req.user.userId);
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

export const getProviderKeys = async (req, res, next) => {
    try {
        let organizationId = typeof req.query?.organizationId === 'string' && req.query.organizationId.trim()
            ? req.query.organizationId.trim()
            : null;
        const projectId = typeof req.query?.projectId === 'string' && req.query.projectId.trim()
            ? req.query.projectId.trim()
            : null;

        if (!organizationId && projectId) {
            const resolved = await assertProjectAccess(projectId, req.user.userId, 'VIEWER');
            organizationId = resolved?.project?.organizationId || resolved?.project?.team?.organizationId || null;
        }

        const keys = organizationId
            ? await listProviderKeys(req.user.userId, { organizationId })
            : await listProviderKeys(req.user.userId);
        return successResponse(res, keys);
    } catch (error) {
        next(error);
    }
};

/**
 * Verify a pasted key WITHOUT storing it, returning the models it can use.
 * Powers the "paste key → see your models" UX before the user commits to saving.
 */
export const verifyProviderKey = async (req, res, next) => {
    try {
        const { provider, apiKey } = req.body;
        const { models } = await discoverModels(provider, apiKey);
        return successResponse(res, { valid: true, models }, 'Key verified');
    } catch (error) {
        if (error instanceof ModelDiscoveryError) {
            error.statusCode = error.statusCode || 400;
        }
        next(error);
    }
};

export const putProviderKey = async (req, res, next) => {
    try {
        const { provider, apiKey, label } = req.body;

        // Verify the key against the provider before persisting it. An auth failure
        // rejects the save outright; a transient list-endpoint failure still lets a
        // valid key through (with no cached models) rather than blocking the user.
        let availableModels = null;
        try {
            const result = await discoverModels(provider, apiKey);
            availableModels = result.models;
        } catch (error) {
            if (error instanceof ModelDiscoveryError && error.kind === 'auth') {
                error.statusCode = 400;
                throw error;
            }
            // Non-auth (network/5xx): save the key, leave models to be discovered later.
        }

        const saved = await upsertProviderKey(req.user.userId, provider, apiKey, label, availableModels);
        return successResponse(res, saved, 'Provider key saved');
    } catch (error) {
        error.statusCode = error.statusCode || 400;
        next(error);
    }
};

/**
 * Re-discover the models for the key already stored, without asking the user to paste it
 * again. What a key can call changes over time (tier upgrade, model retirement), and the
 * cached list is otherwise frozen at whatever was true on the day it was saved.
 */
export const refreshProviderKeyModels = async (req, res, next) => {
    try {
        const { provider } = req.params;
        const updated = await refreshProviderModels(req.user.userId, provider, discoverModels);
        return successResponse(res, updated, 'Models refreshed');
    } catch (error) {
        if (error instanceof ModelDiscoveryError) {
            error.statusCode = error.statusCode || 400;
        }
        next(error);
    }
};

export const removeProviderKey = async (req, res, next) => {
    try {
        const { provider } = req.params;
        await deleteProviderKey(req.user.userId, provider);
        return successResponse(res, {}, 'Provider key removed');
    } catch (error) {
        next(error);
    }
};

export const getIndexing = async (req, res, next) => {
    try {
        return successResponse(res, await getIndexingChoice(req.user.userId));
    } catch (error) {
        next(error);
    }
};

export const putIndexing = async (req, res, next) => {
    try {
        const data = await setIndexingChoice(req.user.userId, req.body.provider);
        return successResponse(res, data, 'Search indexing updated');
    } catch (error) {
        next(error);
    }
};

export const getSharedKnowledgeSettings = async (req, res, next) => {
    try {
        return successResponse(res, await getSharedKnowledge(req.user.userId));
    } catch (error) {
        next(error);
    }
};

export const putSharedKnowledgeSettings = async (req, res, next) => {
    try {
        const data = await setSharedKnowledge(req.user.userId, req.body);
        return successResponse(res, data, 'Shared knowledge updated');
    } catch (error) {
        next(error);
    }
};
