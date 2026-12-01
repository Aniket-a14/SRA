import { withProviderDeadline, waitForProviderRetry, PROVIDER_TIMEOUT } from '../../utils/providerDeadline.js';
import { genAI } from "../../config/gemini.js";
import { getEmbeddingModel, getEmbeddingDimensions } from "../../config/models.js";
import { getRedisClient } from "../../config/redis.js";
import { createHash } from "crypto";
import logger from "../../config/logger.js";

/**
 * Serializes float array to compact binary base64 string
 */
function floatsToBase64(floats) {
    const buffer = Buffer.from(new Float32Array(floats).buffer);
    return buffer.toString('base64');
}

/**
 * Deserializes compact binary base64 string back to array of numbers
 */
function base64ToFloats(base64Str) {
    const buffer = Buffer.from(base64Str, 'base64');
    const floatArray = new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / Float32Array.BYTES_PER_ELEMENT);
    return Array.from(floatArray);
}

const MAX_EMBED_CHARS = 24000;
const MAX_GEMINI_BATCH_SIZE = 100;

function normalizeEmbeddingInput(text) {
    const raw = typeof text === 'string' ? text : String(text ?? '');
    return raw.length > MAX_EMBED_CHARS ? raw.slice(0, MAX_EMBED_CHARS) : raw;
}

function buildEmbedCacheKey(text) {
    const hash = createHash("sha256").update(text).digest("hex");
    return `cache:embed:bin:${getEmbeddingModel()}:${getEmbeddingDimensions()}:${hash}`;
}

export async function embedText(text, retries = 3, initialDelay = 2000) {
    const normalizedText = normalizeEmbeddingInput(text);
    const redis = getRedisClient();
    let cacheKey = null;

    // 1. Try to fetch from Semantic Cache (namespaced by embedding model & dimensionality)
    if (redis) {
        try {
            cacheKey = buildEmbedCacheKey(normalizedText);
            const cachedValue = await redis.get(cacheKey);
            if (cachedValue) {
                return base64ToFloats(cachedValue);
            }
        } catch (cacheError) {
            logger.warn({ msg: "[Embedding Service] Cache read error", error: cacheError.message });
        }
    }

    let attempt = 0;
    let delay = initialDelay;

    while (attempt < retries) {
        try {
            const model = genAI.getGenerativeModel({ model: getEmbeddingModel() });
            const result = await withProviderDeadline(signal => model.embedContent({
                content: { parts: [{ text: normalizedText }] },
                outputDimensionality: getEmbeddingDimensions()
            }, { signal }), 15000);

            const embedding = result.embedding.values;

            // 2. Store compact binary representation in Cache (7 Day TTL)
            if (redis && cacheKey) {
                try {
                    await redis.set(cacheKey, floatsToBase64(embedding), "EX", 604800);
                } catch (cacheSetError) {
                    logger.warn({ msg: "[Embedding Service] Cache write error", error: cacheSetError.message });
                }
            }

            return embedding;
        } catch (error) {
            if (error.invocationDeadline) throw error;
            attempt++;
            const isRetryable = error.code === PROVIDER_TIMEOUT || error.message?.includes("fetch failed") || error.message?.includes("ECONNREFUSED") || error.message?.includes("ETIMEDOUT") || error.message?.includes("UND_ERR_CONNECT_TIMEOUT") || error.message?.includes("429") || error.message?.includes("503");

            if (isRetryable && attempt < retries) {
                logger.warn({ msg: `[Embedding Service] Retryable error. Retrying in ${delay}ms...`, error: error.message, attempt, retries });
                await waitForProviderRetry(delay);
                delay *= 2;
                continue;
            }

            logger.error({ msg: "[Embedding Service] FATAL: All retries exhausted for Gemini Embedding endpoint.", error: error.message });
            throw error;
        }
    }

    throw new Error("[Embedding Service] All retry attempts exhausted without a successful response.");
}

/**
 * Batch embed multiple texts cleanly using bounded `batchEmbedContents` slices (<= 100 per call).
 */
