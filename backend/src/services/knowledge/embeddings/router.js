import prisma from '../../../config/prisma.js';
import { getRedisClient } from '../../../config/redis.js';
import { decryptData } from '../../../utils/dataEncryption.js';
import logger from '../../../config/logger.js';
import { resolveProviderKey } from '../../providers/providerKeyService.js';
import { callCloudflareDriver, callGeminiEmbeddingDriver, callHuggingFaceFeatureDriver, callOpenAiCompatDriver } from './drivers.js';

export const BGE_CANONICAL_MODEL = 'bge-base-en-v1.5';
/** Only used by an organization that brings its own OpenAI key (embeddings mode org_byok_openai). */
export const OPENAI_CANONICAL_MODEL = 'openai/text-embedding-3-small-768';
/** Only used by an organization that brings its own Gemini key (embeddings mode org_byok_gemini). */
export const GEMINI_CANONICAL_MODEL = 'gemini/gemini-embedding-001-768';
export const VOYAGE_CANONICAL_MODEL = 'voyage/voyage-4-lite-768';
export const JINA_CANONICAL_MODEL = 'jina/jina-embeddings-v3-768';

/**
 * Platform tiers, cheapest first. The platform holds no OpenAI key: an "openai" entry left in
 * EMBEDDING_TIER_ORDER from an older config is ignored.
 */
export const DEFAULT_TIER_ORDER = 'cloudflare,huggingface,voyage,jina';

const DEFAULT_CIRCUIT_COOLDOWN_SECONDS = 60;
const DEFAULT_CF_DAILY_FREE_TOKENS = 1_400_000;

const inMemoryCircuits = new Map();
const inMemoryDailyQuota = new Map();

export function resetRouterStateForTests() {
    inMemoryCircuits.clear();
    inMemoryDailyQuota.clear();
}

export function estimateEmbeddingTokens(texts = []) {
    return (Array.isArray(texts) ? texts : [texts])
        .reduce((sum, item) => sum + Math.max(1, Math.ceil(String(item || '').length / 4)), 0);
}

function utcDayKey() {
    return new Date().toISOString().slice(0, 10);
}

export async function isDriverCircuitOpen(driverId) {
    const until = inMemoryCircuits.get(driverId);
    if (until && until > Date.now()) return true;
    if (until && until <= Date.now()) inMemoryCircuits.delete(driverId);

    const redis = getRedisClient();
    if (!redis) return false;
    try {
        const val = await redis.get(`embed:cb:${driverId}`);
        return Boolean(val);
    } catch {
        return false;
    }
}

export async function tripDriverCircuit(driverId, reason = 'error', cooldownSeconds = DEFAULT_CIRCUIT_COOLDOWN_SECONDS) {
    inMemoryCircuits.set(driverId, Date.now() + cooldownSeconds * 1000);
    const redis = getRedisClient();
    if (!redis) return;
    try {
        await redis.set(`embed:cb:${driverId}`, String(reason).slice(0, 120), 'EX', cooldownSeconds);
    } catch {
        // non-fatal
    }
}

export async function checkCloudflareQuotaAvailable(tokensNeeded = 0) {
    if (process.env.CLOUDFLARE_ALLOW_PAID_OVERAGE === 'true') return true;
    const cap = Number.parseInt(process.env.CLOUDFLARE_DAILY_FREE_TOKENS || '', 10) || DEFAULT_CF_DAILY_FREE_TOKENS;
    const dayKey = `embed:quota:cf:${utcDayKey()}`;

    const memUsed = inMemoryDailyQuota.get(dayKey) || 0;
    if (memUsed + tokensNeeded > cap) return false;

    const redis = getRedisClient();
    if (!redis) return true;
    try {
        const raw = await redis.get(dayKey);
        const redisUsed = Number.parseInt(raw || '0', 10) || 0;
        return (redisUsed + tokensNeeded) <= cap;
    } catch {
        return true;
    }
}

