import prisma from '../config/prisma.js';
import logger from '../config/logger.js';
import {
    DASHBOARD_CACHE_TTL_S,
    invalidateVersionedUserCache,
    readVersionedUserCache,
    userAnalysesCacheKeys,
    writeVersionedUserCache
} from '../utils/userCache.js';
import { lintRequirements, checkAlignment, recordQualityMetric } from './qualityService.js';
import { buildQualityOutcome, stripInternalAnalysisMetadata } from './qualityOutcome.js';
import { toLayer3Status } from '../utils/layer3Status.js';
import { getLatestVersion } from '../utils/promptRegistry.js';
import { extractGraph, traverseGraph } from './knowledge/graphService.js';
import { validateAndAutoRepairDiagrams } from './pipeline/diagramRepair.js';
import { normalizeDfdLevels } from '../utils/dfdMermaid.js';
import { extractAnalysisModels } from '../utils/mermaidUtils.js';
import { runReflectionLoop } from './pipeline/reflectionStage.js';
import { generateSrsSections } from './pipeline/developerStage.js';
import { generateFormatDoc } from './pipeline/formatGenerator.js';
import { getFormat, isValidFormatId, DEFAULT_FORMAT_ID, resolveFormatSpec } from '../formats/index.js';
import { ProductOwnerAgent } from '../agents/ProductOwnerAgent.js';
import { ArchitectAgent } from '../agents/ArchitectAgent.js';
import { DeveloperAgent } from '../agents/DeveloperAgent.js';
import { ReviewerAgent } from '../agents/ReviewerAgent.js';
import { CriticAgent } from '../agents/CriticAgent.js';
import { resolveProviderKey, asAiSettings } from './providers/providerKeyService.js';
import { selectNextFallbackModel } from './providers/modelFallbackService.js';
import { DEFAULT_MODELS } from './providers/index.js';
import { publishProgress } from './progressService.js';
import { leaseAborted } from './analysisJobState.js';
import { STAGE_COST_MS, PipelinePausedError } from './pipelineBudget.js';
import { triggerReconcileInBackground } from './opportunisticReconcile.js';
import { EvalService } from './knowledge/evalService.js';
import { retrieveContext, prepareBatchRetrieval, retrieveDirectAnalysisChunks, retrieveNamedRequirements, formatRagContext } from './knowledge/ragService.js';
import { MAX_RETRIEVAL_FEATURES, RETRIEVAL_RESULTS_PER_QUERY, buildBriefRetrievalQueries, buildFeatureRetrievalQueries, searchInGroups } from './knowledge/retrievalQueryBuilder.js';
import { deduplicateRetrievalChunks } from './knowledge/retrievalContext.js';
import { canReadSharedPool, countStillPooled } from './sharedKnowledgeService.js';
import {
    loadUpstreamSuiteContext,
    syncCompletedAnalysisWithSuite,
    syncFailedAnalysisWithSuite
} from './suiteChainService.js';
import { createReviewSnapshot } from '../utils/promptCompaction.js';
import { createCooldown } from '../utils/throttle.js';
import { withWorkerBudget } from '../utils/providerDeadline.js';
import { sanitizeError } from '../utils/errorSanitizer.js';
import {
    analysisAccessWhere,
    assertAnalysisAccess,
    assertAnalysisCapability,
    invalidateProjectMembersCaches,
    resolveAnalysisAccess,
    resolveOrgAccess
} from '../utils/ownership.js';

// Gemini free-tier rate limits (requests/minute) are the reason for these — not
// arbitrary padding. See the sectional Developer generation and reflection loop below.
const AGENT_COOLDOWN_MS = 3000; // between sectional Developer generation calls
const REFLECTION_LOOP_COOLDOWN_MS = 5000; // before the heavier Reviewer/Critic reflection pass

const summarizeGeneratedDiagrams = (draft) => {
    const models = extractAnalysisModels(draft) || {};
    const fixed = ['flowchartDiagram', 'sequenceDiagram', 'entityRelationshipDiagram'];
    const fixedPresent = fixed.filter((key) => {
        const value = models[key];
        return typeof value === 'string' ? value.trim().length > 0 : Boolean(value?.code?.trim());
    });
    const dfdLevels = models.dataFlowDiagram ? normalizeDfdLevels(models.dataFlowDiagram).length : 0;
    const additionalEntries = Array.isArray(models.additionalDiagrams)
        ? models.additionalDiagrams.filter((diagram) => typeof diagram?.code === 'string' && diagram.code.trim())
        : [];
    const additional = additionalEntries.length;

    return {
        fixed: dfdLevels > 0 ? [...fixedPresent, 'dataFlowDiagram'] : fixedPresent,
        dfdLevels,
        additional,
        additionalTypes: additionalEntries.map((d) => d.type || 'flowchart'),
        total: fixedPresent.length + (dfdLevels > 0 ? 1 : 0) + additional
    };
};

/** The concrete prompt version a run used: "latest" (the default) resolves to the registry head. */
const resolvePromptVersion = (requested) => {
    if (requested && requested !== 'latest') return requested;
    try {
        return getLatestVersion();
    } catch {
        return 'latest';
    }
};

/** Provider default model id, or null when the env does not configure one (e.g. MOCK_AI). */
const safeDefaultModel = (provider) => {
    try {
        return DEFAULT_MODELS[provider] || null;
    } catch {
        return null;
    }
};

/** Invalidate the cached dashboard list so the UI reflects mutations immediately. */
const invalidateUserAnalysesCache = async (userId) => {
    if (!userId) return;
    await invalidateVersionedUserCache(userAnalysesCacheKeys(userId));
};

/**
 * @param {object} [options]
 * @param {ReturnType<import('./pipelineBudget.js').createStageBudget>} [options.budget] -
 *   when supplied, the run yields (PipelinePausedError) at the first stage boundary past
 *   its deadline so the worker can continue it in a fresh invocation. Omitted for
 *   in-process runs (MOCK_QSTASH, tests), which have no platform time limit.
 */
export const performAnalysis = (userId, text, projectId = null, parentId = null, rootId = null, settings = {}, analysisId = null, options = {}) =>
    withWorkerBudget(options.budget, () => runAnalysis(userId, text, projectId, parentId, rootId, settings, analysisId, options.budget, options));

