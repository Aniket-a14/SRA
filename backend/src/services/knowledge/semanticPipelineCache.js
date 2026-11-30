import prisma from '../../config/prisma.js';
import { embedText } from './embeddingService.js';
import { createHash } from 'crypto';
import logger from '../../config/logger.js';

/**
 * Caches DeveloperAgent.refineSRS's surgical section refinements across analyses. A hit
 * means the reflection loop can skip an LLM call outright and replay the earlier output —
 * unlike RAG retrieval, a false hit here doesn't just add irrelevant context, it silently
 * substitutes a different refinement, so lookups are scoped by user, section, draft hash,
 * modelProvider, modelName, and promptVersion alongside near-duplicate vector similarity.
 */
const SIMILARITY_THRESHOLD = 0.97;

const computeDraftHash = (targetDraft) =>
    createHash('sha256').update(JSON.stringify(targetDraft ?? null)).digest('hex');

const cacheKeyText = (sectionName, targetDraft, feedback) =>
    JSON.stringify({ sectionName, targetDraft, feedback });

/**
 * Looks up a prior refinement whose (section, draft, feedback) is a near-duplicate of the
 * one about to be requested, scoped to the calling user and generation parameters.
 */
export async function lookupRefinement({
    userId,
    sectionName,
    targetDraft,
    feedback,
    modelProvider = null,
    modelName = null,
    promptVersion = null
}) {
    if (!userId) {
        throw new Error('lookupRefinement requires a userId — the cache is scoped to the requesting user');
    }
    if (process.env.MOCK_AI === 'true') return null;

    try {
        const draftHash = computeDraftHash(targetDraft);
        const embedding = await embedText(cacheKeyText(sectionName, targetDraft, feedback));
        const vectorStr = `[${embedding.join(',')}]`;

        const [match] = await prisma.$queryRaw`
            SELECT id, output, 1 - (embedding <=> ${vectorStr}::vector) as similarity
            FROM "SemanticPipelineCache"
            WHERE "userId" = ${userId}
              AND "sectionName" = ${sectionName}
              AND ("draftHash" IS NULL OR "draftHash" = ${draftHash})
              AND (${modelProvider}::text IS NULL OR "modelProvider" IS NULL OR "modelProvider" = ${modelProvider})
              AND (${modelName}::text IS NULL OR "modelName" IS NULL OR "modelName" = ${modelName})
              AND (${promptVersion}::text IS NULL OR "promptVersion" IS NULL OR "promptVersion" = ${promptVersion})
              AND embedding IS NOT NULL
            ORDER BY embedding <=> ${vectorStr}::vector ASC
            LIMIT 1;
        `;

        if (!match || match.similarity < SIMILARITY_THRESHOLD) return null;

        // Bookkeeping only — a failure here must not turn a cache hit into a wasted LLM call.
        prisma.semanticPipelineCache.update({
            where: { id: match.id },
            data: { hitCount: { increment: 1 }, lastHitAt: new Date() }
        }).catch(err => logger.warn({ msg: '[SemanticPipelineCache] Hit bookkeeping failed', error: err.message }));

        logger.info({ msg: '[SemanticPipelineCache] Reusing prior refinement', sectionName, similarity: match.similarity });
        return match.output;
    } catch (err) {
        logger.warn({ msg: '[SemanticPipelineCache] Lookup failed, refining normally', error: err.message });
        return null;
    }
}

/**
 * Stores a freshly generated refinement for future reuse. Best-effort and non-throwing.
 */
export async function storeRefinement({
    userId,
    sectionName,
    targetDraft,
    feedback,
    output,
    modelProvider = null,
    modelName = null,
    promptVersion = null
}) {
    if (!userId) {
        throw new Error('storeRefinement requires a userId — the cache is scoped to the requesting user');
    }
    if (process.env.MOCK_AI === 'true') return;

    try {
        const draftHash = computeDraftHash(targetDraft);
        const embedding = await embedText(cacheKeyText(sectionName, targetDraft, feedback));
        const vectorStr = `[${embedding.join(',')}]`;

        const runWrite = async (db) => {
            const created = await db.semanticPipelineCache.create({
                data: {
                    userId,
                    sectionName,
                    output,
                    ...(modelProvider ? { modelProvider } : {}),
                    ...(modelName ? { modelName } : {}),
                    ...(promptVersion ? { promptVersion } : {}),
                    draftHash
                }
            });
            await db.$executeRaw`
                UPDATE "SemanticPipelineCache" SET embedding = ${vectorStr}::vector WHERE id = ${created.id};
            `;
        };

        if (typeof prisma.$transaction === 'function') {
            await prisma.$transaction((tx) => runWrite(tx));
        } else {
            await runWrite(prisma);
        }
    } catch (err) {
        logger.warn({ msg: '[SemanticPipelineCache] Store failed — refinement still applied, just not cached', error: err.message });
    }
}
