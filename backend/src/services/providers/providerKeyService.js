import { Prisma } from '../../generated/prisma/index.js';
import prisma from '../../config/prisma.js';
import { encryptData, decryptData, maskSensitiveData } from '../../utils/dataEncryption.js';
import { resolveOrgAccess } from '../../utils/ownership.js';
import { normalizeProvider, DEFAULT_MODELS } from './index.js';

/**
 * Resolves the decrypted API key + model to use for a given user/provider pair for
 * **every AI call the platform makes on that user's behalf**.
 *
 * BYOK is mandatory on every provider, including Gemini. There is no platform Gemini API
 * key anywhere in SRA: embeddings run on the free-first hybrid router / dedicated TEI
 * (see embeddingService) while generation, the validation gate, auto-fix, alignment checks,
 * surgical refinement, feature expansion, diagram repair, graph extraction, and optional RAG
 * LLM reranking all run on the caller's or organization's own BYOK key.
 *
 * With `organizationId` the organization's shared key is also eligible, but only for a caller
 * who is, right now, a member allowed to create documents. The id arrives from analyses and
 * stored settings that outlive project shares and memberships, so it is never proof of either.
 * When the organization sets `policies.requireOrgProviderKeys`, personal keys are not used at
 * all for its work.
 *
 * @returns {Promise<{ apiKey: string, modelName: string, provider: string }>}
 * @throws {Error} (statusCode 400) if there is no usable active key for the chosen provider
 * @throws {Error} (statusCode 403) if the organization requires its keys and the caller may not use them
 */
export async function resolveProviderKey(userId, provider, requestedModelName = null, { organizationId = null } = {}) {
    const normalized = normalizeProvider(provider);

    const orgScope = await resolveOrgKeyScope(userId, organizationId);
    if (orgScope.required && !orgScope.allowed) {
        const error = new Error('This organization requires its own provider keys, and only members who can create documents may use them.');
        error.statusCode = 403;
        throw error;
    }

    let record = orgScope.required ? null : await prisma.userProviderKey.findUnique({
        where: { userId_provider: { userId, provider: normalized } }
    });

    if ((!record || !record.isActive) && orgScope.allowed && typeof prisma.orgProviderKey?.findUnique === 'function') {
        const orgKey = await prisma.orgProviderKey.findUnique({
            where: { organizationId_provider: { organizationId, provider: normalized } }
        });
        if (orgKey && orgKey.isActive) {
            record = orgKey;
        }
    }

    if (record && record.isActive) {
        if (!requestedModelName && normalized !== 'GEMINI') {
            const error = new Error(`No model selected for ${normalized}. SRA is BYOK for ${normalized} — choose a model in Settings before generating.`);
            error.statusCode = 400;
            throw error;
        }
        const firstDiscovered = Array.isArray(record.availableModels) ? record.availableModels[0]?.id : null;
        const modelName = requestedModelName
            || process.env.GEMINI_MODEL_NAME?.trim()
            || firstDiscovered
            || (() => {
                try {
                    return DEFAULT_MODELS[normalized];
                } catch {
                    const err = new Error(`No model selected for ${normalized}. Choose a model in Settings before generating.`);
                    err.statusCode = 400;
                    throw err;
                }
            })();

        // The token ceilings were captured per model during discovery against this key.
        // Passing them along is what lets the pipeline size each generation to the model
        // instead of a fixed budget that truncates on small models and wastes headroom on
        // large ones. Absent (older key records, or a provider whose list omits them) the
        // callers fall back to the static defaults.
        const selected = Array.isArray(record.availableModels)
            ? record.availableModels.find((m) => m?.id === modelName)
            : null;

        return {
            provider: normalized,
            apiKey: decryptData(record.encryptedKey),
            modelName,
            inputTokenLimit: selected?.inputTokenLimit,
            outputTokenLimit: selected?.outputTokenLimit
        };
    }

    const error = new Error(orgScope.required
        ? `Your organization requires its own provider keys and has no active ${normalized} key. Ask an organization admin to add one, or pick another provider.`
        : `No ${normalized} API key configured. Add your own ${normalized} key in Settings before generating.`);
    // A missing user key is a client-fixable condition, not a server fault; without this
    // it surfaces as an opaque 500 instead of a message the UI can act on.
    error.statusCode = 400;
    throw error;
}

