import { createHash } from 'node:crypto';
import { getEmbeddingDimensions } from '../../config/models.js';
import { getRedisClient } from '../../config/redis.js';
import logger from '../../config/logger.js';
import {
    BGE_CANONICAL_MODEL,
    resolveOrgDriverChain,
    routeEmbeddingBatch
} from './embeddings/router.js';

const MAX_EMBED_CHARS = 24000;
const MAX_BATCH_SIZE = 100;
const CACHE_TTL_SECONDS = 604800; // 7 days

function floatsToBase64(floats) {
    return Buffer.from(new Float32Array(floats).buffer).toString('base64');
}

function base64ToFloats(base64Str) {
    const buffer = Buffer.from(base64Str, 'base64');
    const floatArray = new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / Float32Array.BYTES_PER_ELEMENT);
    return Array.from(floatArray);
}

function normalizeEmbeddingInput(text) {
    const raw = typeof text === 'string' ? text : String(text ?? '');
    return raw.length > MAX_EMBED_CHARS ? raw.slice(0, MAX_EMBED_CHARS) : raw;
}

/** Models whose vector depends on whether the text is a search query or a stored passage. */
const TASK_AWARE_MODEL_PREFIXES = ['gemini/', 'jina/'];

export function embedTaskFlavor(modelId, purpose) {
    if (!TASK_AWARE_MODEL_PREFIXES.some((prefix) => String(modelId || '').startsWith(prefix))) return '';
    return purpose === 'rag_query' || purpose === 'reuse_check' ? ':q' : ':d';
}

/**
 * Redis key for one cached vector. For task-aware models the key also carries the task, so a
 * query vector is never served back as a passage vector (they differ for the same text).
 */
export function buildEmbedCacheKey(text, modelId = BGE_CANONICAL_MODEL, purpose = 'rag_query') {
    const hash = createHash('sha256').update(text).digest('hex');
    const dims = getEmbeddingDimensions();
    return `cache:embed:bin:${modelId}:${dims}${embedTaskFlavor(modelId, purpose)}:${hash}`;
}

function defaultCacheModelForContext(preferredModel) {
    if (preferredModel) return preferredModel;
    if (process.env.CLOUDFLARE_ACCOUNT_ID || process.env.HF_EMBEDDING_API_KEY || process.env.ENTERPRISE_PRIVATE_TEI_URL) {
        return process.env.TEI_CANONICAL_MODEL_ID || BGE_CANONICAL_MODEL;
    }
    if (process.env.VOYAGE_EMBEDDING_API_KEY) return 'voyage/voyage-4-lite-768';
    if (process.env.JINA_EMBEDDING_API_KEY) return 'jina/jina-embeddings-v3-768';
    return BGE_CANONICAL_MODEL;
}

/**
 * Batch embed texts through the hybrid cost-first router (`Cloudflare -> TEI -> Voyage/Jina -> PG Lexical`)
 * and stamp the resolved `embeddingModel` so coordinate spaces remain strictly isolated.
 *
 * @returns {Promise<{ vectors: Array<number[]|null>|null, embeddingModel: string|null, driverId: string|null, skippedReason?: string }>}
 */