async function runAnalysis(userId, text, projectId, parentId, rootId, settings, analysisId, budget, runOptions = {}) {
    const executionToken = runOptions?.executionToken || null;
    const executionSignal = runOptions?.signal || null;
    let resultJson;
    let analysisMeta = {};
    let finalIndustryAudit;
    let srsDraft; // Declared before the try so the catch block can read it
    // The run's resolved BYOK provider/model/key. Function-scoped because the post-pipeline
    // steps below (Layer-3 alignment, async graph extraction) run outside the try that
    // resolves it, and they are user-funded AI calls too.
    let providerConfig = null;

    // Resolve the target SRS format / FormatSpecV2 snapshot up front (outside the try) so it's
    // available for the final lint/persist step too. Defaults to IEEE-830 (the legacy pipeline).
    const spec = settings?.formatSpecSnapshot
        ? resolveFormatSpec({ formatId: settings.format, formatSpecSnapshot: settings.formatSpecSnapshot })
        : getFormat(settings.format && isValidFormatId(settings.format) ? settings.format : DEFAULT_FORMAT_ID);

    // Section-level progress for the SSE stream endpoint (GET /api/analysis/:id/stream) —
    // best-effort only, never lets a broadcast failure affect the actual pipeline run.
    let runDispatchId;
    const emitProgress = (stage, message, extra = {}) => {
        publishProgress(analysisId, { stage, message, ...extra, ...(extra.terminal && { dispatchId: runDispatchId ?? null }) }).catch(() => {});
    };

    // RESUME SUPPORT — load any checkpoint a prior failed run left behind so the expensive
    // completed stages (Product Owner, RAG context, Architect, Developer draft) are reused
    // instead of re-run from scratch. `persistedMeta` is the row's existing metadata bag,
    // preserved across checkpoint writes so we never clobber promptSettings/draftData/etc.
    let persistedMeta = {};
    let checkpoint = {};
    let lastSavedStage;
    let madeProgress = false;
    let resolvedSuiteId = settings?.suiteId || null;
    let resolvedSuiteSlotKey = settings?.suiteSlotKey || null;
    const hasCheckpointTable = Boolean(
        prisma.analysisCheckpoint
        && typeof prisma.analysisCheckpoint.findUnique === 'function'
        && typeof prisma.analysisCheckpoint.upsert === 'function'
    );
    if (analysisId) {
        try {
            const [existingRow, checkpointRow] = await Promise.all([
                prisma.analysis.findUnique({ where: { id: analysisId }, select: { metadata: true, stateVersion: true, suiteId: true, suiteSlotKey: true } }),
                hasCheckpointTable
                    ? prisma.analysisCheckpoint.findUnique({ where: { analysisId }, select: { payload: true, stage: true } })
                    : Promise.resolve(null)
            ]);
            persistedMeta = existingRow?.metadata || {};
            checkpoint = checkpointRow?.payload || persistedMeta.checkpoint || {};
            runDispatchId = persistedMeta.workerDispatchId;
            resolvedSuiteId = existingRow?.suiteId || resolvedSuiteId || persistedMeta?.promptSettings?.suiteId || null;
            resolvedSuiteSlotKey = existingRow?.suiteSlotKey || resolvedSuiteSlotKey || persistedMeta?.promptSettings?.suiteSlotKey || null;
            if (checkpointRow?.stage && !persistedMeta.checkpointStage) {
                persistedMeta = { ...persistedMeta, checkpointStage: checkpointRow.stage };
            }
        } catch (e) {
            if (budget) throw e;
            logger.warn({ msg: 'Could not load checkpoint (starting fresh)', error: e.message, analysisId });
        }
    }
    const executionFence = [
        ...(runDispatchId ? [{ metadata: { path: ['workerDispatchId'], equals: runDispatchId } }] : []),
        ...(executionToken ? [{ metadata: { path: ['workerExecutionToken'], equals: executionToken } }] : [])
    ];
    const ownedAnalysisWhere = {
        id: analysisId,
        // A terminal failure can retain the dispatch and token for its progress event.
        status: 'IN_PROGRESS',
        ...(executionFence.length > 1 ? { AND: executionFence } : executionFence[0])
    };
    const updateOwnedAnalysis = async (data, leaseError) => {
        if (executionSignal?.aborted) throw leaseAborted(leaseError);
        if (executionFence.length > 0 && typeof prisma.analysis.updateMany === 'function') {
            const { count } = await prisma.analysis.updateMany({ where: ownedAnalysisWhere, data });
            if (!count) throw leaseAborted(leaseError);
        } else {
            await prisma.analysis.update({ where: { id: analysisId }, data });
        }
    };
    const upsertCheckpoint = (client, payload, stage) => {
        const data = { stage: stage ?? null, dispatchId: runDispatchId ?? null, payload };
        return client.analysisCheckpoint.upsert({ where: { analysisId }, create: { analysisId, ...data }, update: data });
    };
    const isResume = Object.keys(checkpoint).length > 0;
    lastSavedStage = persistedMeta.checkpointStage ?? (isResume ? 'checkpoint_resume' : undefined);
    const canRetryWithoutProgress = !persistedMeta.checkpointRetryUsed;
    if (isResume) logger.info({ msg: '[Resume] Continuing analysis from checkpoint', analysisId, stages: Object.keys(checkpoint) });
    srsDraft = structuredClone(checkpoint.srsDraft ?? null);

    let checkpointWriteQueue = Promise.resolve();
    const enqueueCheckpointWrite = (op) => {
        const queued = checkpointWriteQueue.then(op, op);
        checkpointWriteQueue = queued.catch(() => {});
        return queued;
    };

    const persistCheckpointState = (durable, savedStage, nextMeta) => enqueueCheckpointWrite(async () => {
        if (executionSignal?.aborted) {
            throw leaseAborted('Worker lease ownership lost before checkpoint write');
        }
        if (hasCheckpointTable) {
            const writeCheckpointed = async (tx) => {
                // Fence against stale workers inside one transaction so a stalled worker cannot
                // pass the lease check and then overwrite a replacement worker's checkpoint.
                if (executionFence.length > 0 && typeof tx.analysis?.updateMany === 'function') {
                    const { count } = await tx.analysis.updateMany({
                        where: { ...ownedAnalysisWhere, userId },
                        data: { stateVersion: { increment: 1 }, metadata: nextMeta }
                    });
                    if (!count) {
                        throw leaseAborted('Analysis dispatch was superseded before checkpoint write');
                    }
                } else {
                    await tx.analysis.update({
                        where: { id: analysisId },
                        data: { stateVersion: { increment: 1 }, metadata: nextMeta }
                    });
                }
                await upsertCheckpoint(tx, durable, savedStage);
            };
            if (typeof prisma.$transaction === 'function') {
                await prisma.$transaction(writeCheckpointed);
            } else {
                await writeCheckpointed(prisma);
            }
            return;
        }
        await prisma.analysis.update({
            where: { id: analysisId },
            data: { metadata: { ...nextMeta, checkpoint: durable } }
        });
    });

    const saveCheckpoint = async (patch, stage) => {
        if (!analysisId) return;
        const next = { ...checkpoint, ...patch };
        const durable = Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined));
        const savedStage = stage || lastSavedStage;
        const { checkpoint: _dropLegacy, ...cleanMeta } = persistedMeta;
        const nextMeta = { ...cleanMeta, checkpointStage: savedStage, checkpointRetryUsed: false };
        await persistCheckpointState(durable, savedStage, nextMeta);
        persistedMeta = nextMeta;
        checkpoint = structuredClone(durable);
        lastSavedStage = savedStage;
        madeProgress = true;
        logger.debug({ msg: 'Analysis checkpoint saved', analysisId, stage });
    };

    /**
     * Save a checkpoint, then yield if this invocation is out of time. The pipeline runs
     * ~360s against a 300s function ceiling, so it is split across invocations at stage
     * boundaries rather than as one long call. Yielding is only safe directly after a
     * checkpoint write — hence the pairing in a single helper, so the two can't drift apart.
     */
    const checkpointAndYield = async (patch, stage) => {
        await saveCheckpoint(patch, stage);
        if (budget && analysisId) budget.assertBudget(stage);
    };

    /**
     * As checkpointAndYield, but yields when the *next* stage will not fit in the time left.
     *
     * The stages after the draft — diagram repair, the reflection passes, the final
     * evaluation — used to run with no yield point between them at all. A checkpoint landing
     * just inside the deadline was therefore followed by two minutes of unguarded work, and
     * the invocation was killed mid-audit: the run stayed IN_PROGRESS with a stale checkpoint,
     * the stream went silent, and the page sat on the last stage it had been told about until
     * the reconciliation sweep eventually failed it. That is the dead state.
     */
    const checkpointAndYieldBefore = async (patch, stage, nextStageMs) => {
        await saveCheckpoint(patch, stage);
        if (budget && analysisId) budget.assertBudgetFor(stage, nextStageMs);
    };

    const beforeModelSection = () => {
        if (!budget || !lastSavedStage) return;
        if (madeProgress || canRetryWithoutProgress) {
            budget.assertBudgetFor(lastSavedStage, STAGE_COST_MS.model_section);
        }
        // A retry that already spent its allowance must attempt the remaining work.
        // The provider timer stops it if it runs out of time again.
    };

    try {
        // Resolve the provider/model/key once for the whole pipeline — every agent in this
        // run shares one provider so a mid-pipeline mismatch (e.g. PO on Claude, Architect on
        // Gemini) can't happen. Throws early with a clear message if a non-Gemini provider
        // was selected without a configured key, rather than silently falling back to Gemini.
        const { provider, apiKey, modelName, inputTokenLimit, outputTokenLimit } = process.env.MOCK_AI === 'true'
            ? { provider: 'GEMINI', apiKey: null, modelName: null }
            : await resolveProviderKey(userId, settings.modelProvider, settings.modelName, {
                organizationId: settings?.organizationId || null
            });
        const organizationId = settings?.organizationId || null;
        // See modelFallbackService: the candidate list is what carries the scope through BaseAgent.
        const fallbackModels = organizationId
            ? settings?.fallbackModels?.map((candidate) => ({ ...candidate, organizationId }))
            : settings?.fallbackModels;
        // userId rides along so every agent call can be attributed to the key it spends —
        // quota is tracked per user per model, which is what lets the picker say *which*
        // model is out and lets a failed run be resumed on a different one.
        providerConfig = {
            _shared: true,
            provider, apiKey, modelName, inputTokenLimit, outputTokenLimit, userId,
            analysisId: analysisId || null,
            projectId: projectId || null,
            ...(executionSignal ? { signal: executionSignal } : {}),
            allowModelFallback: settings?.allowModelFallback === true,
            fallbackModels,
            onModelFallback: ({ provider: nextProvider, modelName: nextModel, agent }) =>
                emitProgress('model_fallback', `Using ${nextModel} for ${agent} after the selected model became unavailable.`, {
                    modelProvider: nextProvider, modelName: nextModel, fallback: true
                })
        };

        // Provider-aware cooldown: the sleeps below exist only to respect Gemini free-tier
        // RPM limits. On a paid BYOK provider (or paid Gemini tier) they'd be dead latency,
        // so createCooldown no-ops for anything but free-tier Gemini.
        const sleep = createCooldown(provider);
        const isFreeTierGemini = String(provider || 'GEMINI').toUpperCase() === 'GEMINI'
            && process.env.GEMINI_TIER !== 'paid'
            && process.env.MOCK_AI !== 'true';
        const featureConcurrency = isFreeTierGemini
            ? 1
            : Math.min(3, Math.max(1, Number(process.env.SRA_FEATURE_CONCURRENCY) || 2));
        const parallelAudit = !isFreeTierGemini;

        // Optional BYOK per-role model overrides (e.g., independent generator vs reviewer/critic).
        // Each unique override resolves under the same key rules as the primary model.
        const roleConfigs = {
            architect: providerConfig,
            developer: providerConfig,
            reviewer: providerConfig,
            critic: providerConfig,
            evaluator: providerConfig
        };
        if (settings?.roleModels && typeof settings.roleModels === 'object' && process.env.MOCK_AI !== 'true') {
            const roleKeyCache = new Map([[`${provider}:${modelName || ''}`, providerConfig]]);
            for (const role of Object.keys(roleConfigs)) {
                const override = settings.roleModels[role];
                if (!override?.modelProvider) continue;
                const cacheKey = `${override.modelProvider}:${override.modelName || ''}`;
                if (roleKeyCache.has(cacheKey)) {
                    roleConfigs[role] = roleKeyCache.get(cacheKey);
                    continue;
                }
                const resolvedRoleKey = await resolveProviderKey(userId, override.modelProvider, override.modelName, { organizationId });
                const roleCfg = {
                    _shared: false,
                    provider: resolvedRoleKey.provider,
                    apiKey: resolvedRoleKey.apiKey,
                    modelName: resolvedRoleKey.modelName,
                    inputTokenLimit: resolvedRoleKey.inputTokenLimit,
                    outputTokenLimit: resolvedRoleKey.outputTokenLimit,
                    userId,
                    analysisId: analysisId || null,
                    projectId: projectId || null,
                    ...(executionSignal ? { signal: executionSignal } : {}),
                    allowModelFallback: settings?.allowModelFallback === true,
                    fallbackModels,
                    onModelFallback: providerConfig.onModelFallback
                };
                roleKeyCache.set(cacheKey, roleCfg);
                roleConfigs[role] = roleCfg;
            }
        }

        // ORCHESTRATION START
        const poAgent = new ProductOwnerAgent(providerConfig);
        const archAgent = new ArchitectAgent(roleConfigs.architect);
        const devAgent = new DeveloperAgent(roleConfigs.developer);
        const qaAgent = new ReviewerAgent(roleConfigs.reviewer);
        const criticAgent = new CriticAgent(roleConfigs.critic);

        // 0.0 Fetch User Profile for Attribution
        const userProfile = await prisma.user.findUnique({
            where: { id: userId },
            select: { name: true }
        });
        const authorName = userProfile?.name || "User";

        // 0. Extract Project Name and prompt tuning settings for Governance
        const projectName = settings.projectName || "Project";
        const promptVersion = settings.promptVersion || "latest";
        const profile = settings.profile || "default";
        const depth = settings.depth ?? 3;
        const strictness = settings.strictness ?? 3;

        // Resolve connected upstream suite documents (if generating inside an AnalysisSuite slot)
        const upstreamSuiteContext = (resolvedSuiteId && resolvedSuiteSlotKey)
            ? await loadUpstreamSuiteContext({ suiteId: resolvedSuiteId, slotKey: resolvedSuiteSlotKey }).catch((err) => {
                logger.warn({ msg: '[Suite] Could not load upstream suite context', suiteId: resolvedSuiteId, suiteSlotKey: resolvedSuiteSlotKey, error: err.message });
                return null;
            })
            : null;
        const upstreamPromptBlock = upstreamSuiteContext?.promptContextBlock || '';
        const poInputText = upstreamPromptBlock ? `${text}\n\n${upstreamPromptBlock}` : text;

        // 1. PO: Define Scope (reused on resume if already checkpointed)
        let poOutput = checkpoint.poOutput;
        if (!poOutput) {
            logger.info("--> Agent: Product Owner");
            emitProgress('product_owner', 'Working out the scope and features...');
            poOutput = await poAgent.refineIntent(poInputText, { projectName, version: promptVersion });
            await checkpointAndYield({ poOutput }, 'product_owner');
        } else {
            logger.info("[Resume] Reusing checkpointed Product Owner output");
        }

        // 2.5 Pillar 2: Multi-Query RAG (Intelligent Recycling)
        const featureList = (poOutput?.systemFeatures || poOutput?.features || []);
        const hasVisibleSources = async (sourceIds) => {
            if (!Array.isArray(sourceIds) || sourceIds.length === 0) return true;
            if (typeof prisma.analysis?.count !== 'function') return true;
            const visibleCount = await prisma.analysis.count({
                where: { id: { in: sourceIds }, ...analysisAccessWhere(userId) }
            }).catch(() => sourceIds.length);
            return visibleCount === sourceIds.length;
        };

        // Shared-pool passages carry no analysis id, so visibility cannot vouch for them. Keep their
        // chunk ids in the checkpoint and ask again on resume: an opt-out, a plan change or a move
        // into a team since then must not let withdrawn text back into the prompt.
        const poolStillValid = async (chunkIds) => {
            if (!Array.isArray(chunkIds) || chunkIds.length === 0) return true;
            if (!(await canReadSharedPool(userId, settings?.organizationId || null))) return false;
            return (await countStillPooled(chunkIds, userId)) === chunkIds.length;
        };

        let ragContext = checkpoint.ragContext;
        if (ragContext != null && !((await hasVisibleSources(checkpoint.ragSourceAnalysisIds)) && (await poolStillValid(checkpoint.ragPoolChunkIds)))) {
            logger.warn("[Resume] Invalidating checkpointed RAG context due to source access change");
            ragContext = null;
        }
        let ragSourceAnalysisIds = checkpoint.ragSourceAnalysisIds || [];
        let ragPoolChunkIds = checkpoint.ragPoolChunkIds || [];
        if (ragContext == null) {
            logger.info("--> Pillar 2: Active Requirement Recycling (Multi-Query RAG)");
            emitProgress('rag_retrieval', 'Looking at your earlier documents for anything to reuse...');
            let allRecyclableChunks = [];

            // One search per feature (name and description), else the brief in pieces. Graph context
            // is looked up once, below or with the first piece.
            const searchFeatures = featureList.length > 0;
            const queries = searchFeatures ? buildFeatureRetrievalQueries(featureList) : buildBriefRetrievalQueries(text);
            // Access is checked and every query embedded once for the whole search, not per query.
            // If preparing fails, each search checks access and embeds its own query, as before.
            const batch = await prepareBatchRetrieval(queries, {
                userId, projectId, organizationId: settings?.organizationId || null
            }).catch((err) => {
                logger.warn({ msg: '[RAG] Batch retrieval setup failed; searching query by query', error: err?.message });
                return null;
            });
            allRecyclableChunks = await searchInGroups(queries, (query, index) => retrieveContext(query, {
                userId, projectId, organizationId: settings?.organizationId || null,
                limit: RETRIEVAL_RESULTS_PER_QUERY, includeGraph: !searchFeatures && index === 0,
                batch, batchIndex: index
            }));

            const retrievalScores = new Map(allRecyclableChunks
                .filter((chunk) => chunk.id)
                .map((chunk) => [chunk.id, chunk.finalScore ?? chunk.similarity ?? chunk.lexicalRank]));
            const attachRelevance = (chunk) => {
                const score = retrievalScores.get(chunk.id);
                if (typeof score === 'number' && Number.isFinite(score)) chunk.finalScore = score;
                return chunk;
            };
            const previousChunks = await retrieveDirectAnalysisChunks({ userId, projectId, rootId: rootId || parentId });
            previousChunks.forEach((chunk) => { chunk.contextCategory = 'previous'; attachRelevance(chunk); });
            allRecyclableChunks.push(...previousChunks);
            const linkedIds = [...new Set([...(upstreamSuiteContext?.upstreamDocsBySlot?.values?.() || [])].map((doc) => doc.id).filter(Boolean))];
            if (linkedIds.length > 0) {
                const linkedChunks = await retrieveDirectAnalysisChunks({ userId, projectId, sourceAnalysisIds: linkedIds });
                linkedChunks.forEach((chunk) => { chunk.contextCategory = 'linked'; attachRelevance(chunk); });
                allRecyclableChunks.push(...linkedChunks);
            }

            // IDs named in the brief itself are looked up whatever the feature searches contain.
            allRecyclableChunks.push(...await retrieveNamedRequirements({ userId, projectId, text }));

            // De-duplicate by stable chunk ID or hash before falling back to content serialization
            const uniqueChunks = deduplicateRetrievalChunks(allRecyclableChunks);

            // Consolidated GraphRAG lookup once per Pillar 2 step (instead of repeating per feature query)
            if (projectId && featureList.length > 0) {
                const seedEntities = [...new Set(
                    featureList
                        .slice(0, MAX_RETRIEVAL_FEATURES)
                        .map(f => (typeof f === 'string' ? f : f?.name))
                        .filter(name => typeof name === 'string' && name.trim().length > 0)
                )];
                if (seedEntities.length > 0) {
                    const graphContext = await traverseGraph(seedEntities, projectId, 2, prisma, userId).catch(() => '');
                    if (graphContext) {
                        uniqueChunks.unshift({
                            id: `graph:${projectId}`,
                            type: 'GRAPH_RELATIONSHIPS',
                            content: graphContext,
                            similarity: 1.0,
                            finalScore: Number.MAX_SAFE_INTEGER,
                            qualityScore: 1.0,
                            sourceTitle: 'Project Knowledge Graph'
                        });
                    }
                }
            }

            ragSourceAnalysisIds = [...new Set(uniqueChunks.map(c => c.sourceAnalysisId).filter(Boolean))];
            ragPoolChunkIds = [...new Set(uniqueChunks.filter(c => c.fromPool).map(c => c.id))];
            ragContext = await formatRagContext(uniqueChunks);
            await checkpointAndYield({ ragContext, ragSourceAnalysisIds, ragPoolChunkIds }, 'rag_retrieval');
        } else {
            logger.info("[Resume] Reusing checkpointed RAG context");
        }
        const effectiveRagContext = upstreamPromptBlock
            ? (ragContext ? `${upstreamPromptBlock}\n\n${ragContext}` : upstreamPromptBlock)
            : ragContext;

        // 3. Architect: Design System (Logical Sectional Approach)
        // Detailed formats (IEEE/ISO/Volere) run the architecture pass; light formats (Agile PRD)
        // skip it to stay lightweight, leaving archOutput null. Reused on resume once checkpointed.
        let archOutput = checkpoint.archOutput ?? null;
        let archRagContexts = checkpoint.archRagContexts;
        if (archRagContexts && !((await hasVisibleSources(checkpoint.archRagSourceAnalysisIds)) && (await poolStillValid(checkpoint.archRagPoolChunkIds)))) {
            logger.warn("[Resume] Invalidating checkpointed Architect RAG context due to source access change");
            archRagContexts = null;
        }
        let archRagSourceAnalysisIds = checkpoint.archRagSourceAnalysisIds || [];
        let archRagPoolChunkIds = checkpoint.archRagPoolChunkIds || [];
        if (spec.tier === 'detailed' && !checkpoint.archDone) {
            emitProgress('architect', 'Designing how the system fits together...');
            let ragContexts = archRagContexts;
            if (!ragContexts) {
                beforeModelSection('architect_retrieval');
                try {
                    const features = featureList.slice(0, 8);
                    const queries = await archAgent.generateQueries(features.length ? features : [{ name: projectName }]);
                    const fetched = await Promise.all(queries
                        .filter(query => typeof query === 'string' && query.trim())
                        .slice(0, 3)
                        .map(query => retrieveContext(query, { userId, projectId, organizationId: settings?.organizationId || null, limit: 5 })));
                    const archChunks = fetched.flat();
                    archRagSourceAnalysisIds = [...new Set(archChunks.map(c => c.sourceAnalysisId).filter(Boolean))];
                    archRagPoolChunkIds = [...new Set(archChunks.filter(c => c.fromPool).map(c => c.id))];
                    ragContexts = {
                        components: await formatRagContext(fetched[0] || []),
                        entities: await formatRagContext(fetched[1] || []),
                        principles: await formatRagContext(fetched[2] || [])
                    };
                } catch (error) {
                    if (error.invocationDeadline) throw error;
                    logger.warn({ msg: 'Architecture retrieval fell back to general context', error: error.message });
                    ragContexts = { components: ragContext, entities: ragContext, principles: ragContext };
                    archRagSourceAnalysisIds = ragSourceAnalysisIds;
                    archRagPoolChunkIds = ragPoolChunkIds;
                }
                archRagContexts = ragContexts;
                await checkpointAndYield({ archRagContexts: ragContexts, archRagSourceAnalysisIds, archRagPoolChunkIds }, 'architect_retrieval');
            }
            archOutput = await archAgent.designSystem(poOutput, {
                projectName, projectId, version: promptVersion, ragContexts,
                resumeFrom: checkpoint.archSections,
                beforeSection: beforeModelSection,
                onCheckpoint: (state, stage) => checkpointAndYield({ archSections: state }, stage)
            });
            await checkpointAndYield({
                archOutput, archDone: true, archSections: undefined
            }, 'architect');
        }

        const repairAndCheckpointDiagrams = () => validateAndAutoRepairDiagrams(
            srsDraft, { ...settings, ...asAiSettings(providerConfig) }, {
                completed: checkpoint.diagramRepairCompleted,
                onCompleted: completed => checkpointAndYield({ srsDraft, diagramRepairCompleted: completed }, 'diagram_repair')
            }
        );

        // 3. Developer: Write initial draft.
        // IEEE-830 uses the legacy sectional path + full surgical reflection loop. Other formats
        // use the descriptor-driven generator (schema-constrained to the chosen format), with an
        // audit-only quality pass for detailed formats (the surgical loop is IEEE-shaped).
        let loopCount = 0;
        const lintDraft = (draft, targetSpec) => lintRequirements(draft, null, targetSpec, { brief: text });

        if (spec.legacyPipeline) {
            // Reuse the checkpointed draft + its sectional pieces on resume; the reflection loop
            // needs the individual sections (it refines them surgically), so both are checkpointed.
            let legacySections = checkpoint.legacySections || null;
            if (!srsDraft || !legacySections) {
                const { srsShell, allFeatures, srsRequirements, srsAppendices, srsDraft: assembledDraft } = await generateSrsSections({
                    text, poOutput, archOutput, featureList, devAgent,
                    projectName, promptVersion, profile, depth, strictness, ragContext: effectiveRagContext, sleep, emitProgress, cooldownMs: AGENT_COOLDOWN_MS,
                    concurrency: featureConcurrency,
                    resumeFrom: checkpoint.developerSections,
                    beforeSection: beforeModelSection,
                    onCheckpoint: (state, stage) => checkpointAndYield({ developerSections: state }, stage)
                });
                srsDraft = assembledDraft;
                legacySections = { srsShell, allFeatures, srsRequirements, srsAppendices };
                await checkpointAndYieldBefore({ srsDraft, legacySections, developerSections: undefined }, 'developer_draft', STAGE_COST_MS.diagram_repair);
            } else {
                logger.info("[Resume] Reusing checkpointed Developer draft (legacy)");
            }

            // Repair diagrams BEFORE auditing so a minor syntax slip doesn't tank the audit.
            // Skipped on resume: repair rewrites the draft in place, and running it twice pays
            // an AI call to fix diagrams that are already valid.
            if (!checkpoint.diagramsRepaired) {
                logger.info("--> Service: Pre-Audit Diagram Repair");
                emitProgress('diagram_repair', 'Checking and fixing the diagrams...');
                await repairAndCheckpointDiagrams();
                await checkpointAndYieldBefore(
                    { srsDraft, diagramsRepaired: true, diagramRepairCompleted: undefined }, 'diagram_repair', STAGE_COST_MS.reflection_pass
                );
            }

            // 4. Pillar 1: Unified Location-Bound Reflection Loop (Max 2 refinement passes)
            const reflection = await runReflectionLoop({
                text, poOutput, archOutput, projectName, projectId, organizationId: settings?.organizationId || null, userId,
                spec,
                evidence: { rawInput: text, ragContext },
                lintFn: lintDraft,
                parallelAudit,
                promptVersion: resolvePromptVersion(promptVersion),
                sections: { ...legacySections, srsDraft },
                agents: { devAgent, qaAgent, criticAgent },
                sleep, emitProgress, reflectionCooldownMs: REFLECTION_LOOP_COOLDOWN_MS,
                resumeFrom: checkpoint.reflection,
                resumeStep: checkpoint.reflectionStep,
                beforeStep: beforeModelSection,
                onStepComplete: (state, stage) => checkpointAndYield({ reflectionStep: state }, stage),
                onPassComplete: ({ srsDraft: passDraft, allFeatures, loopCount: passes, finalIndustryAudit: audit, done, best }) => {
                    const patch = {
                        srsDraft: passDraft,
                        legacySections: { ...legacySections, allFeatures },
                        reflection: { loopCount: passes, finalIndustryAudit: audit, done, ...(best && { best }) },
                        reflectionStep: undefined
                    };
                    return done
                        ? saveCheckpoint(patch, 'reflection_complete')
                        : checkpointAndYieldBefore(patch, `reflection_pass_${passes}`, STAGE_COST_MS.reflection_pass);
                }
            });
            srsDraft = reflection.srsDraft;
            loopCount = reflection.loopCount;
            finalIndustryAudit = reflection.finalIndustryAudit;
            if (loopCount > 0) {
                await validateAndAutoRepairDiagrams(srsDraft, { ...settings, ...asAiSettings(providerConfig) });
            }
        } else {
            // Descriptor-driven generation for ISO 29148 / Volere / Agile PRD + universal reflection loop.
            if (!srsDraft) {
                srsDraft = await generateFormatDoc({
                    spec, text, poOutput, archOutput, devAgent,
                    projectName, promptVersion, profile, depth, strictness, ragContext: effectiveRagContext, sleep, emitProgress, cooldownMs: AGENT_COOLDOWN_MS,
                    resumeFrom: checkpoint.formatSections,
                    beforeSection: beforeModelSection,
                    onCheckpoint: (state, stage) => checkpointAndYield({ formatSections: state }, stage)
                });
                await checkpointAndYieldBefore({ srsDraft, formatSections: undefined }, 'format_draft', STAGE_COST_MS.diagram_repair);
            } else {
                logger.info("[Resume] Reusing checkpointed Developer draft (format)");
            }

            if (spec.tier === 'detailed' && !checkpoint.diagramsRepaired) {
                logger.info("--> Service: Pre-Audit Diagram Repair (format)");
                emitProgress('diagram_repair', 'Checking and fixing the diagrams...');
                await repairAndCheckpointDiagrams();
                await checkpointAndYieldBefore(
                    { srsDraft, diagramsRepaired: true, diagramRepairCompleted: undefined }, 'diagram_repair', STAGE_COST_MS.reflection_pass
                );
            }

            if (checkpoint.auditDone && checkpoint.reflection?.done) {
                finalIndustryAudit = checkpoint.auditDone;
                loopCount = checkpoint.reflection.loopCount ?? 0;
            } else {
                const reflection = await runReflectionLoop({
                    text, poOutput, archOutput, projectName, projectId, organizationId: settings?.organizationId || null, userId,
                    spec,
                    evidence: { rawInput: text, ragContext },
                    lintFn: lintDraft,
                    parallelAudit,
                    promptVersion: resolvePromptVersion(promptVersion),
                    sections: { srsDraft },
                    agents: { devAgent, qaAgent, criticAgent },
                    sleep, emitProgress, reflectionCooldownMs: REFLECTION_LOOP_COOLDOWN_MS,
                    resumeFrom: checkpoint.reflection,
                    resumeStep: checkpoint.reflectionStep,
                    beforeStep: beforeModelSection,
                    onStepComplete: (state, stage) => checkpointAndYield({ reflectionStep: state }, stage),
                    onPassComplete: ({ srsDraft: passDraft, loopCount: passes, finalIndustryAudit: audit, done, best }) => {
                        const patch = {
                            srsDraft: passDraft,
                            reflection: { loopCount: passes, finalIndustryAudit: audit, done, ...(best && { best }) },
                            reflectionStep: undefined
                        };
                        return done
                            ? saveCheckpoint(patch, 'reflection_complete')
                            : checkpointAndYieldBefore(patch, `reflection_pass_${passes}`, STAGE_COST_MS.reflection_pass);
                    }
                });
                srsDraft = reflection.srsDraft;
                loopCount = reflection.loopCount;
                finalIndustryAudit = reflection.finalIndustryAudit;
                if (spec.tier === 'detailed' && loopCount > 0) {
                    await validateAndAutoRepairDiagrams(srsDraft, { ...settings, ...asAiSettings(providerConfig) });
                }
            }
        }

        // Guarantee a truthful benchmark object exists if an audit could not run.
        if (!finalIndustryAudit) {
            finalIndustryAudit = { overallScore: 0, scores: {}, criticalIssues: [], suggestions: [], skipped: true, status: 'SKIPPED' };
        }

        // F. Post-Processing: Enforce Clean Revision History (Initial Release)
        // Overwrite internal reflection versions with a single "Initial Release" entry by the Actual User
        srsDraft.revisionHistory = [{
            version: "1.0",
            date: new Date().toISOString().split('T')[0],
            description: "Initial Release",
            author: authorName
        }];

        const finalSRS = {
            ...srsDraft,
            userStories: poOutput.userStories,
            features: poOutput.features,
            systemArchitecture: archOutput
        };

        // 5. Final Evaluation (RAG) + Concurrent Alignment when Draft Metadata Exists
        logger.info('--> Service: RAG Evaluation');
        if (!checkpoint.auditDone) {
            await checkpointAndYieldBefore(
                { srsDraft, auditDone: finalIndustryAudit }, 'audit_complete', STAGE_COST_MS.final_evaluation
            );
        }
        emitProgress('final_evaluation', 'Running the final quality check...');
        const retrievedContextParts = [
            ragContext,
            archRagContexts?.components,
            archRagContexts?.entities,
            archRagContexts?.principles
        ].filter(part => typeof part === 'string' && part.trim().length > 0);
        const contextString = retrievedContextParts.length > 0
            ? [...new Set(retrievedContextParts)].join('\n\n')
            : null;
        const evalSnapshot = createReviewSnapshot(poOutput, finalSRS, { rawInput: text, ragContext });

        const runEval = checkpoint.ragEvaluation
            ? Promise.resolve(checkpoint.ragEvaluation)
            : new EvalService(roleConfigs.evaluator).evaluateRAG(text, contextString, evalSnapshot, { required: Boolean(budget) });

        let precomputedAlignment = null;
        const runPreAlignment = persistedMeta.draftData
            ? checkAlignment(
                { projectName: persistedMeta.draftData.details?.projectName?.content || "Project", rawText: text },
                { domain: "inferred", purpose: persistedMeta.draftData.details?.fullDescription?.content || "Purpose" },
                finalSRS,
                providerConfig
            )
                .then((res) => ({ ok: true, result: res }))
                .catch((err) => {
                    logger.warn({ msg: "Layer 3 Check (Initial) Failed", error: err });
                    return { ok: false, result: null };
                })
            : Promise.resolve(null);

        const [ragEval, alignOutcome] = await Promise.all([runEval, runPreAlignment]);
        precomputedAlignment = alignOutcome;

        if (!checkpoint.ragEvaluation && persistedMeta.draftData) {
            await checkpointAndYieldBefore({ ragEvaluation: ragEval }, 'evaluation_complete', STAGE_COST_MS.final_evaluation);
        }

        const roleSummary = Object.fromEntries(
            Object.entries(roleConfigs).map(([role, cfg]) => [role, `${cfg.provider}:${cfg.modelName || 'default'}`])
        );

        const response = {
            success: true,
            srs: {
                ...finalSRS,
                benchmarks: {
                    qualityAudit: finalIndustryAudit,
                    ragEvaluation: ragEval,
                    reflectionPasses: loopCount
                },
                ...(precomputedAlignment?.ok
                    ? {
                        alignmentResult: precomputedAlignment.result,
                        layer3Status: toLayer3Status(precomputedAlignment.result)
                    }
                    : precomputedAlignment
                        ? { layer3Status: toLayer3Status(null) }
                        : {})
            },
            meta: {
                agents: ["PO", "Architect", "Developer", "Reviewer", "Critic"],
                reflectionCount: loopCount,
                industryScore: finalIndustryAudit.overallScore,
                agentTelemetry: {
                    formatId: spec.id,
                    featureConcurrency,
                    parallelAudit,
                    auditStatus: finalIndustryAudit.status || (finalIndustryAudit.skipped ? 'SKIPPED' : 'PASSED'),
                    adjudication: finalIndustryAudit.adjudication || null,
                    roleModels: roleSummary
                }
            }
        };

        // END ORCHESTRATION

        if (response.success && response.srs) {
            resultJson = response.srs;
            analysisMeta = {
                ...(response.meta || {}),
            };

        } else {
            throw new Error(response.error || "AI Analysis execution failed to return valid SRS");
        }
    } catch (caught) {
        if (caught?.code === 'LEASE_ABORTED' || executionSignal?.aborted) {
            logger.warn({ msg: '[Worker] Superseded worker execution stopped cleanly without mutating active run', analysisId, runDispatchId });
            throw Object.assign(
                caught instanceof Error ? caught : new Error('Worker lease ownership lost'),
                { code: 'LEASE_ABORTED', supersededExecution: true, statusCode: 409 }
            );
        }
        const budgetStopped = caught?.paused || caught?.invocationDeadline;
        if (budgetStopped && isResume && !madeProgress && canRetryWithoutProgress) {
            // Allow one fresh invocation at this exact checkpoint, then require a new
            // durable write before another retry. Manual resumes reset the allowance.
            const { checkpoint: _dropLegacy, ...cleanMeta } = persistedMeta;
            persistedMeta = { ...cleanMeta, checkpointRetryUsed: true };
            await persistCheckpointState(checkpoint, lastSavedStage, persistedMeta);
        }
        if (budgetStopped && (madeProgress || (isResume && canRetryWithoutProgress))) {
            const pause = caught.paused ? caught : new PipelinePausedError(lastSavedStage);
            logger.info({ msg: '[Pipeline] Yielding to a new invocation', analysisId, stage: pause.stage, madeProgress });
            emitProgress(pause.stage, 'Still working, continuing from where it got to...', { paused: true });
            throw pause;
        }
        const error = caught?.paused ? new Error('AI Request Timeout', { cause: caught }) : caught;

        logger.error({ msg: "AI Analysis execution failed", error: error.message, stack: error.stack });

        const failure = sanitizeError(error, { providerHint: providerConfig?.provider, analysis: true });
        const failureReason = failure.message;

        // A daily/provider quota failure is recoverable when the user explicitly approved
        // an ordered fallback chain. Reuse the durable checkpoint and hand the same analysis
        // to the next approved BYOK model; do not turn a recoverable quota stop into a
        // COMPLETED/PARTIAL row. The helper is deliberately inside the catch because only
        // this path has the provider error that proves why a switch is needed.
        let fallbackChainExhausted = false;
        if (analysisId && error?.quotaExhausted && settings?.allowModelFallback === true) {
            let fallbackModel = null;
            let fallbackSelectionCompleted = false;
            try {
                fallbackModel = await selectNextFallbackModel(
                    userId,
                    settings,
                    [
                        ...(Array.isArray(persistedMeta.fallbackHistory) ? persistedMeta.fallbackHistory : []),
                        {
                            provider: providerConfig?.provider || settings.modelProvider,
                            modelName: providerConfig?.modelName || settings.modelName
                        }
                    ]
                );
                fallbackSelectionCompleted = true;
            } catch (fallbackLookupError) {
                logger.warn({
                    msg: '[Pipeline] Could not inspect approved model fallbacks',
                    analysisId,
                    error: fallbackLookupError.message
                });
            }

            // Only report chain exhaustion when the fallback list was actually inspected.
            // A lookup failure or a later queue handoff failure is not evidence that the
            // approved chain has been exhausted.
            fallbackChainExhausted = fallbackSelectionCompleted && !fallbackModel;

            if (fallbackModel) {
                const fromProvider = providerConfig?.provider || settings.modelProvider || 'unknown';
                const fromModel = providerConfig?.modelName || settings.modelName || 'unknown';
                const fallbackHistory = [
                    ...(Array.isArray(persistedMeta.fallbackHistory) ? persistedMeta.fallbackHistory : []),
                    {
                        fromProvider,
                        fromModel,
                        toProvider: fallbackModel.provider,
                        toModel: fallbackModel.modelName,
                        reason: 'quota_exhausted',
                        switchedAt: new Date().toISOString()
                    }
                ];
                const fallbackSettings = {
                    ...settings,
                    modelProvider: fallbackModel.provider,
                    modelName: fallbackModel.modelName
                };

                // Persist the new target before publishing. A QStash delivery can start
                // immediately, so the worker must see the selected fallback in the row and
                // in its payload even when it races the original invocation's return.
                const fallbackMeta = {
                    ...(analysisMeta || {}),
                    promptSettings: fallbackSettings,
                    fallbackHistory,
                    lastQuotaFallback: fallbackHistory[fallbackHistory.length - 1]
                };
                try {
                    const { checkpoint: _dropLegacy, ...cleanFallbackMeta } = persistedMeta;
                    const fallbackRowMeta = {
                        ...cleanFallbackMeta,
                        ...fallbackMeta,
                        promptSettings: fallbackSettings,
                        fallbackHistory,
                        resumable: true,
                        isPartial: false,
                        ...(hasCheckpointTable ? {} : { checkpoint })
                    };
                    await updateOwnedAnalysis({
                        status: 'IN_PROGRESS',
                        stateVersion: { increment: 1 },
                        title: `Switching to ${fallbackModel.modelName}…`,
                        metadata: fallbackRowMeta
                    }, 'Worker lease ownership lost before persisting quota fallback');
                    await invalidateUserAnalysesCache(userId);
                    emitProgress(
                        'model_fallback',
                        `Quota exhausted for ${fromModel}. Continuing with ${fallbackModel.modelName}…`,
                        {
                            status: 'IN_PROGRESS',
                            modelProvider: fallbackModel.provider,
                            modelName: fallbackModel.modelName,
                            fallback: true
                        }
                    );
                    const { enqueueContinuation } = await import('./queueService.js');
                    if (executionSignal?.aborted) throw leaseAborted('Worker lease ownership lost before queueing quota fallback');
                    const handoff = await enqueueContinuation({
                        analysisId,
                        userId,
                        text,
                        projectId,
                        settings: fallbackSettings,
                        parentId,
                        rootId,
                        ...(executionFence.length > 0 && { expectedWorker: { dispatchId: runDispatchId, executionToken } })
                    }, 'quota_fallback');
                    if (handoff.failed) return; // The queue already recorded the terminal state.
                    logger.info({
                        msg: '[Pipeline] Quota fallback continuation queued',
                        analysisId,
                        fromProvider,
                        fromModel,
                        toProvider: fallbackModel.provider,
                        toModel: fallbackModel.modelName
                    });
                    analysisMeta = fallbackMeta;
                    return;
                } catch (handoffError) {
                    if (handoffError.preparedDispatchId || handoffError.code === 'LEASE_ABORTED') throw handoffError;
                    // Continue through the normal failure persistence below. The row must
                    // not remain IN_PROGRESS when the handoff itself could not be queued.
                    logger.error({
                        msg: '[Pipeline] Failed to queue quota fallback continuation',
                        analysisId,
                        error: handoffError.message
                    });
                }
            }
        }

        // Keep the same analysis and its last durable checkpoint. A draft remains
        // viewable, but a failed audit or evaluation still needs a resume.
        if (analysisId) {
            const failedDraft = checkpoint.srsDraft ?? null;
            const resumable = true;
            const resultQuality = failedDraft ? 'PARTIAL' : 'NONE';
            const userFriendlyError = fallbackChainExhausted
                ? 'Every approved fallback model was unavailable or out of quota. Add another approved model and resume.'
                : failureReason;
            const { checkpointStage: _clearedStage, checkpoint: _dropLegacy, ...cleanPersistedMeta } = persistedMeta;
            const failedData = {
                status: 'FAILED',
                resultQuality,
                stateVersion: { increment: 1 },
                title: failedDraft?.projectTitle || 'Analysis failed',
                ...(failedDraft && {
                    resultJson: { ...failedDraft, formatId: spec.id, formatName: spec.name }
                }),
                metadata: {
                    ...cleanPersistedMeta,
                    ...analysisMeta,
                    ...(hasCheckpointTable && !persistedMeta.checkpoint ? {} : { checkpoint }),
                    resumable,
                    ...(lastSavedStage && { failedStage: lastSavedStage }),
                    failureReason,
                    userFriendlyError,
                    failureCode: failure.code,
                    retryable: failure.retryable,
                    isPartial: Boolean(failedDraft),
                    ...(failedDraft && { diagramSummary: summarizeGeneratedDiagrams(failedDraft) })
                }
            };
            await updateOwnedAnalysis(failedData, 'Worker lease ownership lost before persisting failure');
            if (hasCheckpointTable && Object.keys(checkpoint).length > 0) {
                // The failed status has committed. Lock the failed snapshot before
                // touching the checkpoint so a concurrent resume owns any newer work.
                await prisma.$transaction(async (tx) => {
                    const [failed] = await tx.$queryRaw`
                        SELECT "id" FROM "Analysis"
                        WHERE "id" = ${analysisId} AND "status" = 'FAILED'
                          AND "metadata" = ${JSON.stringify(failedData.metadata)}::jsonb
                        FOR UPDATE
                    `;
                    if (failed) await upsertCheckpoint(tx, checkpoint, lastSavedStage);
                }).catch((error) => {
                    logger.warn({ msg: '[Analysis] Could not write checkpoint for failed run', analysisId, error: error.message });
                });
            }
            await invalidateUserAnalysesCache(userId);
            if (resolvedSuiteId && resolvedSuiteSlotKey) {
                await syncFailedAnalysisWithSuite({
                    analysisId,
                    suiteId: resolvedSuiteId,
                    slotKey: resolvedSuiteSlotKey,
                    reason: userFriendlyError
                }).catch(() => {});
            }
            emitProgress('failed', userFriendlyError, {
                terminal: true, status: 'FAILED', resultQuality, resumable,
                failureCode: failure.code, retryable: failure.retryable
            });
            if (failedDraft) return;
        }
        const terminalError = new Error(failureReason, { cause: caught });
        if (analysisId) terminalError.alreadyPersistedFailure = true;
        throw terminalError;
    }

    // Run Universal Quality Check (Linting) across ALL built-in & custom SRS formats.
    const qualityAudit = lintRequirements(resultJson, finalIndustryAudit, spec, { brief: text });
    const qualityOutcome = buildQualityOutcome(qualityAudit, finalIndustryAudit);
    resultJson = {
        ...resultJson,
        formatId: spec.id,
        formatName: spec.name,
        ...(spec.category ? { documentCategory: spec.category } : {}),
        ...(spec.custom || settings?.formatSpecSnapshot || settings?.templateId
            ? { formatSpecSnapshot: settings?.formatSpecSnapshot || spec }
            : {}),
        qualityAudit,
        promptSettings: settings // Store settings
    };

    // LAYER 3: Alignment Check (if not already completed in parallel with Final Evaluation)
    if (analysisId && !resultJson.layer3Status) {
        try {
            const existingAnalysis = await prisma.analysis.findUnique({ where: { id: analysisId } });
            if (existingAnalysis && existingAnalysis.metadata && existingAnalysis.metadata.draftData) {
                const draftData = existingAnalysis.metadata.draftData;

                const layer1Intent = {
                    projectName: draftData.details?.projectName?.content || "Project",
                    rawText: text // We use the input text passed to this function
                };
                const layer2Context = {
                    domain: "inferred", // We could infer from draftData if needed
                    purpose: draftData.details?.fullDescription?.content || "Purpose"
                };

                if (budget) {
                    budget.assertBudgetFor('final_evaluation', STAGE_COST_MS.final_evaluation);
                }

                const alignmentResult = await checkAlignment(layer1Intent, layer2Context, resultJson, providerConfig);
                resultJson.alignmentResult = alignmentResult;
                resultJson.layer3Status = toLayer3Status(alignmentResult);
            }
        } catch (l3Error) {
            logger.warn({ msg: "Layer 3 Check (Initial) Failed", error: l3Error });
            resultJson.layer3Status = toLayer3Status(null);
        }
    }

    // A project the worker has to create belongs to the organization the run was made for,
    // provided the author may still create documents there.
    const orgAccess = !projectId && settings?.organizationId
        ? await resolveOrgAccess(settings.organizationId, userId)
        : null;
    const deferredOrganizationId = orgAccess?.capabilities?.canCreateDocuments ? settings.organizationId : null;

    // Atomic Creation with Transaction
    const transactionResult = await prisma.$transaction(async (tx) => {
        // 1. Defer Project Creation if missing and successful
        let finalProjectId = projectId;
        if (!finalProjectId && resultJson.projectTitle) {
            // Check if one exists with same name to avoid dups?
            // Or just create new. Let's create new to be safe, or reuse if name matches EXACTLY for this user?
            // "ensureProjectExists" logic but inside transaction?
            // Let's keep it simple: Create New Project if none provided.
            const newProject = await tx.project.create({
                data: {
                    name: resultJson.projectTitle,
                    description: (typeof resultJson.introduction?.purpose === 'string'
                        ? resultJson.introduction.purpose
                        : (resultJson.introduction?.purpose?.content || "Auto-created from analysis")).slice(0, 100),
                    userId: userId,
                    ...(deferredOrganizationId ? { organizationId: deferredOrganizationId } : {})
                }
            });
            finalProjectId = newProject.id;
            logger.info(`[Analysis Service] Auto-created Deferred Project: ${finalProjectId}`);
        }

        // 2. Cleanup Draft if converting (moved from Controller)
        if (parentId) {
            try {
                const parent = await tx.analysis.findUnique({ where: { id: parentId } });
                if (parent && (parent.status === 'DRAFT' || parent.metadata?.status === 'DRAFT')) {
                    if (typeof tx.analysisSourceArtifact?.updateMany === 'function') {
                        await tx.analysisSourceArtifact.updateMany({
                            where: { analysisId: parentId },
                            data: { analysisId, projectId: finalProjectId ?? null }
                        });
                    }
                    logger.info(`[Analysis Service] Cleaning up successful draft: ${parentId}`);
                    await tx.analysis.delete({ where: { id: parentId } });
                }
            } catch (cleanupErr) {
                logger.warn({ msg: "[Analysis Service] Failed to cleanup draft (non-fatal)", error: cleanupErr.message });
            }
        }

        // performAnalysis is only ever called via queueService/workerController, both of
        // which always pass analysisId — the legacy direct-creation path this used to
        // fall back to was confirmed unreachable and has been removed.
        const existing = await tx.analysis.findUnique({ where: { id: analysisId } });
        if (!existing) throw new Error("Analysis ID not found during processing");
        if (executionSignal?.aborted || (executionToken && existing.metadata?.workerExecutionToken !== executionToken)) {
            throw leaseAborted('Worker lease ownership lost before persisting final specification');
        }

        // We still need to calculate title if missing
        const title = resultJson.projectTitle || `Version ${existing.version}`;

        // Drop the resume checkpoint now that the run succeeded — it's dead weight on a
        // COMPLETED row (and could confuse a later re-run into thinking it can resume).
        const {
            checkpoint: _checkpoint, failureReason: _failureReason, userFriendlyError: _userFriendlyError,
            failureCode: _failureCode, retryable: _retryable, failedStage: _failedStage, resumable: _resumable,
            isPartial: _partial, diagramSummary: _diagramSummary,
            workerDispatchId: _dispatchId, workerDispatchClaimed: _claimed, workerExecutionToken: _execToken,
            checkpointStage: _checkpointStage, checkpointRetryUsed: _retryUsed,
            qualityGateStatus: _prevGateStatus, needsWorkReasons: _prevNeedsWorkReasons, ...existingMeta
        } = existing.metadata || {};

        const completionData = {
            resultJson,
            title,
            status: 'COMPLETED',
            resultQuality: qualityOutcome.resultQuality,
            stateVersion: { increment: 1 },
            isFinalized: false, // default
            projectId: finalProjectId, // Link to the (potentially new) project
            metadata: {
                ...existingMeta,
                ...analysisMeta, // Contains promptVersion
                qualityGateStatus: qualityOutcome.qualityGateStatus,
                ...(qualityOutcome.needsWorkReasons.length > 0 ? { needsWorkReasons: qualityOutcome.needsWorkReasons } : {}),
                completionTime: new Date().toISOString()
            }
        };
        let result;
        if (executionFence.length > 0 && typeof tx.analysis.updateMany === 'function') {
            const { count } = await tx.analysis.updateMany({
                where: ownedAnalysisWhere,
                data: completionData
            });
            if (!count) {
                throw leaseAborted('Worker lease ownership lost during completion commit');
            }
            if (typeof tx.analysisCheckpoint?.deleteMany === 'function') {
                await tx.analysisCheckpoint.deleteMany({ where: { analysisId } });
            }
            result = {
                ...existing,
                ...completionData,
                stateVersion: typeof existing.stateVersion === 'number' ? existing.stateVersion + 1 : undefined
            };
        } else {
            if (typeof tx.analysisCheckpoint?.deleteMany === 'function') {
                await tx.analysisCheckpoint.deleteMany({ where: { analysisId } });
            }
            result = await tx.analysis.update({
                where: { id: analysisId },
                data: completionData
            });
        }

        return { result, text, finalProjectId };
    });

    if (transactionResult) {
        await invalidateUserAnalysesCache(userId);
        if (resolvedSuiteId && resolvedSuiteSlotKey) {
            await syncCompletedAnalysisWithSuite({ analysis: transactionResult.result }).catch((err) => {
                logger.warn({ msg: '[Analysis] Non-fatal suite sync failed on completion', analysisId, suiteId: resolvedSuiteId, error: err.message });
            });
        }
        emitProgress(
            'completed',
            qualityOutcome.isNeedsWork ? 'Analysis finished, but needs work.' : 'Analysis complete.',
            {
                terminal: true,
                status: 'COMPLETED',
                resultQuality: qualityOutcome.resultQuality,
                qualityGateStatus: qualityOutcome.qualityGateStatus,
                ...(qualityOutcome.needsWorkReasons.length > 0 ? { needsWorkReasons: qualityOutcome.needsWorkReasons } : {})
            }
        );

        // Backfill projectId onto token usage events recorded before the deferred project existed.
        const { finalProjectId } = transactionResult;
        if (finalProjectId && typeof prisma.tokenUsageEvent?.updateMany === 'function') {
            try {
                await prisma.tokenUsageEvent.updateMany({
                    where: { analysisId, projectId: null },
                    data: { projectId: finalProjectId }
                });
            } catch (error) {
                logger.warn({ msg: '[Analysis] Could not backfill token usage project', analysisId, projectId: finalProjectId, error: error.message });
            }
        }

        // Quality trend tracking (QualityMetricRecord). Awaited but never thrown from:
        // recordQualityMetric logs and returns null on any failure.
        await recordQualityMetric({
            analysisId,
            userId,
            version: transactionResult.result.version,
            promptVersion: resolvePromptVersion(settings.promptVersion),
            modelProvider: providerConfig?.provider,
            modelName: providerConfig?.modelName || (providerConfig?.provider ? safeDefaultModel(providerConfig.provider) : null),
            audit: finalIndustryAudit,
            ragFaithfulness: resultJson.benchmarks?.ragEvaluation?.faithfulness ?? null
        });

        // Synchronize Knowledge Graph cleanly via QStash worker job (serverless-safe)
        if (transactionResult.finalProjectId) {
            logger.info(`[Analysis Service] Triggering Graph Extraction for Project: ${transactionResult.finalProjectId}`);
            import('./queueService.js')
                .then((queueMod) => {
                    if (typeof queueMod.enqueueGraphExtraction === 'function') {
                        return queueMod.enqueueGraphExtraction({
                            analysisId,
                            projectId: transactionResult.finalProjectId,
                            userId,
                            traceId: persistedMeta.traceId || null,
                            providerConfig
                        });
                    }
                    return withWorkerBudget(null, () => extractGraph(transactionResult.text, transactionResult.finalProjectId, undefined, providerConfig));
                })
                .catch(e => logger.error({ msg: "Async Graph Extraction failed", error: e.message }));
        }

        return transactionResult.result;
    }
}