/** Whether `userId` may spend the organization's key, and whether its policy demands that key. */
async function resolveOrgKeyScope(userId, organizationId) {
    if (!organizationId) return { allowed: false, required: false };
    const access = await resolveOrgAccess(organizationId, userId);
    // Non-members have no access record, but the policy still binds the organization's work.
    const organization = access?.organization
        ?? await prisma.organization?.findUnique?.({ where: { id: organizationId }, select: { policies: true } });
    return {
        allowed: access?.capabilities?.canCreateDocuments === true,
        required: organization?.policies?.requireOrgProviderKeys === true
    };
}

/**
 * Resolve the provider config for a user from an analysis's stored prompt settings.
 * Returns `{}` under MOCK_AI so mocked runs never need a key or a model.
 *
 * The returned object is spread into `analyzeText`-style settings via `asAiSettings`.
 *
 * @param {string} userId
 * @param {{ modelProvider?: string, modelName?: string }} [settings]
 */
export async function resolveProviderForUser(userId, settings = {}) {
    // userId is carried on the config even under MOCK_AI so quota attribution and RAG
    // scoping both have it — the two consumers that must never guess whose data this is.
    if (process.env.MOCK_AI === 'true') return { userId };
    return {
        ...(await resolveProviderKey(userId, settings?.modelProvider, settings?.modelName, {
            organizationId: settings?.organizationId || null
        })),
        userId
    };
}

/**
 * Adapt a resolved provider config to the shape `aiService.analyzeText`/`repairDiagram`
 * expect. Undefined fields fall through to those functions' own defaults, which is what
 * makes the MOCK_AI `{}` case work unchanged.
 *
 * @param {{ provider?: string, apiKey?: string, modelName?: string }} [providerConfig]
 */
export function asAiSettings(providerConfig = {}) {
    return {
        apiKey: providerConfig?.apiKey,
        modelProvider: providerConfig?.provider,
        modelName: providerConfig?.modelName,
        // Carried through so service-level calls (which bypass BaseAgent) size their
        // output budget against the same model ceiling the agents use.
        outputTokenLimit: providerConfig?.outputTokenLimit,
        inputTokenLimit: providerConfig?.inputTokenLimit,
        // Whose key this spends. analyzeText needs it to attribute quota and to scope RAG;
        // both fail closed without it rather than guessing.
        userId: providerConfig?.userId
    };
}

/**
 * The user's stored keys. With `organizationId`, the keys `resolveProviderKey` would actually
 * use for that organization's work, so model fallback sees the same set.
 */
export async function listProviderKeys(userId, { organizationId = null } = {}) {
    const orgScope = await resolveOrgKeyScope(userId, organizationId);
    const sharedKeys = async () => (orgScope.allowed
        ? (await listOrgProviderKeys(organizationId)).filter((key) => key.isActive)
        : []);
    if (orgScope.required) return sharedKeys();

    const records = await prisma.userProviderKey.findMany({
        where: { userId },
        select: { id: true, provider: true, maskedKey: true, label: true, availableModels: true, isActive: true, createdAt: true, updatedAt: true }
    });
    if (!orgScope.allowed) return records;

    const own = records.filter((key) => key.isActive);
    const covered = new Set(own.map((key) => key.provider));
    return [...own, ...(await sharedKeys()).filter((key) => !covered.has(key.provider))];
}