export async function embedBatchWithMeta(texts, {
    organizationId = null,
    userId = null,
    purpose = 'rag_query',
    preferredModel = null
} = {}) {
    if (!Array.isArray(texts) || texts.length === 0) {
        return { vectors: [], embeddingModel: null, driverId: null };
    }
    if (process.env.EMBEDDINGS_DISABLED === 'true') {
        return { vectors: null, embeddingModel: null, driverId: null, skippedReason: 'EMBEDDINGS_DISABLED' };
    }

    // Resolve the org's isolation & primary driver policy BEFORE probing Redis so lexical-only
    // or org-BYOK workspaces never bypass isolation or inherit vectors from another model space.
    let plan = null;
    if (typeof resolveOrgDriverChain === 'function') {
        plan = await resolveOrgDriverChain({ organizationId, userId, preferredModel, purpose });
        if (plan.drivers.length === 0) {
            return {
                vectors: null,
                embeddingModel: null,
                driverId: null,
                skippedReason: plan.skippedReason || 'NO_DRIVERS_CONFIGURED'
            };
        }
    }

    const normalizedTexts = texts.map(normalizeEmbeddingInput);
    const redis = getRedisClient();
    const probeModel = preferredModel || plan?.drivers?.[0]?.embeddingModel || defaultCacheModelForContext(preferredModel);
    const cacheKeys = normalizedTexts.map((t) => buildEmbedCacheKey(t, probeModel, purpose));

    const results = new Array(normalizedTexts.length).fill(null);
    const missingIndices = [];
    const missingTexts = [];

    // Try cached vectors for the expected primary model before consuming any external driver quota
    if (redis) {
        try {
            const cachedValues = typeof redis.mget === 'function'
                ? await redis.mget(...cacheKeys)
                : await Promise.all(cacheKeys.map((k) => redis.get(k).catch(() => null)));

            for (let i = 0; i < normalizedTexts.length; i++) {
                const cached = Array.isArray(cachedValues) ? cachedValues[i] : null;
                if (cached) {
                    results[i] = base64ToFloats(cached);
                } else {
                    missingIndices.push(i);
                    missingTexts.push(normalizedTexts[i]);
                }
            }
        } catch (cacheErr) {
            logger.warn({ msg: '[Embedding Service] Cache read error', error: cacheErr.message });
            for (let i = 0; i < normalizedTexts.length; i++) {
                missingIndices.push(i);
                missingTexts.push(normalizedTexts[i]);
            }
        }
    } else {
        for (let i = 0; i < normalizedTexts.length; i++) {
            missingIndices.push(i);
            missingTexts.push(normalizedTexts[i]);
        }
    }

    if (missingTexts.length === 0) {
        return { vectors: results, embeddingModel: probeModel, driverId: 'redis_cache' };
    }

    let resolvedModel = null;
    let resolvedDriver = null;
    let skippedReason = null;

    for (let offset = 0; offset < missingTexts.length; offset += MAX_BATCH_SIZE) {
        const sliceTexts = missingTexts.slice(offset, offset + MAX_BATCH_SIZE);
        const sliceIndices = missingIndices.slice(offset, offset + MAX_BATCH_SIZE);

        const routeRes = await routeEmbeddingBatch({
            texts: sliceTexts,
            organizationId,
            userId,
            purpose,
            preferredModel: resolvedModel || preferredModel
        });

        if (!routeRes.vectors) {
            skippedReason = routeRes.skippedReason;
            if (offset === 0) {
                return { vectors: null, embeddingModel: null, driverId: null, skippedReason };
            }
            break;
        }

        resolvedModel = routeRes.embeddingModel;
        resolvedDriver = routeRes.driverId;

        for (let j = 0; j < sliceTexts.length; j++) {
            const originalIndex = sliceIndices[j];
            const vec = routeRes.vectors[j];
            results[originalIndex] = vec;
            if (redis && Array.isArray(vec) && vec.length > 0) {
                const storeKey = buildEmbedCacheKey(normalizedTexts[originalIndex], resolvedModel, purpose);
                redis.set(storeKey, floatsToBase64(vec), 'EX', CACHE_TTL_SECONDS).catch(() => {});
            }
        }
    }

    // If a mid-batch slice failed onto an overflow model or had partial misses cached under probeModel,
    // clear or chunked-re-fetch mismatched indices so a batch NEVER mixes coordinate spaces.
    if (resolvedModel && resolvedModel !== probeModel) {
        const mismatched = [];
        for (let i = 0; i < results.length; i++) {
            if (!missingIndices.includes(i)) mismatched.push(i);
        }
        if (mismatched.length > 0) {
            for (let mOffset = 0; mOffset < mismatched.length; mOffset += MAX_BATCH_SIZE) {
                const chunkIndices = mismatched.slice(mOffset, mOffset + MAX_BATCH_SIZE);
                const reFetched = await routeEmbeddingBatch({
                    texts: chunkIndices.map((idx) => normalizedTexts[idx]),
                    organizationId,
                    userId,
                    purpose,
                    preferredModel: resolvedModel
                });
                chunkIndices.forEach((idx, k) => {
                    results[idx] = Array.isArray(reFetched?.vectors?.[k]) ? reFetched.vectors[k] : null;
                });
            }
        }
    }

    return {
        vectors: results,
        embeddingModel: resolvedModel || probeModel,
        driverId: resolvedDriver,
        ...(skippedReason ? { skippedReason } : {})
    };
}

export async function embedTextWithMeta(text, context = {}) {
    const res = await embedBatchWithMeta([text], context);
    if (!res.vectors || !Array.isArray(res.vectors[0])) {
        return { vector: null, embeddingModel: null, driverId: null, skippedReason: res.skippedReason };
    }
    return {
        vector: res.vectors[0],
        embeddingModel: res.embeddingModel,
        driverId: res.driverId
    };
}

/**
 * Convenience single-text wrapper returning `number[] | null`.
 */
export async function embedText(text, options = {}) {
    const context = (options && typeof options === 'object') ? options : {};
    const { vector } = await embedTextWithMeta(text, context);
    return vector;
}

/**
 * Convenience batch wrapper returning `Array<number[]|null>`.
 */
export async function embedBatch(texts, options = {}) {
    const context = (options && typeof options === 'object') ? options : {};
    const { vectors } = await embedBatchWithMeta(texts, context);
    return Array.isArray(vectors) ? vectors : texts.map(() => null);
}

/**
 * Backfills missing dense vector embeddings (or trickles legacy Gemini rows onto `bge-base-en-v1.5`)
 * inside free-only quota (`purpose: 'backfill_free_only'`) so migrations cost $0.
 */