/**
 * Synchronous Layer-1 DRAFT creation (no AI). The wizard stores structured input in
 * metadata.draftData and a schema-satisfying placeholder resultJson so the row is valid before
 * the pipeline ever runs. Extracted out of analysisController.analyze to keep the controller thin;
 * the controller's response shape is unchanged.
 *
 * @returns {Promise<import('../generated/prisma/index.js').Analysis>} the created draft row
 */
export const createDraftAnalysis = async (userId, srsData, projectId, settings = {}, scopeMeta = {}) => {
    const projectName = srsData.details?.projectName?.content || "Draft Project";
    const purpose = srsData.details?.fullDescription?.content || "";
    const resolvedFormatSpec = settings?.formatSpecSnapshot
        ? resolveFormatSpec({ formatId: settings?.format, formatSpecSnapshot: settings.formatSpecSnapshot })
        : null;

    return prisma.analysis.create({
        data: {
            userId,
            inputText: JSON.stringify(srsData), // Serialize structured input
            resultJson: { // Schema-satisfying placeholder until the pipeline fills it in
                projectTitle: projectName,
                ...(resolvedFormatSpec ? {
                    formatId: resolvedFormatSpec.id,
                    formatName: resolvedFormatSpec.name,
                    formatSpecSnapshot: resolvedFormatSpec
                } : {}),
                introduction: {
                    projectName,
                    purpose,
                    scope: "",
                    intendedAudience: "",
                    references: [],
                    documentConventions: ""
                },
                overallDescription: {
                    productPerspective: "See Introduction",
                    productFunctions: [],
                    userClassesAndCharacteristics: [],
                    operatingEnvironment: "",
                    designAndImplementationConstraints: [],
                    userDocumentation: [],
                    assumptionsAndDependencies: []
                },
                externalInterfaceRequirements: {
                    userInterfaces: "",
                    hardwareInterfaces: "",
                    softwareInterfaces: "",
                    communicationsInterfaces: ""
                },
                systemFeatures: [], // AI generates these later
                nonFunctionalRequirements: {
                    performanceRequirements: [],
                    safetyRequirements: [],
                    securityRequirements: [],
                    softwareQualityAttributes: [],
                    businessRules: []
                },
                otherRequirements: [],
                status: "DRAFT"
            },
            version: 1,
            title: (srsData.details?.projectName?.content || "Draft Analysis") + " (Draft)",
            projectId,
            ...(scopeMeta?.templateId ? { templateId: scopeMeta.templateId } : {}),
            ...(scopeMeta?.templateVersion ? { templateVersion: scopeMeta.templateVersion } : {}),
            ...(scopeMeta?.documentCategory ? { documentCategory: scopeMeta.documentCategory } : {}),
            ...(scopeMeta?.suiteId ? { suiteId: scopeMeta.suiteId } : {}),
            ...(scopeMeta?.suiteSlotKey ? { suiteSlotKey: scopeMeta.suiteSlotKey } : {}),
            status: "DRAFT", // Pipeline lifecycle status (typed column)
            metadata: {
                trigger: 'initial',
                source: 'user',
                // metadata.status tracks the finer-grained draft/validation sub-state
                // (DRAFT -> VALIDATING -> VALIDATED/NEEDS_FIX) the frontend wizard keys its
                // step-unlock logic on — a distinct axis from the pipeline lifecycle above.
                status: 'DRAFT',
                draftData: srsData, // Full source input
                promptSettings: settings || {}
            }
        }
    });
};