export async function recordCloudflareTokens(tokens = 0) {
    const dayKey = `embed:quota:cf:${utcDayKey()}`;
    const prev = inMemoryDailyQuota.get(dayKey) || 0;
    inMemoryDailyQuota.set(dayKey, prev + tokens);
    // Keep only current day in local memory map
    for (const k of inMemoryDailyQuota.keys()) {
        if (k !== dayKey) inMemoryDailyQuota.delete(k);
    }

    const redis = getRedisClient();
    if (!redis) return;
    try {
        if (typeof redis.incrby === 'function') {
            await redis.incrby(dayKey, tokens);
            await redis.expire(dayKey, 172800).catch(() => {});
        }
    } catch {
        // non-fatal
    }
}

export async function getEmbeddingRouterStatus() {
    const hasCf = Boolean(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_AI_API_TOKEN);
    const hasHf = Boolean(process.env.HF_EMBEDDING_API_KEY);
    const hasEnterpriseTei = Boolean(process.env.ENTERPRISE_PRIVATE_TEI_URL);
    const hasVoyage = Boolean(process.env.VOYAGE_EMBEDDING_API_KEY);
    const hasJina = Boolean(process.env.JINA_EMBEDDING_API_KEY);

    // Track B (Personal & Teams): zero self-hosted TEI; pure managed cascade (Cloudflare -> rest).
    const activeChain = [];
    if (process.env.EMBEDDINGS_DISABLED !== 'true') {
        const order = (process.env.EMBEDDING_TIER_ORDER || DEFAULT_TIER_ORDER)
            .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
        for (const name of order) {
            if (name === 'cloudflare' && hasCf) activeChain.push('cloudflare');
            else if (name === 'huggingface' && hasHf) activeChain.push('huggingface');
            else if (name === 'voyage' && hasVoyage) activeChain.push('voyage');
            else if (name === 'jina' && hasJina) activeChain.push('jina');
        }
    }

    const circuitOpen = {};
    for (const d of ['cloudflare', 'huggingface', 'enterprise_tei', 'voyage', 'jina']) {
        circuitOpen[d] = await isDriverCircuitOpen(d);
    }

    const cfWithinFreeQuota = await checkCloudflareQuotaAvailable(0);

    return {
        disabled: process.env.EMBEDDINGS_DISABLED === 'true',
        configured: activeChain.length > 0 || hasEnterpriseTei,
        activeChain,
        hasEnterprisePrivateTei: hasEnterpriseTei,
        cloudflareFreeQuotaRemaining: cfWithinFreeQuota,
        circuitOpen,
        primaryModel: activeChain.includes('cloudflare') || activeChain.includes('huggingface')
            ? BGE_CANONICAL_MODEL
            : (activeChain.includes('voyage')
                ? VOYAGE_CANONICAL_MODEL
                : (activeChain.includes('jina') ? JINA_CANONICAL_MODEL : null))
    };
}

/**
 * A user's or organization's own OpenAI key as the only indexing driver. `scope.prefix` is "ORG" or
 * "USER" and names the skip reasons. Never falls back to the platform: if the key is missing or
 * the model does not match the stored vectors, indexing degrades to keyword search.
 */
function buildOpenAiByokPlan({ scope, model, userId, organizationId = null, preferredModel }) {
    if (!userId) return { isolated: true, drivers: [], skippedReason: `${scope.prefix}_BYOK_NO_USER` };
    const openaiModel = model?.trim() || 'text-embedding-3-small';
    const canonical = openaiModel === 'text-embedding-3-small'
        ? OPENAI_CANONICAL_MODEL
        : `openai/${openaiModel}-768`;
    if (preferredModel && preferredModel !== canonical) {
        return { isolated: true, drivers: [], skippedReason: `${scope.prefix}_MODEL_MISMATCH` };
    }
    return resolveProviderKey(userId, 'OPENAI', openaiModel, { organizationId }).then((keyCfg) => ({
        isolated: true,
        drivers: [{
            id: scope.id,
            embeddingModel: canonical,
            isPaid: false,
            invoke: (texts) => callOpenAiCompatDriver({
                texts,
                baseUrl: 'https://api.openai.com/v1',
                apiKey: keyCfg.apiKey,
                model: openaiModel,
                extraBody: { dimensions: 768 },
                driverLabel: scope.label
            })
        }]
    })).catch((err) => {
        logger.warn({ msg: `[Embedding Router] ${scope.prefix} OpenAI key unavailable, degrading to lexical`, ...scope.logCtx, error: err.message });
        return { isolated: true, drivers: [], skippedReason: `${scope.prefix}_OPENAI_KEY_UNAVAILABLE` };
    });
}

