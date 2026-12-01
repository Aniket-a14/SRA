import prisma from '../../config/prisma.js';
import { embedText } from './embeddingService.js';
import { createHash } from 'crypto';
import logger from '../../config/logger.js';
import { recordTokenUsage } from '../tokenUsageService.js';

/**
 * Caches DeveloperAgent.refineSRS's surgical section refinements across analyses. A hit
 * means the reflection loop can skip an LLM call outright and replay the earlier output —
 * unlike RAG retrieval, a false hit here doesn't just add irrelevant context, it silently
 * substitutes a different refinement, so lookups are scoped by user, section, draft hash,
 * modelProvider, modelName, and promptVersion alongside near-duplicate vector similarity.
 */
const SIMILARITY_THRESHOLD = 0.97;

const computeDraftHash = ({
    targetDraft,
    projectId = null,
    sectionName = null,
    feedback = null,
    rawInput = null,
    requirements = null,
    architecture = null
}) =>
    createHash('sha256')
        .update(JSON.stringify({
            projectId: projectId ?? null,
            sectionName: sectionName ?? null,
            targetDraft: targetDraft ?? null,
            feedback: feedback ?? null,
            rawInput: rawInput ?? null,
            requirements: requirements ?? null,
            architecture: architecture ?? null
        }))
        .digest('hex');

const cacheKeyText = (sectionName, targetDraft, feedback) =>
    JSON.stringify({ sectionName, targetDraft, feedback });

/**
 * Looks up a prior refinement whose full generation context matches cleanly, scoped
 * strictly to caller + section + exact context hash + generation parameters (no wildcards).
 */
export async function lookupRefinement({
    userId,
    sectionName,
    targetDraft,
    feedback,
    projectId = null,
    rawInput = null,
    requirements = null,
    architecture = null,
    modelProvider = null,
    modelName = null,
    promptVersion = null
}) {
    if (!userId) {
        throw new Error('lookupRefinement requires a userId — the cache is scoped to the requesting user');
    }
    if (process.env.MOCK_AI === 'true') return null;

    try {
        const draftHash = computeDraftHash({
            targetDraft, projectId, sectionName, feedback, rawInput, requirements, architecture
        });
        const embedding = await embedText(cacheKeyText(sectionName, targetDraft, feedback));
        const vectorStr = `[${embedding.join(',')}]`;

        const runLookup = async (db) => {
            if (typeof db.$executeRawUnsafe === 'function') {
                await db.$executeRawUnsafe('SAVEPOINT hnsw_iter_scan').catch(() => {});
                await db.$executeRawUnsafe("SET LOCAL hnsw.iterative_scan = 'relaxed_order'")
                    .then(() => db.$executeRawUnsafe('RELEASE SAVEPOINT hnsw_iter_scan').catch(() => {}))
                    .catch(() => db.$executeRawUnsafe('ROLLBACK TO SAVEPOINT hnsw_iter_scan').catch(() => {}));
            }
            return db.$queryRaw`
                SELECT id, output, 1 - (embedding <=> ${vectorStr}::vector) as similarity
                FROM "SemanticPipelineCache"
                WHERE "userId" = ${userId}
                  AND ((${projectId}::text IS NULL AND "projectId" IS NULL) OR "projectId" = ${projectId}::text)
                  AND "sectionName" = ${sectionName}
                  AND "draftHash" = ${draftHash}
                  AND ((${modelProvider}::text IS NULL AND "modelProvider" IS NULL) OR "modelProvider" = ${modelProvider}::text)
                  AND ((${modelName}::text IS NULL AND "modelName" IS NULL) OR "modelName" = ${modelName}::text)
                  AND ((${promptVersion}::text IS NULL AND "promptVersion" IS NULL) OR "promptVersion" = ${promptVersion}::text)
                  AND embedding IS NOT NULL
                ORDER BY embedding <=> ${vectorStr}::vector ASC
                LIMIT 1;
            `;
        };

        const rows = typeof prisma.$transaction === 'function'
            ? await prisma.$transaction((tx) => runLookup(tx))
            : await runLookup(prisma);
        const match = rows?.[0];

        if (!match || match.similarity < SIMILARITY_THRESHOLD) return null;

        // Bookkeeping only — a failure here must not turn a cache hit into a wasted LLM call.
        prisma.semanticPipelineCache.update({
            where: { id: match.id },
            data: { hitCount: { increment: 1 }, lastHitAt: new Date() }
        }).catch(err => logger.warn({ msg: '[SemanticPipelineCache] Hit bookkeeping failed', error: err.message }));
        recordTokenUsage({
            userId,
            projectId,
            stage: `cache:${sectionName}`,
            provider: modelProvider || 'CACHE',
            modelName: modelName || 'semantic-cache',
            status: 'CACHE_HIT',
            usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, usageSource: 'UNAVAILABLE' }
        }).catch(() => {});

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
    projectId = null,
    rawInput = null,
    requirements = null,
    architecture = null,
    modelProvider = null,
    modelName = null,
    promptVersion = null
}) {
    if (!userId) {
        throw new Error('storeRefinement requires a userId — the cache is scoped to the requesting user');
    }
    if (process.env.MOCK_AI === 'true') return;

    try {
        const draftHash = computeDraftHash({
            targetDraft, projectId, sectionName, feedback, rawInput, requirements, architecture
        });
        const embedding = await embedText(cacheKeyText(sectionName, targetDraft, feedback));
        const vectorStr = `[${embedding.join(',')}]`;

        const runWrite = async (db) => {
            const created = await db.semanticPipelineCache.create({
                data: {
                    userId,
                    ...(projectId ? { projectId } : {}),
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