const inFlightAnalysesLoads = new Map();

export const getUserAnalyses = async (userId, { teamId = null } = {}) => {
    // Detached, throttled cluster-wide, and ahead of the cache check — a cache hit is still a live
    // user, and this is the one request every signed-in user makes.
    triggerReconcileInBackground();

    // 0. Cache Check (only for unfiltered list; fenced by per-user authVersion so concurrent
    // revocations cannot be overwritten by an older in-flight SQL read)
    const cacheKeys = !teamId ? userAnalysesCacheKeys(userId) : null;
    let verBefore = null;

    if (cacheKeys) {
        const { verBefore: v, cached } = await readVersionedUserCache(cacheKeys);
        verBefore = v;
        if (cached) {
            return cached;
        }
    }

    // Single-Flight in-process mutex to prevent cache stampedes (unfiltered requests only)
    if (!teamId && inFlightAnalysesLoads.has(userId)) {
        return await inFlightAnalysesLoads.get(userId);
    }

    const loadPromise = (async () => {
        try {
            const analyses = teamId
                ? await prisma.$queryRaw`
                    SELECT DISTINCT ON ("rootId")
                        id,
                        "createdAt",
                        "updatedAt",
                        LEFT("inputText", 500) AS "inputText",
                        version,
                        title,
                        status,
                        "resultQuality",
                        "rootId",
                        "parentId",
                        "projectId",
                        (metadata - 'checkpoint' - 'workerDispatchId' - 'workerDispatchClaimed') AS metadata
                    FROM "Analysis"
                    WHERE "projectId" IN (
                        SELECT p.id FROM "Project" p
                        LEFT JOIN "teams" t ON p."teamId" = t.id
                        WHERE p."teamId" = ${teamId}
                        AND (
                            t."ownerId" = ${userId}
                            OR EXISTS (
                                SELECT 1 FROM "team_members" tm
                                WHERE tm."teamId" = p."teamId" AND tm."userId" = ${userId}
                            )
                            OR EXISTS (
                                SELECT 1 FROM "project_members" pm
                                WHERE pm."projectId" = p.id AND pm."userId" = ${userId}
                            )
                        )
                    )
                    AND status != 'DRAFT'
                    ORDER BY "rootId", version DESC
                `
                : await prisma.$queryRaw`
                    SELECT DISTINCT ON ("rootId")
                        id,
                        "createdAt",
                        "updatedAt",
                        LEFT("inputText", 500) AS "inputText",
                        version,
                        title,
                        status,
                        "resultQuality",
                        "rootId",
                        "parentId",
                        "projectId",
                        (metadata - 'checkpoint' - 'workerDispatchId' - 'workerDispatchClaimed') AS metadata
                    FROM "Analysis"
                    WHERE (
                        ("userId" = ${userId} AND "projectId" IS NULL)
                        OR "projectId" IN (
                            SELECT id FROM "Project" WHERE "userId" = ${userId} AND "teamId" IS NULL
                            UNION
                            SELECT "projectId" FROM "project_members" WHERE "userId" = ${userId}
                            UNION
                            SELECT p.id FROM "Project" p
                            INNER JOIN "teams" t ON p."teamId" = t.id
                            WHERE t."ownerId" = ${userId}
                            UNION
                            SELECT p.id FROM "Project" p
                            INNER JOIN "team_members" tm ON p."teamId" = tm."teamId"
                            WHERE tm."userId" = ${userId}
                        )
                    )
                    -- DRAFT rows are pre-pipeline (Layer 1 wizard state, not a real analysis yet).
                    -- FAILED rows now DO stick in the list — the user needs to see them and resume
                    -- from the last checkpoint rather than have them silently disappear.
                    AND status != 'DRAFT'
                    ORDER BY "rootId", version DESC
                `;

        // Sort resulting list by createdAt desc (most recent projects first)
        analyses.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        // Return truncated review with intelligent JSON preview extraction
        const result = analyses.map(a => {
            let preview = a.inputText;

            // Optimized Preview Extraction
            try {
                // 1. Strip System Tags first to get to the real content
                preview = preview
                    .replace(/\[ORIGINAL_REQUEST_START\][\s\S]*?\[ORIGINAL_REQUEST_END\]/g, "")
                    .replace(/\[PREVIOUS_SRS_CONTEXT_START\][\s\S]*?\[PREVIOUS_SRS_CONTEXT_END\]/g, "")
                    .replace(/\[IMPROVEMENT_INSTRUCTION_START\][\s\S]*?\[IMPROVEMENT_INSTRUCTION_END\]/g, "")
                    .trim();

                // If stripping left nothing (e.g. only tags were there), try extracting from the Original Request block specifically
                if (!preview && a.inputText.includes('[ORIGINAL_REQUEST_START]')) {
                    const match = a.inputText.match(/\[ORIGINAL_REQUEST_START\]([\s\S]*?)\[ORIGINAL_REQUEST_END\]/);
                    if (match && match[1]) preview = match[1].trim();
                }

                // 2. JSON Handling
                if (preview.startsWith('[') || preview.startsWith('{')) {
                    const parsed = JSON.parse(preview);

                    if (Array.isArray(parsed)) {
                        // Join array elements (e.g. ["Project:", "Name", ...])
                        preview = parsed.map(p => typeof p === 'string' ? p : JSON.stringify(p)).join(' ');
                    } else if (typeof parsed === 'object' && parsed !== null) {
                        // Extract content from known schema or fallback to values
                        preview = parsed.introduction?.purpose?.content ||
                            parsed.introduction?.productScope?.content ||
                            parsed.projectTitle ||
                            parsed.details?.projectName?.content ||
                            // Fallback: values of the object joined
                            Object.values(parsed).filter(v => typeof v === 'string').join(' ') ||
                            "Draft analysis";
                    }
                }
            } catch (_e) {
                // Parsing failed, use raw text but cleaned of some chars
            }

            // 3. Fallback for "Project:" style text
            if (preview.startsWith('Project:')) {
                const lines = preview.split('\n');
                const descIndex = lines.findIndex(l => l.startsWith('Description:'));
                if (descIndex !== -1 && lines[descIndex + 1]) {
                    preview = lines[descIndex + 1];
                } else if (lines[0]) {
                    preview = lines[0].replace('Project: ', '');
                }
            }

            // Strip the (potentially large) resume checkpoint from the list payload — the
            // dashboard only needs a lightweight `resumable` flag + failure reason, not the
            // full checkpointed draft. The checkpoint stays in the DB row for the resume run.
            const slimMeta = stripInternalAnalysisMetadata(a.metadata);
            const qualityGateStatus = slimMeta.qualityGateStatus || null;
            const needsWorkReasons = Array.isArray(slimMeta.needsWorkReasons) ? slimMeta.needsWorkReasons : [];

            return {
                ...a,
                metadata: slimMeta,
                status: a.status,
                resultQuality: a.resultQuality,
                qualityGateStatus,
                needsWorkReasons,
                resumable: Boolean(a.metadata?.resumable),
                failureReason: a.metadata?.userFriendlyError || a.metadata?.failureReason || null,
                inputPreview: preview.substring(0, 100) + (preview.length > 100 ? '...' : '')
            };
        });

        // 4. Cache Result (atomic Lua compare-and-set on VER_KEY so concurrent revocation
        // invalidation can never be overwritten by an older in-flight SQL read)
        if (cacheKeys) {
            await writeVersionedUserCache(cacheKeys, verBefore, result, DASHBOARD_CACHE_TTL_S);
        }

        return result;

        } catch (error) {
            logger.error({ msg: "Error fetching user analyses", error: error });
            throw error;
        } finally {
            if (!teamId) inFlightAnalysesLoads.delete(userId);
        }
    })();

    if (!teamId) inFlightAnalysesLoads.set(userId, loadPromise);
    return await loadPromise;
};