/** Same for a Gemini key. gemini-embedding-001 is the default model. */
function buildGeminiByokPlan({ scope, model, userId, organizationId = null, preferredModel, purpose }) {
    if (!userId) return { isolated: true, drivers: [], skippedReason: `${scope.prefix}_BYOK_NO_USER` };
    const geminiModel = model?.trim() || 'gemini-embedding-001';
    const canonical = geminiModel === 'gemini-embedding-001'
        ? GEMINI_CANONICAL_MODEL
        : `gemini/${geminiModel}-768`;
    if (preferredModel && preferredModel !== canonical) {
        return { isolated: true, drivers: [], skippedReason: `${scope.prefix}_MODEL_MISMATCH` };
    }
    const taskType = (purpose === 'rag_query' || purpose === 'reuse_check') ? 'RETRIEVAL_QUERY' : 'RETRIEVAL_DOCUMENT';
    return resolveProviderKey(userId, 'GEMINI', geminiModel, { organizationId }).then((keyCfg) => ({
        isolated: true,
        drivers: [{
            id: scope.id,
            embeddingModel: canonical,
            isPaid: false,
            invoke: (texts) => callGeminiEmbeddingDriver({ texts, apiKey: keyCfg.apiKey, model: geminiModel, taskType })
        }]
    })).catch((err) => {
        logger.warn({ msg: `[Embedding Router] ${scope.prefix} Gemini key unavailable, degrading to lexical`, ...scope.logCtx, error: err.message });
        return { isolated: true, drivers: [], skippedReason: `${scope.prefix}_GEMINI_KEY_UNAVAILABLE` };
    });
}

/**
 * Resolve configured Personal / Team / Platform drivers in priority order
 * (zero self-hosted servers; free-first managed APIs -> low-cost overflow).
 * Self-hosted TEI is strictly reserved for Enterprise Organizations (`resolveOrgDriverChain`).
 */