export async function upsertProviderKey(userId, provider, rawKey, label = null, availableModels = null) {
    const normalized = normalizeProvider(provider);
    if (!rawKey || typeof rawKey !== 'string' || rawKey.trim().length === 0) {
        throw new Error('API key is required');
    }

    const encryptedKey = encryptData(rawKey.trim());
    const maskedKey = maskSensitiveData(rawKey.trim());

    // The model list belongs to the KEY, not the provider. Writing DbNull (rather than
    // skipping the field with `?? undefined`) is deliberate: a replaced key must never
    // inherit the previous key's models. Two keys for the same provider can differ
    // completely — a free-tier Gemini key cannot call any *-pro model that a paid key
    // can — so a stale list would offer models that 429 at generation time.
    const models = availableModels ?? Prisma.DbNull;

    return prisma.userProviderKey.upsert({
        where: { userId_provider: { userId, provider: normalized } },
        create: { userId, provider: normalized, encryptedKey, maskedKey, label, availableModels: models, isActive: true },
        update: { encryptedKey, maskedKey, label, availableModels: models, isActive: true },
        select: { id: true, provider: true, maskedKey: true, label: true, availableModels: true, isActive: true, createdAt: true, updatedAt: true }
    });
}

/**
 * Re-run discovery against the key already stored for this user/provider and refresh the
 * cached model list. Model availability is a property of the key over time, not just at
 * save: a tier upgrade adds models and a retired model disappears, neither of which the
 * cached list would ever reflect otherwise.
 *
 * @param {(provider: string, apiKey: string) => Promise<{models: Array<{id:string,label:string}>}>} discover
 * @returns {Promise<{ provider: string, availableModels: Array }>}
 */
export async function refreshProviderModels(userId, provider, discover) {
    const normalized = normalizeProvider(provider);
    const record = await prisma.userProviderKey.findUnique({
        where: { userId_provider: { userId, provider: normalized } }
    });

    if (!record || !record.isActive) {
        const error = new Error(`No active ${normalized} key to refresh. Add one in Settings first.`);
        error.statusCode = 404;
        throw error;
    }

    const { models } = await discover(normalized, decryptData(record.encryptedKey));

    const updated = await prisma.userProviderKey.update({
        where: { userId_provider: { userId, provider: normalized } },
        data: { availableModels: models },
        select: { id: true, provider: true, maskedKey: true, label: true, availableModels: true, isActive: true, createdAt: true, updatedAt: true }
    });
    return updated;
}

export async function deleteProviderKey(userId, provider) {
    const normalized = normalizeProvider(provider);
    try {
        await prisma.userProviderKey.delete({
            where: { userId_provider: { userId, provider: normalized } }
        });
    } catch (error) {
        // P2025 = record not found — deleting an already-absent key is a no-op, not an error.
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')) {
            throw error;
        }
    }
}

export async function listOrgProviderKeys(organizationId) {
    return prisma.orgProviderKey.findMany({
        where: { organizationId },
        orderBy: { provider: 'asc' },
        select: {
            id: true,
            organizationId: true,
            provider: true,
            maskedKey: true,
            label: true,
            availableModels: true,
            isActive: true,
            createdAt: true,
            updatedAt: true
        }
    });
}

export async function saveOrgProviderKey({ organizationId, provider, rawApiKey, label = null, availableModels = null }) {
    const normalized = normalizeProvider(provider);
    const trimmedKey = String(rawApiKey || '').trim();
    const encryptedKey = encryptData(trimmedKey);
    const maskedKey = maskSensitiveData(trimmedKey);
    const models = availableModels ?? Prisma.DbNull;

    return prisma.orgProviderKey.upsert({
        where: { organizationId_provider: { organizationId, provider: normalized } },
        create: { organizationId, provider: normalized, encryptedKey, maskedKey, label, availableModels: models, isActive: true },
        update: { encryptedKey, maskedKey, label, availableModels: models, isActive: true },
        select: {
            id: true,
            organizationId: true,
            provider: true,
            maskedKey: true,
            label: true,
            availableModels: true,
            isActive: true,
            createdAt: true,
            updatedAt: true
        }
    });
}

export async function deleteOrgProviderKey(organizationId, provider) {
    const normalized = normalizeProvider(provider);
    try {
        await prisma.orgProviderKey.delete({
            where: { organizationId_provider: { organizationId, provider: normalized } }
        });
    } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')) {
            throw error;
        }
    }
}