export const getAnalysisHistory = async (userId, rootId) => {
    const history = await prisma.analysis.findMany({
        where: {
            AND: [
                { OR: [{ id: rootId }, { rootId }] },
                analysisAccessWhere(userId)
            ]
        },
        orderBy: { version: 'desc' },
        select: {
            id: true,
            createdAt: true,
            version: true,
            title: true,
            parentId: true,
            rootId: true,
            metadata: true
        }
    });
    return history;
};

export const getAnalysisById = async (userId, analysisId) => {
    logger.info(`[getAnalysisById] Searching for analysisId: ${analysisId} (user: ${userId})`);
    const resolved = await resolveAnalysisAccess(analysisId, userId);

    if (!resolved) {
        logger.warn(`[getAnalysisById] Analysis ${analysisId} not found or inaccessible for ${userId}`);
        return null;
    }

    const { analysis, role, capabilities } = resolved;

    // The resume checkpoint holds a full draft SRS and has no client consumer — `resumable`
    // and `failedStage` next to it are what the UI reads. Same strip as getUserAnalyses.
    const slimMeta = stripInternalAnalysisMetadata(analysis.metadata);
    const derivedOutcome = analysis.resultJson?.qualityAudit
        ? buildQualityOutcome(analysis.resultJson.qualityAudit, analysis.resultJson?.benchmarks?.qualityAudit)
        : null;
    const qualityGateStatus = slimMeta.qualityGateStatus || derivedOutcome?.qualityGateStatus || null;
    const needsWorkReasons = Array.isArray(slimMeta.needsWorkReasons) && slimMeta.needsWorkReasons.length > 0
        ? slimMeta.needsWorkReasons
        : (derivedOutcome?.needsWorkReasons || []);
    return {
        ...analysis,
        myRole: role,
        capabilities,
        qualityGateStatus,
        needsWorkReasons,
        metadata: slimMeta
    };
};