function buildPlatformDrivers({ preferredModel = null, purpose = 'rag_query' } = {}) {
    const orderRaw = process.env.EMBEDDING_TIER_ORDER || DEFAULT_TIER_ORDER;
    const order = orderRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const skipPaidOverflow =
        purpose === 'backfill_free_only'
        || (purpose === 'semantic_cache' && process.env.EMBEDDING_SKIP_SEMANTIC_CACHE_ON_OVERFLOW !== 'false');

    const drivers = [];

    for (const name of order) {
        if (name === 'cloudflare' && process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_AI_API_TOKEN) {
            const canonicalModel = BGE_CANONICAL_MODEL;
            if (preferredModel && preferredModel !== canonicalModel) continue;
            drivers.push({
                id: 'cloudflare',
                embeddingModel: canonicalModel,
                isPaid: false,
                checkQuota: (tokens) => checkCloudflareQuotaAvailable(tokens),
                recordUsage: (tokens) => recordCloudflareTokens(tokens),
                invoke: (texts) => callCloudflareDriver({
                    texts,
                    accountId: process.env.CLOUDFLARE_ACCOUNT_ID.trim(),
                    apiToken: process.env.CLOUDFLARE_AI_API_TOKEN.trim(),
                    model: process.env.CLOUDFLARE_EMBEDDING_MODEL?.trim() || '@cf/baai/bge-base-en-v1.5'
                })
            });
        } else if (name === 'huggingface' && process.env.HF_EMBEDDING_API_KEY) {
            const canonicalModel = BGE_CANONICAL_MODEL;
            if (preferredModel && preferredModel !== canonicalModel) continue;
            drivers.push({
                id: 'huggingface',
                embeddingModel: canonicalModel,
                isPaid: false,
                invoke: (texts) => callHuggingFaceFeatureDriver({
                    texts,
                    apiToken: process.env.HF_EMBEDDING_API_KEY.trim(),
                    model: process.env.HF_EMBEDDING_MODEL?.trim() || 'BAAI/bge-base-en-v1.5'
                })
            });
        } else if (name === 'voyage' && !skipPaidOverflow && process.env.VOYAGE_EMBEDDING_API_KEY) {
            if (preferredModel && preferredModel !== VOYAGE_CANONICAL_MODEL) continue;
            drivers.push({
                id: 'voyage',
                embeddingModel: VOYAGE_CANONICAL_MODEL,
                isPaid: true,
                invoke: (texts) => callOpenAiCompatDriver({
                    texts,
                    baseUrl: process.env.VOYAGE_EMBEDDING_BASE_URL?.trim() || 'https://api.voyageai.com/v1',
                    apiKey: process.env.VOYAGE_EMBEDDING_API_KEY.trim(),
                    model: process.env.VOYAGE_EMBEDDING_MODEL?.trim() || 'voyage-4-lite',
                    extraBody: { output_dimension: 768 },
                    driverLabel: 'Voyage AI Embeddings'
                })
            });
        } else if (name === 'jina' && !skipPaidOverflow && process.env.JINA_EMBEDDING_API_KEY) {
            if (preferredModel && preferredModel !== JINA_CANONICAL_MODEL) continue;
            const jinaTask = (purpose === 'rag_query' || purpose === 'reuse_check') ? 'retrieval.query' : 'retrieval.passage';
            drivers.push({
                id: 'jina',
                embeddingModel: JINA_CANONICAL_MODEL,
                isPaid: true,
                invoke: (texts) => callOpenAiCompatDriver({
                    texts,
                    baseUrl: process.env.JINA_EMBEDDING_BASE_URL?.trim() || 'https://api.jina.ai/v1',
                    apiKey: process.env.JINA_EMBEDDING_API_KEY.trim(),
                    model: process.env.JINA_EMBEDDING_MODEL?.trim() || 'jina-embeddings-v3',
                    extraBody: {
                        dimensions: 768,
                        task: jinaTask,
                        normalized: true
                    },
                    driverLabel: 'Jina AI Embeddings'
                })
            });
        }
    }

    return drivers;
}