export async function backfillMissingChunkVectors({
    analysisId = null,
    limit = 25,
    includeLegacyModels = true
} = {}) {
    if (process.env.MOCK_AI === 'true' || process.env.EMBEDDINGS_DISABLED === 'true') {
        return { scanned: 0, updated: 0 };
    }

    const [{ default: prisma }, { Prisma }] = await Promise.all([
        import('../../config/prisma.js'),
        import('../../generated/prisma/index.js')
    ]);

    if (typeof prisma?.$queryRaw !== 'function' || typeof prisma?.$executeRaw !== 'function') {
        return { scanned: 0, updated: 0 };
    }

    const parsedLimit = Number(limit);
    const safeLimit = Number.isFinite(parsedLimit)
        ? Math.min(MAX_BATCH_SIZE, Math.max(1, Math.floor(parsedLimit)))
        : 25;

    const analysisFilter = analysisId
        ? Prisma.sql`AND kc."sourceAnalysisId" = ${analysisId}`
        : Prisma.sql``;

    const targetModel = process.env.TEI_CANONICAL_MODEL_ID || BGE_CANONICAL_MODEL;
    const eligibilityFilter = includeLegacyModels
        ? Prisma.sql`(kc.embedding IS NULL OR kc."embeddingModel" IS NULL OR kc."embeddingModel" LIKE 'gemini-%' OR kc."embeddingModel" LIKE 'text-embedding-0%')`
        : Prisma.sql`kc.embedding IS NULL`;

    // Outside an organization, a person who chose to index with their own key owns where their text
    // goes. The owner is the author of the first version in the chain; edits and regenerations are
    // new versions owned by whoever made them. The background job never touches those rows: it runs unattended on the shared free
    // quota, and spending someone's paid key while they are away is not what they agreed to. A
    // chunk that failed to index with their key stays keyword-searchable until they re-finalize.
    // Because these rows are left out here, one person with a dead key cannot fill the batch and
    // starve everyone else's backfill either.
    const rows = await prisma.$queryRaw`
        SELECT
            kc.id,
            COALESCE(r."userId", a."userId") AS "ownerId",
            COALESCE(p."organizationId", t."organizationId") AS "organizationId",
            COALESCE(NULLIF(BTRIM(kc."chunkText"), ''), kc.content::text) AS "textToEmbed"
        FROM "KnowledgeChunk" kc
        JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
        LEFT JOIN "Analysis" r ON r.id = a."rootId"
        LEFT JOIN "Project" p ON a."projectId" = p.id
        LEFT JOIN "teams" t ON p."teamId" = t.id
        WHERE ${eligibilityFilter}
          AND kc."isActive" = true
          AND a."isFinalized" = true
          AND (
            COALESCE(p."organizationId", t."organizationId") IS NOT NULL
            OR COALESCE(r."userId", a."userId") IS NULL
            OR NOT EXISTS (
              SELECT 1 FROM "User" u WHERE u.id = COALESCE(r."userId", a."userId") AND u."indexingProvider" IS NOT NULL
            )
          )
          ${analysisFilter}
        ORDER BY (kc.embedding IS NULL) DESC, kc."createdAt" ASC
        LIMIT ${safeLimit};
    `;

    if (!Array.isArray(rows) || rows.length === 0) {
        return { scanned: 0, updated: 0 };
    }

    // Group rows by organizationId so Zero-3rd-Party enterprise orgs are never routed through shared
    // Cloudflare. Outside an organization, rows are grouped per owner and the owner id is always
    // passed, so the router checks their choice again at embed time. If they chose a key after the
    // read above, the model no longer matches and the router fails closed instead of using the platform.
    const groups = new Map();
    for (const row of rows) {
        let key = '__platform__';
        if (row.organizationId) key = `org:${row.organizationId}`;
        else if (row.ownerId) key = `user:${row.ownerId}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }

    const payload = [];
    for (const [groupKey, groupRows] of groups.entries()) {
        const orgId = groupKey.startsWith('org:') ? groupKey.slice(4) : null;
        const ownerId = groupKey.startsWith('user:') ? groupKey.slice(5) : null;
        const { vectors, embeddingModel } = await embedBatchWithMeta(
            groupRows.map((r) => r.textToEmbed || ''),
            {
                organizationId: orgId,
                ...(ownerId ? { userId: ownerId } : {}),
                purpose: 'backfill_free_only',
                preferredModel: orgId ? null : targetModel
            }
        );
        if (!Array.isArray(vectors)) continue;

        for (let i = 0; i < groupRows.length; i++) {
            const vec = vectors[i];
            if (Array.isArray(vec) && vec.length > 0 && embeddingModel) {
                payload.push({ id: groupRows[i].id, em: `[${vec.join(',')}]`, model: embeddingModel });
            }
        }
    }

    if (payload.length === 0) {
        return { scanned: rows.length, updated: 0 };
    }

    await prisma.$executeRaw`
        UPDATE "KnowledgeChunk" AS k
        SET embedding = v.new_embedding::vector,
            "embeddingModel" = v.new_model
        FROM (
            SELECT
                (val->>'id') AS v_id,
                (val->>'em') AS new_embedding,
                (val->>'model') AS new_model
            FROM jsonb_array_elements(${JSON.stringify(payload)}::jsonb) AS val
        ) AS v
        WHERE k.id = v.v_id;
    `;

    logger.info({ msg: '[Embedding Backfill] Backfilled chunks on free-first hybrid drivers', scanned: rows.length, updated: payload.length });
    return { scanned: rows.length, updated: payload.length };
}