// A finalized analysis has been shredded into KnowledgeChunk rows (see finalizeAnalysis
// in analysisController.js) whose sourceAnalysisId FK is ON DELETE RESTRICT — deleting
// it would either hard-fail with a Postgres FK violation or, if we ever relax that
// constraint, silently destroy reuse knowledge other projects depend on. Block it with
// a clear error instead of either outcome.
const assertNotFinalized = (analysis) => {
    if (analysis.isFinalized) {
        const error = new Error('Cannot delete a finalized analysis — it has been converted into reusable knowledge chunks.');
        error.statusCode = 409;
        throw error;
    }
};

export const deleteAnalysis = async (userId, analysisId, { chain = false } = {}) => {
    const { analysis } = typeof assertAnalysisCapability === 'function'
        ? await assertAnalysisCapability(analysisId, userId, 'canDeleteAnalysis')
        : await assertAnalysisAccess(analysisId, userId, 'OWNER');

    if (!chain) {
        assertNotFinalized(analysis);

        const childCount = await prisma.analysis.count({ where: { parentId: analysisId } });
        if (childCount > 0) {
            const error = new Error('Cannot delete a version with other versions depending on it. Pass chain=true to delete the entire history, or delete descendant versions first.');
            error.statusCode = 400;
            throw error;
        }

        await prisma.analysis.delete({ where: { id: analysisId } });
        await invalidateProjectMembersCaches(analysis.projectId, userId);
        return { deletedCount: 1, mode: 'leaf' };
    }

    // Chain delete: the whole rootId lineage in one shot.
    const rootId = analysis.rootId || analysis.id;
    const chainScope = analysis.projectId
        ? { projectId: analysis.projectId, OR: [{ id: rootId }, { rootId }] }
        : { userId, OR: [{ id: rootId }, { rootId }] };
    const chainAnalyses = await prisma.analysis.findMany({
        where: chainScope,
        select: { id: true, isFinalized: true }
    });

    if (chainAnalyses.some(a => a.isFinalized)) {
        const error = new Error('Cannot delete this history — one or more versions have been finalized into reusable knowledge chunks.');
        error.statusCode = 409;
        throw error;
    }

    const { count } = await prisma.analysis.deleteMany({
        where: chainScope
    });
    await invalidateProjectMembersCaches(analysis.projectId, userId);
    return { deletedCount: count, mode: 'chain' };
};

export const getLatestAnalysisByProjectId = async (projectId) => {
    return await prisma.analysis.findFirst({
        where: { projectId },
        orderBy: { version: 'desc' }
    });
};