export async function resolveOrgDriverChain({ organizationId, userId, preferredModel, purpose }) {
    if (!organizationId) {
        // Outside an organization the person may have chosen to index with their own key. That choice
        // is a promise about where their text goes, so a lookup that fails closes to keyword search
        // instead of quietly using the shared platform.
        if (userId && typeof prisma.user?.findUnique === 'function') {
            let choice;
            try {
                const row = await prisma.user.findUnique({ where: { id: userId }, select: { indexingProvider: true } });
                choice = row?.indexingProvider || null;
            } catch (err) {
                logger.warn({ msg: '[Embedding Router] Indexing choice lookup failed; failing closed to lexical', userId, error: err.message });
                return { isolated: true, drivers: [], skippedReason: 'USER_INDEXING_LOOKUP_FAILED' };
            }
            if (choice === 'GEMINI') {
                return buildGeminiByokPlan({
                    scope: { prefix: 'USER', id: `user_gemini:${userId}`, logCtx: { userId } },
                    userId, preferredModel, purpose
                });
            }
            if (choice === 'OPENAI') {
                return buildOpenAiByokPlan({
                    scope: { prefix: 'USER', id: `user_openai:${userId}`, label: 'Personal OpenAI BYOK', logCtx: { userId } },
                    userId, preferredModel
                });
            }
            // A value this build does not know (a newer deploy wrote it) is still a promise about where
            // the text goes. Never read it as "no choice".
            if (choice) {
                logger.warn({ msg: '[Embedding Router] Unrecognized indexing choice; failing closed to lexical', userId, choice });
                return { isolated: true, drivers: [], skippedReason: 'USER_INDEXING_UNSUPPORTED' };
            }
        }
        return { isolated: false, drivers: buildPlatformDrivers({ preferredModel, purpose }) };
    }
    if (typeof prisma.organization?.findUnique !== 'function') {
        return { isolated: true, drivers: [], skippedReason: 'ORG_POLICY_LOOKUP_UNAVAILABLE' };
    }

    let org;
    try {
        org = await prisma.organization.findUnique({
            where: { id: organizationId },
            select: { id: true, policies: true }
        });
    } catch (err) {
        logger.warn({ msg: '[Embedding Router] Org policy lookup failed; failing closed to lexical_only', organizationId, error: err.message });
        return { isolated: true, drivers: [], skippedReason: 'ORG_POLICY_LOOKUP_FAILED' };
    }

    // Fail closed for unconfigured / legacy orgs lacking an explicit opt-in to `platform_hybrid`
    const embPolicy = org?.policies?.embeddings;
    if (!embPolicy) {
        return { isolated: true, drivers: [], skippedReason: 'ORG_LEXICAL_ONLY' };
    }
    if (embPolicy.mode === 'platform_hybrid') {
        return { isolated: false, drivers: buildPlatformDrivers({ preferredModel, purpose }) };
    }

    // Strict zero-egress PG lexical + Graph mode
    if (embPolicy.mode === 'lexical_only') {
        return { isolated: true, drivers: [], skippedReason: 'ORG_LEXICAL_ONLY' };
    }

    if (embPolicy.mode === 'zero_third_party_tei') {
        const isPendingWithoutUrl = embPolicy.provisioningStatus === 'PENDING_DEDICATED_TEI'
            && !embPolicy.privateTeiUrl
            && !embPolicy.opsManagedTeiUrl;
        if (isPendingWithoutUrl) {
            return { isolated: true, drivers: [], skippedReason: 'ORG_PENDING_DEDICATED_TEI' };
        }

        const usingCustomerUrl = Boolean(embPolicy.privateTeiUrl);
        const isOpsProvisioned = !usingCustomerUrl
            && (Boolean(embPolicy.opsManagedTeiUrl) || Boolean(process.env.ENTERPRISE_PRIVATE_TEI_URL));
        const rawUrl = embPolicy.privateTeiUrl || embPolicy.opsManagedTeiUrl || process.env.ENTERPRISE_PRIVATE_TEI_URL?.trim();
        if (!rawUrl) {
            return { isolated: true, drivers: [], skippedReason: 'ORG_PRIVATE_TEI_UNCONFIGURED' };
        }

        let bearerToken = null;
        if (embPolicy.encryptedTeiToken) {
            try {
                bearerToken = decryptData(embPolicy.encryptedTeiToken);
            } catch (err) {
                logger.warn({ msg: '[Embedding Router] Failed to decrypt Org private TEI token', organizationId, error: err.message });
                return { isolated: true, drivers: [], skippedReason: 'ORG_TEI_TOKEN_DECRYPT_FAILED' };
            }
        } else if (!usingCustomerUrl && process.env.ENTERPRISE_PRIVATE_TEI_API_KEY) {
            bearerToken = process.env.ENTERPRISE_PRIVATE_TEI_API_KEY.trim();
        }

        const canonicalModel = embPolicy.embeddingModel || process.env.TEI_CANONICAL_MODEL_ID || BGE_CANONICAL_MODEL;
        if (preferredModel && preferredModel !== canonicalModel) {
            return { isolated: true, drivers: [], skippedReason: 'ORG_MODEL_MISMATCH' };
        }

        const allowInternal = usingCustomerUrl
            ? process.env.ALLOW_PRIVATE_NETWORK_TEI_URLS === 'true'
            : (isOpsProvisioned || process.env.ALLOW_PRIVATE_NETWORK_TEI_URLS === 'true');

        return {
            isolated: true,
            drivers: [{
                id: `enterprise_tei:${organizationId}`,
                embeddingModel: canonicalModel,
                isPaid: false,
                invoke: (texts) => callOpenAiCompatDriver({
                    texts,
                    baseUrl: rawUrl,
                    apiKey: bearerToken,
                    model: embPolicy.teiModelName || process.env.TEI_EMBEDDING_MODEL?.trim() || 'BAAI/bge-base-en-v1.5',
                    driverLabel: 'Enterprise Private TEI',
                    allowInternal
                })
            }]
        };
    }

    if (embPolicy.mode === 'org_byok_openai') {
        return buildOpenAiByokPlan({
            scope: { prefix: 'ORG', id: `org_openai:${organizationId}`, label: 'Organization OpenAI BYOK', logCtx: { organizationId } },
            model: embPolicy.openaiModel, userId, organizationId, preferredModel
        });
    }

    if (embPolicy.mode === 'org_byok_gemini') {
        return buildGeminiByokPlan({
            scope: { prefix: 'ORG', id: `org_gemini:${organizationId}`, logCtx: { organizationId } },
            model: embPolicy.geminiModel, userId, organizationId, preferredModel, purpose
        });
    }

    return { isolated: true, drivers: [], skippedReason: 'ORG_UNKNOWN_EMBEDDING_MODE' };
}