export async function embedBatch(texts, retries = 3) {
    if (!Array.isArray(texts) || texts.length === 0) return [];
    const normalizedTexts = texts.map(normalizeEmbeddingInput);
    if (normalizedTexts.length === 1) return [await embedText(normalizedTexts[0], retries)];

    const results = new Array(normalizedTexts.length);
    const missingIndices = [];
    const missingTexts = [];
    const redis = getRedisClient();
    const keys = normalizedTexts.map(buildEmbedCacheKey);

    // Check cache cleanly using MGET when supported, falling back to sequential get
    if (redis) {
        try {
            const cachedValues = typeof redis.mget === 'function'
                ? await redis.mget(...keys)
                : await Promise.all(keys.map(k => redis.get(k).catch(() => null)));

            for (let i = 0; i < normalizedTexts.length; i++) {
                const cached = Array.isArray(cachedValues) ? cachedValues[i] : null;
                if (cached) {
                    results[i] = base64ToFloats(cached);
                } else {
                    missingIndices.push(i);
                    missingTexts.push(normalizedTexts[i]);
                }
            }
        } catch {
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
        return results;
    }

    const model = genAI.getGenerativeModel({ model: getEmbeddingModel() });
    const dims = getEmbeddingDimensions();

    for (let offset = 0; offset < missingTexts.length; offset += MAX_GEMINI_BATCH_SIZE) {
        const sliceTexts = missingTexts.slice(offset, offset + MAX_GEMINI_BATCH_SIZE);
        const sliceIndices = missingIndices.slice(offset, offset + MAX_GEMINI_BATCH_SIZE);
        try {
            const batchResponse = await withProviderDeadline(signal => model.batchEmbedContents({
                requests: sliceTexts.map(text => ({
                    content: { parts: [{ text }] },
                    outputDimensionality: dims
                }))
            }, { signal }), 30000);

            const embeddings = batchResponse.embeddings || [];
            for (let j = 0; j < sliceTexts.length; j++) {
                const originalIndex = sliceIndices[j];
                const emb = embeddings[j]?.values || [];
                results[originalIndex] = emb;

                if (redis && emb.length > 0) {
                    redis.set(keys[originalIndex], floatsToBase64(emb), "EX", 604800).catch(() => {});
                }
            }
        } catch (batchErr) {
            logger.warn({ msg: "[Embedding Service] Batch embed slice failed, falling back to embedText", offset, count: sliceTexts.length, error: batchErr.message });
            for (let k = 0; k < sliceTexts.length; k++) {
                const originalIndex = sliceIndices[k];
                results[originalIndex] = await embedText(sliceTexts[k], retries);
            }
        }
    }

    return results;
}

/**
 * Backfills missing dense vector embeddings on active, finalized KnowledgeChunk rows
 * so chunks persisted during transient provider outages are automatically promoted into
 * hybrid dense+sparse retrieval.
 */
export async function backfillMissingChunkVectors({ analysisId = null, limit = 25 } = {}) {
    if (process.env.MOCK_AI === 'true') {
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
        ? Math.min(MAX_GEMINI_BATCH_SIZE, Math.max(1, Math.floor(parsedLimit)))
        : 25;

    const analysisFilter = analysisId
        ? Prisma.sql`AND kc."sourceAnalysisId" = ${analysisId}`
        : Prisma.sql``;

    const rows = await prisma.$queryRaw`
        SELECT
            kc.id,
            COALESCE(NULLIF(BTRIM(kc."chunkText"), ''), kc.content::text) AS "textToEmbed"
        FROM "KnowledgeChunk" kc
        JOIN "Analysis" a ON kc."sourceAnalysisId" = a.id
        WHERE kc.embedding IS NULL
          AND kc."isActive" = true
          AND a."isFinalized" = true
          ${analysisFilter}
        ORDER BY kc."createdAt" ASC
        LIMIT ${safeLimit};
    `;

    if (!Array.isArray(rows) || rows.length === 0) {
        return { scanned: 0, updated: 0 };
    }

    const vectors = await embedBatch(rows.map((r) => r.textToEmbed || ''));
    const payload = [];
    for (let i = 0; i < rows.length; i++) {
        const vec = vectors[i];
        if (Array.isArray(vec) && vec.length > 0) {
            payload.push({ id: rows[i].id, em: `[${vec.join(',')}]` });
        }
    }

    if (payload.length === 0) {
        return { scanned: rows.length, updated: 0 };
    }

    let modelId;
    try {
        modelId = getEmbeddingModel();
    } catch {
        modelId = null;
    }

    await prisma.$executeRaw`
        UPDATE "KnowledgeChunk" AS k
        SET embedding = v.new_embedding::vector,
            "embeddingModel" = COALESCE(${modelId}::text, k."embeddingModel")
        FROM (
            SELECT (val->>'id') AS v_id, (val->>'em') AS new_embedding
            FROM jsonb_array_elements(${JSON.stringify(payload)}::jsonb) AS val
        ) AS v
        WHERE k.id::text = v.v_id::text
          AND k."isActive" = true;
    `;

    logger.info({
        msg: '[Embedding Service] Backfilled missing KnowledgeChunk vectors',
        analysisId,
        scanned: rows.length,
        updated: payload.length
    });

    return { scanned: rows.length, updated: payload.length };
}