/**
 * Resolve & execute embedding generation across the configured hybrid driver chain.
 * Never throws; returns `{ vectors: null, embeddingModel: null, skippedReason }` on
 * outage/lexical-only mode so callers gracefully degrade to PG tsvector + Graph.
 */
export async function routeEmbeddingBatch({
    texts,
    organizationId = null,
    userId = null,
    purpose = 'rag_query',
    preferredModel = null
}) {
    if (!Array.isArray(texts) || texts.length === 0) {
        return { vectors: [], embeddingModel: null, driverId: null };
    }
    if (process.env.EMBEDDINGS_DISABLED === 'true') {
        return { vectors: null, embeddingModel: null, driverId: null, skippedReason: 'EMBEDDINGS_DISABLED' };
    }

    const plan = await resolveOrgDriverChain({ organizationId, userId, preferredModel, purpose });
    if (plan.drivers.length === 0) {
        return {
            vectors: null,
            embeddingModel: null,
            driverId: null,
            skippedReason: plan.skippedReason || 'NO_DRIVERS_CONFIGURED'
        };
    }

    const tokensNeeded = estimateEmbeddingTokens(texts);

    for (const driver of plan.drivers) {
        if (await isDriverCircuitOpen(driver.id)) {
            continue;
        }
        if (typeof driver.checkQuota === 'function' && !(await driver.checkQuota(tokensNeeded))) {
            logger.info({ msg: '[Embedding Router] Free daily quota threshold reached; cascading', driver: driver.id, tokensNeeded });
            continue;
        }

        try {
            const vectors = await driver.invoke(texts);
            if (typeof driver.recordUsage === 'function') {
                await driver.recordUsage(tokensNeeded);
            }
            return {
                vectors,
                embeddingModel: driver.embeddingModel,
                driverId: driver.id
            };
        } catch (err) {
            logger.warn({
                msg: '[Embedding Router] Driver failed; tripping cooldown and failing over',
                driver: driver.id,
                purpose,
                error: err.message
            });
            await tripDriverCircuit(driver.id, err.message);
        }
    }

    return {
        vectors: null,
        embeddingModel: null,
        driverId: null,
        skippedReason: plan.isolated ? 'ISOLATED_DRIVER_UNAVAILABLE' : 'ALL_DRIVERS_EXHAUSTED'
    };
}
