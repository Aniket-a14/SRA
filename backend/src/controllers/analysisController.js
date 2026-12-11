import { assertSuiteGenerationAllowed } from '../services/suiteService.js';
import { getUserAnalyses, getAnalysisById, getAnalysisHistory, deleteAnalysis as deleteAnalysisService, createDraftAnalysis } from '../services/analysisService.js';
import { processChat, processChatStream } from '../services/chatService.js';
import { addAnalysisJob, enqueueGraphExtraction, getJobStatus, resumeAnalysisJob } from '../services/queueService.js';
import { surgicalRefine } from '../services/surgicalRefineService.js';
import { compareAnalyses } from '../services/diffService.js';
import { lintRequirements, checkAlignment } from '../services/qualityService.js';
import { toLayer3Status } from '../utils/layer3Status.js';
import { validateRequirements, autoFixRequirements } from '../services/validationService.js';
import { repairDiagram as aiRepairDiagram } from '../services/aiService.js';
import * as embeddingSvc from '../services/knowledge/embeddingService.js';
import { embeddingOwnerId } from '../services/knowledge/embeddings/owner.js';
import { decideContribution } from '../services/sharedKnowledgeService.js';
import { findReuseCandidate } from '../services/knowledge/reuseService.js';
import { assertWithinQuota } from '../services/quotaService.js';
import { expandFeatureContent } from '../services/featureService.js';
import { compileLatexToPdf } from '../services/pdfExportService.js';
import prisma from '../config/prisma.js';
import crypto from 'crypto';
import { successResponse } from '../utils/response.js';
import logger from '../config/logger.js';
import { createNextVersion } from '../services/versioning.js';
import { resolveProviderForUser, asAiSettings } from '../services/providers/providerKeyService.js';
import { sanitizeError } from '../utils/errorSanitizer.js';
import { ErrorCodes } from '../utils/errorCodes.js';
import { createSSEStream } from '../utils/sseWriter.js';
import { ensureProjectExists } from '../services/projectService.js';
import { isValidFormatId, resolveFormatSpec } from '../formats/index.js';
import { resolveEffectiveFormatSpec } from '../services/templateService.js';
import { buildContractsForAnalysis, ALLOWED_CONTRACT_TYPES } from '../services/codegen/index.js';
import {
    getBaselineForAnalysis,
    submitBaselineForReview,
    reviewBaseline,
    assertBaselineEditableInPlace,
    syncNormalizedRequirementLinks,
    upsertRequirementLinksForAnalysis
} from '../services/baselineService.js';
import { analyzeChangeImpact } from '../services/impactService.js';
import { ingestBriefArtifact } from '../services/ingestService.js';
import { importExistingSrs, importMergeAnalysis, evolveAnalysis } from '../services/srsImportService.js';
import { openSampleDocument } from '../services/sampleDocumentService.js';
import {
    analysisAccessWhere,
    assertAnalysisAccess,
    assertAnalysisCapability,
    assertOrgCapability,
    assertProjectAccess,
    assertTeamAccess,
    invalidateProjectMembersCaches
} from '../utils/ownership.js';
import { normalizeScore } from '../services/pipeline/reflectionStage.js';
import { getEmbeddingModel } from '../config/models.js';
import { publishRoomEvent, resetCollabEpochTx } from '../services/collabService.js';

async function requireAnalysisRole(id, userId, minRole) {
    if (typeof prisma.analysis?.findUnique === 'function') {
        const { analysis } = await assertAnalysisAccess(id, userId, minRole);
        return analysis;
    }
    const analysis = await getAnalysisById(userId, id);
    if (!analysis) {
        const error = new Error('Analysis not found');
        error.statusCode = 404;
        throw error;
    }
    return analysis;
}

async function requireAnalysisFinalizeAccess(id, userId) {
    if (typeof prisma.analysis?.findUnique === 'function' && typeof assertAnalysisCapability === 'function') {
        const { analysis } = await assertAnalysisCapability(id, userId, 'canFinalize');
        return analysis;
    }
    return await requireAnalysisRole(id, userId, 'OWNER');
}

/** The analysis's prompt settings, scoped to the organization its project belongs to now. */
const providerSettingsFor = (analysis) => {
    const settings = analysis?.metadata?.promptSettings;
    const organizationId = analysis?.project?.organizationId || analysis?.project?.team?.organizationId;
    return organizationId ? { ...settings, organizationId } : settings;
};

/**
 * The organization counterpart of `ensureProjectExists`: organization work started without a
 * project gets one inside the organization, never a personal project colleagues cannot see.
 * The caller has already checked `canCreateDocuments`.
 */
async function ensureOrgProject(userId, organizationId, srsData, text) {
    const title = srsData?.details?.projectName?.content?.trim()
        || (srsData?.details?.fullDescription?.content || text || '').split('\n')[0].slice(0, 50).trim();
    const name = title.length >= 3 ? title : `Project ${new Date().toLocaleDateString()}`;
    const existing = await prisma.project.findFirst({ where: { organizationId, teamId: null, name } });
    if (existing) return existing.id;
    const created = await prisma.project.create({
        data: { name, description: 'Auto-created from analysis', userId, organizationId }
    });
    await invalidateProjectMembersCaches(created.id, userId);
    return created.id;
}

export const analyze = async (req, res, next) => {
    try {
        let { text, srsData, validationResult } = req.body;

        let projectName = "Project";
        const effectiveTemplateId = req.body.templateId || req.body.settings?.templateId || null;
        let effectiveOrgId = req.body.organizationId || null;

        if (effectiveOrgId) {
            await assertOrgCapability(effectiveOrgId, req.user.userId, 'canCreateDocuments');
        }

        // A suite is bound to one project: writing into a slot needs access to that project,
        // and nothing from another project or organization may override the slot.
        let suiteRow = null;
        if (req.body.suiteId && typeof prisma.analysisSuite?.findUnique === 'function') {
            suiteRow = await prisma.analysisSuite.findUnique({
                where: { id: req.body.suiteId },
                select: { id: true, organizationId: true, projectId: true, teamId: true, createdById: true }
            });
            const hiddenOrphan = suiteRow && !suiteRow.organizationId && !suiteRow.projectId && !suiteRow.teamId
                && suiteRow.createdById !== req.user.userId;
            if (!suiteRow || hiddenOrphan) {
                const err = new Error('Document suite not found');
                err.statusCode = 404;
                return next(err);
            }
            if (suiteRow.organizationId) {
                await assertOrgCapability(suiteRow.organizationId, req.user.userId, 'canCreateDocuments');
            }
            // Writing into a suite is suite generation: the same paid-plan rule as the suite routes.
            await assertSuiteGenerationAllowed(req.user.userId, suiteRow);
            if (suiteRow.projectId) {
                await assertProjectAccess(suiteRow.projectId, req.user.userId, 'EDITOR');
                if (req.body.projectId && req.body.projectId !== suiteRow.projectId) {
                    const err = new Error('A suite document must be created in the suite\'s own project');
                    err.statusCode = 403;
                    return next(err);
                }
            } else if (suiteRow.teamId) {
                await assertTeamAccess(suiteRow.teamId, req.user.userId, 'EDITOR');
            }
        }
        const requestedProjectId = req.body.projectId || suiteRow?.projectId || null;

        if (req.body.teamId) {
            await assertTeamAccess(req.body.teamId, req.user.userId, 'EDITOR');
            if (typeof prisma.team?.findUnique === 'function') {
                const teamRow = await prisma.team.findUnique({ where: { id: req.body.teamId }, select: { id: true, organizationId: true } });
                if (effectiveOrgId && (!teamRow || teamRow.organizationId !== effectiveOrgId)) {
                    const err = new Error('Selected team does not belong to the target organization');
                    err.statusCode = 403;
                    return next(err);
                }
                // A new project in an organization's team is organization work.
                if (!requestedProjectId) effectiveOrgId ||= teamRow?.organizationId || null;
            }
        }
        if (requestedProjectId && typeof prisma.project?.findUnique === 'function') {
            const resolvedProj = await assertProjectAccess(requestedProjectId, req.user.userId, 'EDITOR');
            const projOrgId = resolvedProj?.project?.organizationId || resolvedProj?.project?.team?.organizationId || null;
            if (effectiveOrgId && projOrgId !== effectiveOrgId) {
                const err = new Error('Selected project does not belong to the target organization');
                err.statusCode = 403;
                return next(err);
            }
            if (!effectiveOrgId && projOrgId) {
                effectiveOrgId = projOrgId;
            }
        }
        if (suiteRow?.organizationId) {
            if (!requestedProjectId) effectiveOrgId ||= suiteRow.organizationId;
            if (effectiveOrgId !== suiteRow.organizationId) {
                const err = new Error('Selected suite does not belong to the target organization');
                err.statusCode = 403;
                return next(err);
            }
        }

        // The organization's default template or format applies only when the request chose none.
        let orgDefaultFormat = null;
        let orgDefaultTemplate = null;
        if (effectiveOrgId && !req.body.settings?.format && !effectiveTemplateId && !req.body.settings?.formatSpecSnapshot) {
            const org = await prisma.organization?.findUnique?.({ where: { id: effectiveOrgId }, select: { policies: true } });
            if (org?.policies?.defaultTemplateId) {
                try {
                    orgDefaultTemplate = await resolveEffectiveFormatSpec({
                        templateId: org.policies.defaultTemplateId,
                        userId: req.user.userId
                    });
                } catch {
                    orgDefaultTemplate = null;
                }
            }
            if (!orgDefaultTemplate) {
                const candidate = org?.policies?.defaultFormatId;
                if (candidate && isValidFormatId(candidate)) orgDefaultFormat = candidate;
            }
        }

        const resolvedTemplate = (effectiveTemplateId || req.body.settings?.formatSpecSnapshot)
            ? await resolveEffectiveFormatSpec({
                formatId: req.body.settings?.format,
                templateId: effectiveTemplateId,
                formatSpecSnapshot: req.body.settings?.formatSpecSnapshot,
                userId: req.user.userId
            })
            : orgDefaultTemplate;
        const extraSettings = {
            ...(orgDefaultFormat ? { format: orgDefaultFormat } : {}),
            ...(resolvedTemplate ? {
                format: resolvedTemplate.spec.id,
                templateId: resolvedTemplate.templateId || undefined,
                templateVersion: resolvedTemplate.templateVersion,
                documentCategory: req.body.documentCategory || resolvedTemplate.documentCategory,
                formatSpecSnapshot: resolvedTemplate.isCustom || resolvedTemplate.templateId ? resolvedTemplate.spec : undefined
            } : {}),
            ...(effectiveOrgId ? { organizationId: effectiveOrgId } : {}),
            ...(req.body.suiteId ? { suiteId: req.body.suiteId } : {}),
            ...(req.body.suiteSlotKey ? { suiteSlotKey: req.body.suiteSlotKey } : {})
        };
        const resolvedSettings = Object.keys(extraSettings).length > 0
            ? { ...(req.body.settings || {}), ...extraSettings }
            : req.body.settings;

        // LAYER 3 INTEGRATION: Unified Input Handling
        if (srsData) {
            // LAYER 1: Draft / Validation Mode
            if (req.body.draft) {
                // Save the project association with the draft, not only after the worker has
                // finished. The review screen promotes this same row into the queued run, so
                // resolving it here makes new analyses visible under Projects immediately and
                // gives the worker a stable projectId to reuse instead of creating a duplicate.
                const draftProjectId = (!requestedProjectId && effectiveOrgId && !req.body.teamId)
                    ? await ensureOrgProject(req.user.userId, effectiveOrgId, srsData, text)
                    : await ensureProjectExists(
                        req.user.userId,
                        requestedProjectId || req.body.projectId,
                        srsData,
                        text,
                        ...(req.body.teamId !== undefined ? [req.body.teamId] : [])
                    );
                const hasDraftOrgMeta = Boolean(
                    effectiveOrgId
                    || resolvedTemplate?.templateId
                    || req.body.documentCategory
                    || resolvedSettings?.documentCategory
                    || req.body.suiteId
                    || req.body.suiteSlotKey
                );
                const newAnalysis = await createDraftAnalysis(
                    req.user.userId,
                    srsData,
                    draftProjectId,
                    resolvedSettings,
                    ...(hasDraftOrgMeta ? [{
                        templateId: resolvedTemplate?.templateId || null,
                        templateVersion: resolvedTemplate?.templateVersion || 1,
                        documentCategory: resolvedSettings?.documentCategory || req.body.documentCategory || null,
                        suiteId: req.body.suiteId || null,
                        suiteSlotKey: req.body.suiteSlotKey || null
                    }] : [])
                );
                if (Array.isArray(req.body.artifactIds) && req.body.artifactIds.length > 0 && typeof prisma.analysisSourceArtifact?.updateMany === 'function') {
                    await prisma.analysisSourceArtifact.updateMany({
                        where: { id: { in: req.body.artifactIds }, userId: req.user.userId },
                        data: { analysisId: newAnalysis.id }
                    }).catch(() => {});
                }
                await invalidateProjectMembersCaches(draftProjectId, req.user.userId);

                return successResponse(res, {
                    id: newAnalysis.id,
                    projectId: newAnalysis.projectId,
                    status: "draft"
                }, "Draft created successfully");
            }

            // 1. Validation Logic
            if (validationResult) {
                if (validationResult.validation_status === 'FAIL') {
                    const feasibilityIssue = validationResult.issues?.find(i => i.issue_type === 'NOT_FEASIBLE');
                    const errorMsg = feasibilityIssue ? `Rejection: ${feasibilityIssue.title} - ${feasibilityIssue.description}` : 'Analysis blocked: Input failed validation.';
                    const error = new Error(errorMsg);
                    error.statusCode = 400;
                    error.details = validationResult.issues;
                    throw error;
                }
                if (validationResult.validation_status === 'CLARIFICATION_REQUIRED') {
                    // Layer 2 Pause: Return questions to user
                    return res.status(200).json({
                        status: 'CLARIFICATION_REQUIRED',
                        issues: validationResult.issues,
                        clarification_questions: validationResult.clarification_questions || []
                    });
                }
            }

            // 2. Convert Unified Data to "Text" for Pipeline Compatibility
            // LAYER 2: Tokenization - Encapsulate logic in an array of words
            projectName = srsData.details?.projectName?.content || "Project";
            const fullDesc = srsData.details?.fullDescription?.content || "";

            // Combine and Segregate into Word Array
            const combinedText = `Project: ${projectName}\n\nDescription:\n${fullDesc}`;
            // Regex to split by whitespace but keep the content clean
            const wordArray = combinedText.split(/\s+/).filter(word => word.length > 0);

            text = JSON.stringify(wordArray);
        }

        if (!text || typeof text !== 'string') {
            const error = new Error('Text input is required and must be a string');
            error.statusCode = 400;
            throw error;
        }

        if (text.length > 50000) { // Increased limit for JSON payloads
            const error = new Error('Text input exceeds maximum limit of 50,000 characters');
            error.statusCode = 400;
            throw error;
        }

        // Basic Sanitization
        const sanitizedText = text.trim();
        if (sanitizedText.length === 0) {
            const error = new Error('Text input cannot be empty or whitespace only');
            error.statusCode = 400;
            throw error;
        }

        // OFFLOAD TO QUEUE (QStash)
        // Note: For 'draft' (Layer 1) we do sync return above.
        // For actual analysis (Layer 2+), we usually queue it because Layer 3/4 AI is slow.
        // But if optimization found, we skip queue.

        // Quota gate BEFORE hybrid embedding calls so throttled callers cannot burn
        // shared embedding quota on findReuseCandidate.
        await assertWithinQuota(req.user.userId);

        // LAYER 5: Reuse Strategy (Vector Search) — Non-blocking
        let reuseMetadata = { found: false };
        try {
            reuseMetadata = await findReuseCandidate(sanitizedText, req.user.userId, { organizationId: effectiveOrgId });
        } catch (reuseErr) {
            logger.warn({ msg: "[Reuse] Search failed (non-fatal), proceeding without reuse", error: reuseErr.message });
        }

        let targetProjectId = requestedProjectId || req.body.projectId;
        if (!requestedProjectId && req.body.teamId) {
            targetProjectId = await ensureProjectExists(req.user.userId, null, srsData, sanitizedText, req.body.teamId);
        } else if (!requestedProjectId && effectiveOrgId) {
            targetProjectId = await ensureOrgProject(req.user.userId, effectiveOrgId, srsData, sanitizedText);
        }

        const job = await addAnalysisJob(req.user.userId, sanitizedText, targetProjectId, {
            ...resolvedSettings,
            projectName, // Force extraction/propagation
            reuseMetadata // Pass tiered reuse info to worker
        }, req.body.parentId, req.body.rootId, { traceId: req.id });

        if (Array.isArray(req.body.artifactIds) && req.body.artifactIds.length > 0 && job?.id && typeof prisma.analysisSourceArtifact?.updateMany === 'function') {
            await prisma.analysisSourceArtifact.updateMany({
                where: { id: { in: req.body.artifactIds }, userId: req.user.userId },
                data: { analysisId: job.id }
            }).catch(() => {});
        }

        // Auto-delete Draft if converting - DEFERRED to Worker Service (performAnalysis)
        // We only delete the draft if the analysis SUCCEEDS.

        return successResponse(res, {
            jobId: job.id,
            id: job.id, // Fix: Frontend expects 'id'
            status: job.status === 'FAILED' ? 'failed' : "queued",
            reuseFound: reuseMetadata.found,
            reuseType: reuseMetadata.type
        }, job.status === 'FAILED' ? "Analysis could not be queued" : "Analysis queued", 202);
    } catch (error) {
        next(error);
    }
};

export const checkJobStatus = async (req, res, next) => {
    try {
        const { id } = req.params;
        const status = await getJobStatus(id, req.user.userId);
        return successResponse(res, status);
    } catch (error) {
        next(error);
    }
};

export const getHistory = async (req, res, next) => {
    try {
        const teamId = typeof req.query?.teamId === 'string' && req.query.teamId.trim()
            ? req.query.teamId.trim()
            : null;
        const history = await getUserAnalyses(req.user.userId, teamId ? { teamId } : {});
        const projectId = typeof req.query?.projectId === 'string' && req.query.projectId.trim()
            ? req.query.projectId.trim()
            : null;
        return successResponse(res, projectId ? history.filter((item) => item.projectId === projectId) : history);
    } catch (error) {
        next(error);
    }
};

export const deleteAnalysis = async (req, res, next) => {
    try {
        const { id } = req.params;
        const chain = req.query.chain === 'true';

        const result = await deleteAnalysisService(req.user.userId, id, { chain });
        return successResponse(res, result, 'Analysis deleted');
    } catch (error) {
        next(error);
    }
};

/**
 * Resume a FAILED analysis from its last checkpoint (POST /:id/resume). Re-dispatches the
 * same analysisId to the worker; the pipeline reuses the checkpointed stages instead of
 * restarting from the Product Owner agent.
 */
export const resumeAnalysis = async (req, res, next) => {
    try {
        const { id } = req.params;
        // An optional model switch: the usual reason a run died is that the selected model
        // ran out of daily quota, and the checkpoint is provider-agnostic.
        const { modelProvider, modelName } = req.body || {};
        const result = await resumeAnalysisJob(req.user.userId, id, { modelProvider, modelName, traceId: req.id });
        return successResponse(res, result, 'Analysis resuming');
    } catch (error) {
        next(error);
    }
};

export const getHistoryForRoot = async (req, res, next) => {
    try {
        const { rootId } = req.params;
        const history = await getAnalysisHistory(req.user.userId, rootId);
        return successResponse(res, history);
    } catch (error) {
        next(error);
    }
};

export const performComparison = async (req, res, next) => {
    try {
        const { id1, id2 } = req.params;

        // Fetch both to ensure ownership
        const [v1, v2] = await Promise.all([
            getAnalysisById(req.user.userId, id1),
            getAnalysisById(req.user.userId, id2)
        ]);

        if (!v1 || !v2) {
            const error = new Error('One or both analyses not found or unauthorized');
            error.statusCode = 404;
            throw error;
        }

        const diff = compareAnalyses(v1, v2);
        return successResponse(res, diff);
    } catch (error) {
        next(error);
    }
};

export const getAnalysis = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { mode, view } = req.query;
        const isCompact = view === 'compact';

        logger.info(`[getAnalysis] Fetching analysis ID: ${id} (Mode: ${mode || 'full'}, View: ${view || 'default'})`);

        if (mode === 'sync') {
            logger.info(`[getAnalysis] Sync Mode: Fetching optimized metadata`);
        }
        // STANDARD PATH
        const analysis = await getAnalysisById(req.user.userId, id);

        if (!analysis) {
            const error = new Error('Analysis not found');
            error.statusCode = 404;
            throw error;
        }

        const payload = {
            ...analysis.resultJson,
            id: analysis.id,
            title: analysis.title,
            status: analysis.status,
            resultQuality: analysis.resultQuality,
            qualityGateStatus: analysis.qualityGateStatus,
            needsWorkReasons: analysis.needsWorkReasons,
            version: analysis.version,
            projectId: analysis.projectId,
            rootId: analysis.rootId,
            parentId: analysis.parentId,
            isFinalized: analysis.isFinalized,
            myRole: analysis.myRole,
            capabilities: analysis.capabilities,
            metadata: analysis.metadata,
            createdAt: analysis.createdAt,
            updatedAt: analysis.updatedAt,
            inputText: mode === 'sync' ? undefined : analysis.inputText,
            ...(isCompact && analysis.status === 'COMPLETED' ? {} : { resultJson: analysis.resultJson })
        };

        return successResponse(res, payload);
    } catch (error) {
        logger.error({ msg: `[getAnalysis] Error`, error: error.message });
        next(error);
    }
};

export const updateAnalysis = async (req, res, next) => {
    try {
        const { id } = req.params;
        // `inPlace` and `skipAlignment` steer *how* this update is applied; they are not
        // part of the document. Left in the rest object they were merged straight into
        // resultJson, so every in-place save (the web editor's, and `sra push`'s) wrote two
        // stray control flags into the stored SRS and they persisted from then on.
        const { metadata, inPlace, skipAlignment, expectedVersion, expectedContentRevision, ...resultUpdates } = req.body;

        // 1. Fetch existing analysis (requires EDITOR+ on project-backed analyses)
        const currentAnalysis = await requireAnalysisRole(id, req.user.userId, 'EDITOR');

        if (expectedVersion !== undefined && currentAnalysis.version !== expectedVersion) {
            const error = new Error(
                `Version conflict: expected v${expectedVersion}, current is v${currentAnalysis.version}. Refresh or re-sync before saving.`
            );
            error.statusCode = 409;
            error.code = 'VERSION_CONFLICT';
            throw error;
        }

        if (currentAnalysis.isFinalized) {
            const error = new Error('Finalized analyses cannot be edited');
            error.statusCode = 409;
            error.code = 'ANALYSIS_FINALIZED';
            throw error;
        }

        const hasContentChanges = Object.keys(resultUpdates).length > 0;

        // 2. Determine merge logic
        const existingMetadata = (currentAnalysis.metadata && typeof currentAnalysis.metadata === 'object' && !Array.isArray(currentAnalysis.metadata))
            ? currentAnalysis.metadata
            : {};
        const newMetadata = metadata ? { ...existingMetadata, ...metadata } : existingMetadata;

        // metadata.status here is the draft/validation sub-state (DRAFT/VALIDATING/
        // VALIDATED/NEEDS_FIX), distinct from currentAnalysis.status (the pipeline
        // lifecycle column, which stays 'DRAFT' for the whole pre-pipeline flow) —
        // only the literal pre-validation DRAFT sub-state should stay in-place-editable.
        const isDraft = newMetadata.status === 'DRAFT';
        const applyInPlace = inPlace || isDraft;

        const assertExpectedCollabRevisionTx = async (tx) => {
            if (expectedContentRevision === undefined || typeof tx?.analysisCollabDoc?.findUnique !== 'function') {
                return;
            }
            if (typeof tx.$queryRaw === 'function') {
                const rows = await tx.$queryRaw`
                    SELECT id, "isFinalized" FROM "Analysis" WHERE id = ${id} FOR UPDATE
                `;
                if (rows?.[0]?.isFinalized) {
                    const error = new Error('Finalized analyses cannot be edited');
                    error.statusCode = 409;
                    error.code = 'ANALYSIS_FINALIZED';
                    throw error;
                }
            }
            const collabState = await tx.analysisCollabDoc.findUnique({
                where: { analysisId: id },
                select: { contentRevision: true }
            });
            const actualRevision = collabState?.contentRevision ?? 0;
            if (actualRevision !== expectedContentRevision) {
                const error = new Error(
                    `Collaborative content conflict: expected rev ${expectedContentRevision}, current is rev ${actualRevision}.`
                );
                error.statusCode = 409;
                error.code = 'REVISION_CONFLICT';
                throw error;
            }
        };

        if (applyInPlace) {
            const useTx = typeof prisma.$transaction === 'function'
                && (typeof prisma.analysisBaseline?.findUnique === 'function'
                    || typeof prisma.analysisCollabDoc?.findUnique === 'function'
                    || typeof prisma.$queryRaw === 'function');
            const applyInPlaceWrite = async (tx, lockedRow) => {
                if (hasContentChanges) {
                    await assertBaselineEditableInPlace(id, tx);
                }
                const baseResult = lockedRow?.resultJson ?? currentAnalysis.resultJson;
                let mergedCustom = baseResult?.customSections;
                if (resultUpdates.customSections && typeof resultUpdates.customSections === 'object') {
                    const baseSpec = resolveFormatSpec({
                        formatId: baseResult?.formatId,
                        formatSpecSnapshot: baseResult?.formatSpecSnapshot
                    });
                    const allowedCustomIds = new Set((baseSpec.sections || []).map((s) => s.id));
                    mergedCustom = { ...(baseResult?.customSections || {}) };
                    for (const [secKey, secVal] of Object.entries(resultUpdates.customSections)) {
                        if (allowedCustomIds.has(secKey)) mergedCustom[secKey] = secVal;
                    }
                }
                const nextResult = hasContentChanges
                    ? {
                        ...baseResult,
                        ...resultUpdates,
                        ...(mergedCustom !== undefined ? { customSections: mergedCustom } : {})
                    }
                    : baseResult;
                const row = await tx.analysis.update({
                    where: { id },
                    data: {
                        metadata: newMetadata,
                        ...(hasContentChanges ? { resultJson: nextResult } : {})
                    }
                });
                if (hasContentChanges && typeof tx?.analysisCollabDoc?.findUnique === 'function') {
                    resetCollab = await resetCollabEpochTx(tx, id, nextResult, req.user.userId);
                }
                if (metadata?.cliTraceability) {
                    await syncNormalizedRequirementLinks({
                        analysisId: id,
                        projectId: currentAnalysis.projectId,
                        traceability: newMetadata.cliTraceability,
                        client: tx
                    });
                }
                return row;
            };

            let resetCollab = null;
            const updated = await (useTx
                ? prisma.$transaction(async (tx) => {
                    if (typeof tx.$queryRaw === 'function') {
                        await tx.$queryRaw`SELECT id FROM "Analysis" WHERE id = ${id} FOR UPDATE`;
                    }
                    await assertExpectedCollabRevisionTx(tx);
                    const lockedRow = typeof tx.analysis?.findUnique === 'function'
                        ? await tx.analysis.findUnique({ where: { id }, select: { resultJson: true, isFinalized: true } })
                        : null;
                    if (lockedRow?.isFinalized) {
                        const error = new Error('Finalized analyses cannot be edited');
                        error.statusCode = 409;
                        error.code = 'ANALYSIS_FINALIZED';
                        throw error;
                    }
                    return applyInPlaceWrite(tx, lockedRow);
                })
                : applyInPlaceWrite(prisma, currentAnalysis));
            await invalidateProjectMembersCaches(currentAnalysis.projectId, req.user.userId);
            if (resetCollab) {
                await publishRoomEvent(id, {
                    type: 'epoch_reset',
                    docEpoch: resetCollab.docEpoch,
                    contentRevision: resetCollab.contentRevision,
                    actorId: req.user.userId
                });
            }
            return successResponse(res, {
                ...updated.resultJson,
                id: updated.id,
                metadata: updated.metadata,
                version: updated.version,
                ...(resetCollab ? { docEpoch: resetCollab.docEpoch, contentRevision: resetCollab.contentRevision } : {})
            });
        }

        // 3. Versioning Path (Layer 4+ refinements)
        const newResultJson = {
            ...currentAnalysis.resultJson,
            ...resultUpdates
        };

        const docSpec = resolveFormatSpec({
            formatId: newResultJson.formatId,
            formatSpecSnapshot: newResultJson.formatSpecSnapshot
        });
        if (resultUpdates.customSections && typeof resultUpdates.customSections === 'object') {
            const allowedCustomIds = new Set((docSpec.sections || []).map((s) => s.id));
            const filteredCustom = {};
            for (const [secKey, secVal] of Object.entries(resultUpdates.customSections)) {
                if (allowedCustomIds.has(secKey)) {
                    filteredCustom[secKey] = secVal;
                }
            }
            newResultJson.customSections = {
                ...(currentAnalysis.resultJson?.customSections || {}),
                ...filteredCustom
            };
        }
        const qualityAudit = docSpec.legacyPipeline
            ? lintRequirements({ ...newResultJson })
            : (currentAnalysis.resultJson?.qualityAudit || { score: 0, issues: [] });
        newResultJson.qualityAudit = qualityAudit;

        // LAYER 3: Alignment Check
        // Prepare inputs from preserved context (Layer 1 Intent) + Metadata (Layer 2 Context)
        const layer1Intent = {
            projectName: currentAnalysis.metadata?.draftData?.details?.projectName?.content || currentAnalysis.title,
            rawText: currentAnalysis.inputText
        };
        // Assuming Layer 2 context is stored in metadata or inferred
        const layer2Context = {
            domain: currentAnalysis.metadata?.heuristicSignature?.domainTag || "Unknown",
            purpose: currentAnalysis.resultJson?.introduction?.purpose || "Unknown"
        };

        if (skipAlignment) {
            // A skipped check carries the previous verdict forward but never invents one.
            newResultJson.layer3Status = currentAnalysis.resultJson?.layer3Status || toLayer3Status(null);
        } else {
            try {
                // Only run expensive AI check if standard quality passes or logic dictates
                // Running parallel to Diff Service
                const alignmentResult = await checkAlignment(
                    layer1Intent,
                    layer2Context,
                    newResultJson,
                    await resolveProviderForUser(req.user.userId, providerSettingsFor(currentAnalysis))
                );

                newResultJson.layer3Status = toLayer3Status(alignmentResult);
                if (newResultJson.layer3Status === 'MISMATCH') {
                    // Attach mismatches so the client can show what deviated. Passed back with
                    // the flag rather than rejecting the update, which suits the regenerate flow.
                    newResultJson.alignmentResult = alignmentResult;
                }
            } catch (l3Err) {
                logger.warn({ err: l3Err }, "Layer 3 Check Failed (Skipping Block)");
                // Never inherit the previous version's verdict for a check that did not run.
                newResultJson.layer3Status = toLayer3Status(null);
            }
        }

        // Run Diff
        const diff = compareAnalyses(currentAnalysis, { inputText: currentAnalysis.inputText, resultJson: newResultJson });
        newResultJson.diff = diff;

        // Create NEW Analysis Version (re-checking expectedContentRevision under row lock)
        const rootId = currentAnalysis.rootId || currentAnalysis.id;
        const newAnalysis = await prisma.$transaction(async (tx) => {
            await assertExpectedCollabRevisionTx(tx);
            const created = await createNextVersion(tx, rootId, (nextVersion) => ({
                userId: req.user.userId,
                inputText: currentAnalysis.inputText,
                resultJson: newResultJson,
                version: nextVersion,
                title: currentAnalysis.title || `Version ${nextVersion}`,
                rootId: rootId,
                parentId: currentAnalysis.id,
                projectId: currentAnalysis.projectId,
                templateId: currentAnalysis.templateId || null,
                templateVersion: currentAnalysis.templateVersion || 1,
                documentCategory: currentAnalysis.documentCategory || null,
                suiteId: currentAnalysis.suiteId || null,
                suiteSlotKey: currentAnalysis.suiteSlotKey || null,
                metadata: newMetadata
            }));
            if (newMetadata.cliTraceability) {
                await syncNormalizedRequirementLinks({
                    analysisId: created.id,
                    projectId: currentAnalysis.projectId,
                    traceability: newMetadata.cliTraceability,
                    client: tx
                });
            }
            return created;
        });
        await invalidateProjectMembersCaches(currentAnalysis.projectId, req.user.userId);
        await publishRoomEvent(id, {
            type: 'head_changed',
            analysisId: id,
            newAnalysisId: newAnalysis.id,
            actorId: req.user.userId
        });

        return successResponse(res, {
            ...newAnalysis.resultJson,
            id: newAnalysis.id,
            title: newAnalysis.title,
            version: newAnalysis.version,
            createdAt: newAnalysis.createdAt,
            metadata: newAnalysis.metadata
        });

    } catch (error) {
        next(error);
    }
};

export const chat = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { message, clientMessageId } = req.body;

        if (!message) throw new Error("Message is required");

        const response = await processChat(req.user.userId, id, message, clientMessageId);
        return successResponse(res, response);
    } catch (error) {
        next(error);
    }
};

export const chatStream = async (req, res, next) => {
    const { id } = req.params;
    const { message, clientMessageId } = req.body;

    if (!message) {
        const error = new Error('Message is required');
        error.statusCode = 400;
        return next(error);
    }

    // Ownership/RBAC check BEFORE committing to a 200 streaming response — a
    // 403/404 needs to come back as a normal JSON error, not a mid-stream error frame.
    try {
        await requireAnalysisRole(id, req.user.userId, 'EDITOR');
    } catch (error) {
        return next(error);
    }

    const sse = createSSEStream(res, req);

    try {
        const result = await processChatStream(req.user.userId, id, message, clientMessageId, async (chunk) => {
            await sse.writeEvent({ type: 'chunk', text: chunk });
        });
        await sse.writeEvent({ type: 'done', newAnalysisId: result?.newAnalysisId });
    } catch (error) {
        // Raw provider error text isn't logged here — some SDKs echo a masked-but-present
        // key fragment into their error message on an auth failure, and pino's redaction
        // only scrubs known field paths, not substrings inside free text (see logger.js).
        const sanitized = sanitizeError(error);
        logger.error({ msg: '[chatStream] Failed', code: sanitized.code, statusCode: sanitized.statusCode });
        await sse.writeEvent({ type: 'error', message: sanitized.message });
    } finally {
        sse.close();
    }
};

export const getChatHistory = async (req, res, next) => {
    try {
        const { id } = req.params;
        const analysis = await requireAnalysisRole(id, req.user.userId, 'VIEWER');

        const rootId = analysis.rootId || analysis.id;

        const chainAnalyses = await prisma.analysis.findMany({
            where: {
                AND: [
                    { OR: [{ id: rootId }, { rootId: rootId }] },
                    analysisAccessWhere(req.user.userId)
                ]
            },
            select: { id: true }
        });

        const chainIds = chainAnalyses.map(a => a.id);

        const messages = await prisma.chatMessage.findMany({
            where: { analysisId: { in: chainIds } },
            orderBy: { createdAt: 'asc' }
        });
        return successResponse(res, messages);
    } catch (error) {
        next(error);
    }
};

export const regenerate = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { affectedSections, improvementNotes } = req.body;

        if (!improvementNotes) {
            const error = new Error("Improvement notes are required.");
            error.statusCode = 400;
            throw error;
        }

        // 1. Fetch Current Analysis (requires EDITOR+)
        const currentAnalysis = await requireAnalysisRole(id, req.user.userId, 'EDITOR');

        // 2. Version Check (Hard cap at 8 for sanity)
        if (currentAnalysis.version >= 8) {
            const error = new Error('Maximum version limit reached (8). Please start a new analysis.');
            error.statusCode = 400;
            throw error;
        }

        // 3. Surgical Refinement — single AI call, not full pipeline
        logger.info({ msg: "[Layer 4] Starting surgical refinement", analysisId: id, version: currentAnalysis.version });

        const partialUpdate = await surgicalRefine(
            currentAnalysis.resultJson,
            improvementNotes,
            affectedSections || [],
            await resolveProviderForUser(req.user.userId, providerSettingsFor(currentAnalysis))
        );

        // 4. Merge: Overlay the partial AI output onto the existing SRS
        const mergedResultJson = {
            ...currentAnalysis.resultJson,
            ...partialUpdate,
            layer3Status: toLayer3Status(null) // Mark as unverified after surgical refinement
        };

        // 5. Run lightweight quality lint (no AI call) when using IEEE-830
        const regenSpec = resolveFormatSpec(mergedResultJson);
        const qualityAudit = regenSpec.legacyPipeline
            ? lintRequirements({ ...mergedResultJson })
            : (currentAnalysis.resultJson?.qualityAudit || { score: 0, issues: [] });
        mergedResultJson.qualityAudit = qualityAudit;

        // 6. Diff
        const diff = compareAnalyses(currentAnalysis, { inputText: currentAnalysis.inputText, resultJson: mergedResultJson });
        mergedResultJson.diff = diff;

        // 7. Create new version in transaction
        const rootId = currentAnalysis.rootId || currentAnalysis.id;

        const newAnalysis = await prisma.$transaction(async (tx) => {
            return await createNextVersion(tx, rootId, (nextVersion) => ({
                userId: req.user.userId,
                inputText: currentAnalysis.inputText,
                resultJson: mergedResultJson,
                version: nextVersion,
                title: currentAnalysis.title || `Version ${nextVersion}`,
                status: 'COMPLETED',
                rootId: rootId,
                parentId: currentAnalysis.id,
                projectId: currentAnalysis.projectId,
                templateId: currentAnalysis.templateId || null,
                templateVersion: currentAnalysis.templateVersion || 1,
                documentCategory: currentAnalysis.documentCategory || null,
                suiteId: currentAnalysis.suiteId || null,
                suiteSlotKey: currentAnalysis.suiteSlotKey || null,
                metadata: {
                    ...currentAnalysis.metadata,
                    trigger: 'refinement',
                    source: 'surgical_refine',
                    refinementNotes: improvementNotes,
                    refinedSections: Object.keys(partialUpdate),
                    promptSettings: currentAnalysis.metadata?.promptSettings || {}
                }
            }));
        });

        await invalidateProjectMembersCaches(currentAnalysis.projectId, req.user.userId);
        await publishRoomEvent(id, {
            type: 'head_changed',
            analysisId: id,
            newAnalysisId: newAnalysis.id,
            actorId: req.user.userId
        });
        logger.info({ msg: "[Layer 4] Surgical refinement complete", newId: newAnalysis.id, version: newAnalysis.version, modifiedSections: Object.keys(partialUpdate) });

        return successResponse(res, {
            ...newAnalysis.resultJson,
            id: newAnalysis.id,
            title: newAnalysis.title,
            version: newAnalysis.version,
            createdAt: newAnalysis.createdAt,
            metadata: newAnalysis.metadata
        });

    } catch (error) {
        next(error);
    }
};

export const finalizeAnalysis = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { expectedContentRevision } = req.body || {};

        const analysis = await requireAnalysisFinalizeAccess(id, req.user.userId);
        if (analysis.isFinalized) {
            const error = new Error('Analysis is already finalized');
            error.statusCode = 409;
            error.code = 'ANALYSIS_FINALIZED';
            throw error;
        }
        if (expectedContentRevision !== undefined && typeof prisma.analysisCollabDoc?.findUnique === 'function') {
            const preCheckCollab = await prisma.analysisCollabDoc.findUnique({
                where: { analysisId: id },
                select: { contentRevision: true }
            });
            if (preCheckCollab && preCheckCollab.contentRevision !== expectedContentRevision) {
                const error = new Error(
                    `Document edited concurrently (expected rev ${expectedContentRevision}, actual rev ${preCheckCollab.contentRevision}). Review latest edits before finalizing.`
                );
                error.statusCode = 409;
                error.code = 'REVISION_CONFLICT';
                throw error;
            }
        }

        const analysisOrgId = analysis.project?.organizationId || analysis.project?.team?.organizationId || null;
        // Outside an organization the original author's indexing choice decides where their text goes,
        // not the finalizer's. Editing or regenerating makes a new version owned by the editor, so the
        // author is read from the first version in the chain.
        let authorId = analysis.userId;
        if (analysis.rootId && analysis.rootId !== analysis.id && !analysisOrgId) {
            const root = await prisma.analysis.findUnique({ where: { id: analysis.rootId }, select: { userId: true } });
            authorId = root?.userId || authorId;
        }
        const embeddingUserId = embeddingOwnerId({
            organizationId: analysisOrgId,
            authorId,
            actorId: req.user.userId
        });

        // Whether these chunks join the shared pool: decided once, here, from the original author's
        // plan, switch and workspace. Team and organization work never does.
        const { shared: sharedPool } = await decideContribution({
            authorId,
            actorId: req.user.userId,
            projectId: analysis.projectId || null
        });

        let embeddingVector = [];
        let signatureEmbeddingModel = null;
        try {
            if (process.env.MOCK_AI === 'true') {
                embeddingVector = Array(768).fill(0.1);
                signatureEmbeddingModel = 'bge-base-en-v1.5';
            } else if (typeof embeddingSvc.embedTextWithMeta === 'function') {
                const res = await embeddingSvc.embedTextWithMeta(analysis.inputText.trim(), {
                    userId: embeddingUserId,
                    organizationId: analysisOrgId,
                    purpose: 'chunk_index'
                });
                embeddingVector = res?.vector || [];
                signatureEmbeddingModel = res?.embeddingModel || null;
            } else if (typeof embeddingSvc.embedText === 'function') {
                embeddingVector = await embeddingSvc.embedText(analysis.inputText.trim());
            }
        } catch (e) {
            logger.error({ err: e }, "Embedding generation failed, proceeding with finalization without vector");
        }

        const result = analysis.resultJson || {};
        const reqItemText = (item) => {
            if (typeof item === 'string') return item;
            if (item && typeof item === 'object') {
                return [item.id, item.description, item.rationale, item.fitCriterion, item.verificationMethod]
                    .filter(Boolean)
                    .join(' ');
            }
            return '';
        };

        const normalizeFeatureEntry = (entry, idx) => {
            if (typeof entry === 'string') {
                return {
                    name: entry.slice(0, 80),
                    description: entry,
                    functionalRequirements: [entry]
                };
            }
            if (entry && typeof entry === 'object' && !entry.name && (entry.description || entry.id || entry.fitCriterion || entry.title)) {
                const label = entry.title || entry.id || `Requirement ${idx + 1}`;
                return {
                    ...entry,
                    name: label,
                    description: entry.description || entry.rationale || '',
                    functionalRequirements: Array.isArray(entry.functionalRequirements) && entry.functionalRequirements.length > 0
                        ? entry.functionalRequirements
                        : [entry]
                };
            }
            return entry;
        };

        const rawFeaturesSource = Array.isArray(result.systemFeatures)
            ? result.systemFeatures
            : Array.isArray(result.systemFunctions)
                ? result.systemFunctions
                : Array.isArray(result.functionalRequirements)
                    ? result.functionalRequirements
                    : Array.isArray(result.userStories)
                        ? result.userStories.map((story) => ({
                            name: story.epic || story.action || story.id || 'User Story',
                            description: `As a ${story.role || 'user'}, I want ${story.action || ''}, so that ${story.benefit || ''}`.trim(),
                            functionalRequirements: Array.isArray(story.acceptanceCriteria) ? story.acceptanceCriteria : []
                        }))
                        : [];

        const rawFeatures = rawFeaturesSource
            .map((entry, idx) => normalizeFeatureEntry(entry, idx))
            .filter(Boolean);

        const heuristicSignature = {
            domainTag: (
                result?.introduction?.productScope
                || result?.introduction?.scope
                || result?.purpose?.businessProblem
                || result?.overview?.vision
                || "General"
            ).slice(0, 50),
            featuresTag: rawFeatures.map(f => String(f?.name || 'Feature').slice(0, 30)),
            textHash: crypto.createHash('sha256').update(analysis.inputText.trim()).digest('hex')
        };

        const updatedMetadata = {
            ...(analysis.metadata || {}),
            heuristicSignature: heuristicSignature
        };

        const chunks = [];
        const normalizedAuditPct =
            normalizeScore(result.benchmarks?.qualityAudit?.overallScore, result.benchmarks?.qualityAudit?.scores)
            ?? normalizeScore(result.qualityAudit?.score, result.qualityAudit);
        const overallScore = normalizedAuditPct != null
            ? Math.min(1, Math.max(0, normalizedAuditPct / 100))
            : null;

        const MAX_CHUNK_CHARS = 1600;
        const buildBoundedItemGroups = (items, headerText) => {
            if (!Array.isArray(items) || items.length === 0) return [];
            const groups = [];
            let current = [];
            let currentLen = headerText.length;
            for (const item of items) {
                const text = reqItemText(item);
                if (current.length > 0 && currentLen + text.length + 2 > MAX_CHUNK_CHARS) {
                    groups.push(current);
                    current = [item];
                    currentLen = headerText.length + text.length;
                } else {
                    current.push(item);
                    currentLen += text.length + 2;
                }
            }
            if (current.length > 0) groups.push(current);
            return groups;
        };

        const chunkDefs = [];
        const analysisProjectId = analysis.projectId || null;

        if (rawFeatures.length > 0) {
            rawFeatures.forEach((feature) => {
                const featureTitle = String(feature.name || 'Feature');
                const featureDesc = String(feature.description || '');
                const reqs = Array.isArray(feature.functionalRequirements) ? feature.functionalRequirements : [];
                const header = `Feature: ${featureTitle}\nDescription: ${featureDesc}\nRequirements:\n`;
                const groups = buildBoundedItemGroups(reqs, header);

                if (groups.length === 0) {
                    const chunkText = `Feature: ${featureTitle}\nDescription: ${featureDesc}`.slice(0, MAX_CHUNK_CHARS * 2);
                    const contentStr = JSON.stringify(feature);
                    chunkDefs.push({
                        id: crypto.randomUUID(),
                        type: 'FEATURE',
                        content: feature,
                        hash: crypto.createHash('sha256').update(contentStr).digest('hex'),
                        tags: [featureTitle],
                        projectId: analysisProjectId,
                        sourceAnalysisId: id,
                        chunkText,
                        chunkIndex: 0,
                        qualityScore: overallScore
                    });
                } else {
                    groups.forEach((reqGroup, partIdx) => {
                        const partSuffix = groups.length > 1 ? ` (Part ${partIdx + 1}/${groups.length})` : '';
                        const chunkContent = groups.length > 1
                            ? { ...feature, functionalRequirements: reqGroup, part: `${partIdx + 1}/${groups.length}` }
                            : feature;
                        const contentStr = JSON.stringify(chunkContent);
                        const reqTags = reqGroup.map(r => reqItemText(r).slice(0, 20)).filter(Boolean);
                        const chunkText = `Feature: ${featureTitle}${partSuffix}\nDescription: ${featureDesc}\nRequirements:\n${reqGroup.map(reqItemText).join('\n')}`;
                        chunkDefs.push({
                            id: crypto.randomUUID(),
                            type: 'FEATURE',
                            content: chunkContent,
                            hash: crypto.createHash('sha256').update(contentStr).digest('hex'),
                            tags: [featureTitle, ...reqTags],
                            projectId: analysisProjectId,
                            sourceAnalysisId: id,
                            chunkText,
                            chunkIndex: partIdx,
                            qualityScore: overallScore
                        });
                    });
                }
            });
        }

        const nfrSource = Array.isArray(result.nonFunctionalRequirements)
            ? { GENERAL: result.nonFunctionalRequirements }
            : (result.nonFunctionalRequirements || result.systemAttributes || null);

        if (nfrSource && typeof nfrSource === 'object') {
            for (const [category, reqs] of Object.entries(nfrSource)) {
                if (Array.isArray(reqs) && reqs.length > 0) {
                    const header = `Non-Functional Requirement - ${category}:\n`;
                    const groups = buildBoundedItemGroups(reqs, header);
                    groups.forEach((reqGroup, partIdx) => {
                        const partSuffix = groups.length > 1 ? ` (Part ${partIdx + 1}/${groups.length})` : '';
                        const contentStr = JSON.stringify(reqGroup);
                        chunkDefs.push({
                            id: crypto.randomUUID(),
                            type: `NFR_${category.toUpperCase()}`,
                            content: reqGroup,
                            hash: crypto.createHash('sha256').update(contentStr).digest('hex'),
                            tags: [category],
                            projectId: analysisProjectId,
                            sourceAnalysisId: id,
                            chunkText: `Non-Functional Requirement - ${category}${partSuffix}:\n${reqGroup.map(reqItemText).join('\n')}`,
                            chunkIndex: partIdx,
                            qualityScore: overallScore
                        });
                    });
                }
            }
        }

        let batchEmbeddings = [];
        let activeEmbeddingModel = null;
        if (chunkDefs.length > 0) {
            if (process.env.MOCK_AI === 'true') {
                batchEmbeddings = chunkDefs.map(() => Array(768).fill(0.01));
                activeEmbeddingModel = 'bge-base-en-v1.5';
            } else {
                try {
                    if (typeof embeddingSvc.embedBatchWithMeta === 'function') {
                        const res = await embeddingSvc.embedBatchWithMeta(chunkDefs.map((c) => c.chunkText), {
                            userId: embeddingUserId,
                            organizationId: analysisOrgId,
                            purpose: 'chunk_index'
                        });
                        batchEmbeddings = res?.vectors || [];
                        activeEmbeddingModel = res?.embeddingModel || null;
                    } else if (typeof embeddingSvc.embedBatch === 'function') {
                        activeEmbeddingModel = getEmbeddingModel();
                        batchEmbeddings = await embeddingSvc.embedBatch(chunkDefs.map((c) => c.chunkText));
                    }
                } catch (err) {
                    logger.warn({ err }, '[Finalize] Batch chunk embedding failed, continuing without chunk vectors');
                }
            }
        }

        chunkDefs.forEach((def, idx) => {
            chunks.push({
                id: def.id,
                type: def.type,
                content: def.content,
                chunkText: def.chunkText,
                chunkIndex: def.chunkIndex,
                projectId: def.projectId,
                hash: def.hash,
                tags: def.tags,
                sourceAnalysisId: def.sourceAnalysisId,
                embedding: Array.isArray(batchEmbeddings[idx]) && batchEmbeddings[idx].length > 0 ? batchEmbeddings[idx] : null,
                embeddingModel: Array.isArray(batchEmbeddings[idx]) && batchEmbeddings[idx].length > 0 ? activeEmbeddingModel : null,
                qualityScore: def.qualityScore
            });
        });

        await prisma.$transaction(async (tx) => {
            if (typeof tx.$queryRaw === 'function') {
                const lockedRows = await tx.$queryRaw`
                    SELECT id, "isFinalized" FROM "Analysis" WHERE id = ${id} FOR UPDATE
                `;
                if (lockedRows?.[0]?.isFinalized) {
                    const err = new Error('Analysis is already finalized');
                    err.statusCode = 409;
                    err.code = 'ANALYSIS_FINALIZED';
                    throw err;
                }
            }
            if (expectedContentRevision !== undefined && typeof tx.analysisCollabDoc?.findUnique === 'function') {
                const collabDoc = await tx.analysisCollabDoc.findUnique({
                    where: { analysisId: id },
                    select: { contentRevision: true }
                });
                if (collabDoc && collabDoc.contentRevision !== expectedContentRevision) {
                    const err = new Error(
                        `Document edited concurrently (expected rev ${expectedContentRevision}, actual rev ${collabDoc.contentRevision}).`
                    );
                    err.statusCode = 409;
                    err.code = 'REVISION_CONFLICT';
                    throw err;
                }
            }

            // Retire prior finalized versions in the rootId lineage atomically so historical chunks
            // and graph edges no longer compete with the newly finalized specification version.
            const rootChainId = analysis.rootId || analysis.id;
            const chainRows = typeof tx.analysis?.findMany === 'function'
                ? await tx.analysis.findMany({
                    where: {
                        OR: [{ id: rootChainId }, { rootId: rootChainId }],
                        NOT: { id }
                    },
                    select: { id: true }
                })
                : [];
            const priorAnalysisIds = (chainRows || []).map((r) => r.id).filter(Boolean);
            if (priorAnalysisIds.length > 0) {
                if (typeof tx.knowledgeChunk?.updateMany === 'function') {
                    await tx.knowledgeChunk.updateMany({
                        where: { sourceAnalysisId: { in: priorAnalysisIds }, isActive: true },
                        data: { isActive: false, supersededAt: new Date() }
                    });
                }
                if (typeof tx.graphEdge?.updateMany === 'function') {
                    await tx.graphEdge.updateMany({
                        where: { sourceAnalysisId: { in: priorAnalysisIds }, isActive: true },
                        data: { isActive: false }
                    });
                }
            }

            await tx.analysis.update({
                where: { id },
                data: {
                    isFinalized: true,
                    metadata: updatedMetadata
                }
            });

            if (embeddingVector && embeddingVector.length > 0) {
                const vectorString = `[${embeddingVector.join(',')}]`;
                await tx.$executeRaw`UPDATE "Analysis" SET "vectorSignature" = ${vectorString}::vector, "embeddingModel" = COALESCE(${signatureEmbeddingModel}::text, "embeddingModel") WHERE "id" = ${id}`;
            }

            if (chunks.length > 0) {
                await tx.knowledgeChunk.createMany({
                    data: chunks.map(chunk => ({
                        id: chunk.id,
                        type: chunk.type,
                        content: chunk.content,
                        chunkText: chunk.chunkText,
                        chunkIndex: chunk.chunkIndex,
                        ...(chunk.projectId ? { projectId: chunk.projectId } : {}),
                        ...(chunk.embeddingModel ? { embeddingModel: chunk.embeddingModel } : {}),
                        isActive: true,
                        sharedPool,
                        hash: chunk.hash,
                        tags: chunk.tags,
                        qualityScore: chunk.qualityScore,
                        userId: req.user.userId,
                        sourceAnalysisId: id
                    }))
                });

                const chunksWithVectors = chunks.filter(c => c.embedding && c.embedding.length > 0);
                if (chunksWithVectors.length > 0) {
                    const payload = chunksWithVectors.map(c => ({
                        id: c.id,
                        em: `[${c.embedding.join(',')}]`
                    }));

                    logger.info(`[Layer 5] Executing batch vector update for ${chunksWithVectors.length} chunks`);

                    await tx.$executeRaw`
                        UPDATE "KnowledgeChunk" AS k
                        SET embedding = v.new_embedding::vector
                        FROM (
                            SELECT (val->>'id') AS v_id, (val->>'em') AS new_embedding
                            FROM jsonb_array_elements(${JSON.stringify(payload)}::jsonb) AS val
                        ) AS v
                        WHERE k.id::text = v.v_id::text;
                    `;
                    logger.info("[Layer 5] Batch update successful.");
                }
            }
        }, {
            timeout: 30000
        });

        await invalidateProjectMembersCaches(analysis.projectId, req.user.userId);
        await publishRoomEvent(id, {
            type: 'finalized',
            analysisId: id,
            actorId: req.user.userId
        });

        const hasUnembeddedChunks = chunks.some((c) => !c.embedding || c.embedding.length === 0);
        if (process.env.MOCK_AI !== 'true' && hasUnembeddedChunks) {
            import('../services/queueService.js')
                .then(({ enqueueKnowledgeBackfill }) => (
                    typeof enqueueKnowledgeBackfill === 'function'
                        ? enqueueKnowledgeBackfill({
                            analysisId: id,
                            projectId: analysis.projectId || null,
                            userId: req.user.userId,
                            traceId: req.id
                        })
                        : null
                ))
                .catch((err) => logger.warn({ msg: '[Finalize] Knowledge backfill enqueue failed', analysisId: id, error: err?.message }));
        }

        return successResponse(res, {
            message: "Analysis finalized and saved for reuse",
            id: id,
            chunksStored: chunks.length
        });
    } catch (error) {
        next(error);
    }
};

export const validateAnalysis = async (req, res, next) => {
    try {
        const { id } = req.params;
        const analysis = await requireAnalysisRole(id, req.user.userId, 'EDITOR');

        // This checks a brief before generation and records the verdict as the draft's step.
        // On a document that already exists it would put the page back to "not generated yet".
        const isBrief = ['DRAFT', 'FAILED'].includes(analysis.status)
            || ['DRAFT', 'VALIDATING', 'VALIDATED', 'NEEDS_FIX'].includes(analysis.metadata?.status);
        if (!isBrief) {
            const error = new Error('Only a draft brief can be checked; this specification is already generated.');
            error.statusCode = 409;
            error.code = 'NOT_A_DRAFT';
            throw error;
        }

        const draftData = analysis.metadata?.draftData || {};

        // CALL LAYER 2 AI VALIDATION
        let validationResult;
        try {
            // Transform draftData into format expected by validationService if needed,
            // but validateRequirements handles the raw structure mostly.
            validationResult = await validateRequirements(
                draftData,
                await resolveProviderForUser(req.user.userId, providerSettingsFor(analysis))
            );
        } catch (validationErr) {
            // Raw provider error text isn't logged — see the note in chatStream's catch.
            const sanitized = sanitizeError(validationErr, { providerHint: analysis.metadata?.promptSettings?.modelProvider });
            logger.error({ msg: "AI Validation Failed", code: sanitized.code, statusCode: sanitized.statusCode });
            const friendlyTitle = sanitized.code === ErrorCodes.SERVICE_UNAVAILABLE ? 'AI Service Busy'
                : sanitized.code === ErrorCodes.RATE_LIMIT_EXCEEDED || sanitized.code === ErrorCodes.AI_QUOTA_EXCEEDED ? 'AI Quota Exceeded'
                    : 'AI Validation Service Unavailable';

            validationResult = {
                validation_status: 'SERVICE_ERROR',
                service_error: {
                    title: friendlyTitle,
                    message: sanitized.message
                },
                issues: [],
                clarification_questions: []
            };
        }

        const newStatus = validationResult.validation_status === 'PASS' ? 'VALIDATED'
            : validationResult.validation_status === 'CLARIFICATION_REQUIRED' ? 'VALIDATING'
                : validationResult.validation_status === 'SERVICE_ERROR' ? 'DRAFT'
                    : 'NEEDS_FIX';

        // Update Analysis
        const updatedMetadata = {
            ...analysis.metadata,
            status: newStatus,
            validationResult: validationResult,
            ...(validationResult.validation_status !== 'SERVICE_ERROR' ? { recheckRequired: false } : {})
        };

        const updatedAnalysis = await prisma.analysis.update({
            where: { id },
            data: { metadata: updatedMetadata }
        });

        return successResponse(res, {
            ...updatedAnalysis.resultJson,
            id: updatedAnalysis.id,
            title: updatedAnalysis.title,
            status: updatedAnalysis.status,
            version: updatedAnalysis.version,
            projectId: updatedAnalysis.projectId,
            rootId: updatedAnalysis.rootId,
            parentId: updatedAnalysis.parentId,
            isFinalized: updatedAnalysis.isFinalized,
            metadata: updatedAnalysis.metadata,
            createdAt: updatedAnalysis.createdAt,
            resultJson: updatedAnalysis.resultJson
        });
    } catch (error) {
        next(error);
    }
};

export const expandFeature = async (req, res, next) => {
    try {
        const { name, prompt, settings } = req.body;

        if (!name || !prompt) {
            const error = new Error('Feature name and prompt are required');
            error.statusCode = 400;
            throw error;
        }

        const result = await expandFeatureContent(
            name,
            prompt,
            settings,
            await resolveProviderForUser(req.user.userId, settings)
        );
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

export const repairDiagram = async (req, res, _next) => {
    try {
        const { code, error, settings } = req.body;
        logger.info(`[AnalysisController] Repairing Diagram. Error length: ${error?.length}`);

        if (!code || !error) {
            const err = new Error('Code and error message are required');
            err.statusCode = 400;
            throw err;
        }

        const repairedCode = await aiRepairDiagram(
            code,
            error,
            { ...(settings || {}), ...asAiSettings(await resolveProviderForUser(req.user.userId, settings)) },
            req.body.syntaxExplanation || ""
        );
        return successResponse(res, { code: repairedCode });
    } catch (error) {
        // Raw provider error text isn't logged — see the note in chatStream's catch.
        const sanitized = sanitizeError(error, { providerHint: req.body?.settings?.modelProvider });
        logger.error({ msg: '[repairDiagram] Failed', code: sanitized.code, statusCode: sanitized.statusCode });
        return res.status(sanitized.statusCode).json({
            success: false,
            message: sanitized.message,
            error: sanitized.message
        });
    }
};

export const autoFixValidationIssue = async (req, res, next) => {
    try {
        const { id } = req.params;
        const { issueId } = req.body;

        if (!issueId) {
            const error = new Error('Issue ID is required');
            error.statusCode = 400;
            throw error;
        }

        const analysis = await requireAnalysisRole(id, req.user.userId, 'EDITOR');

        const fixedText = await autoFixRequirements(
            analysis.metadata,
            issueId,
            await resolveProviderForUser(req.user.userId, providerSettingsFor(analysis))
        );
        res.json({ fixedText });
    } catch (error) {
        next(error);
    }
};

export const exportPdf = async (req, res, next) => {
    try {
        const { tex, filename, assets } = req.body;
        const pdfBuffer = await compileLatexToPdf({ tex, assets });
        const rawBase = (typeof filename === 'string' && filename.trim() ? filename.trim() : 'SRS_Specification')
            .replace(/\.tex$/i, '')
            .replace(/\.pdf$/i, '')
            .replace(/[^a-zA-Z0-9._-]/g, '_') || 'SRS_Specification';
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${rawBase}.pdf"`);
        res.setHeader('Content-Length', String(pdfBuffer.length));
        return res.status(200).send(pdfBuffer);
    } catch (error) {
        next(error);
    }
};

export const extractAnalysisGraph = async (req, res, next) => {
    try {
        const { id } = req.params;
        const analysis = await requireAnalysisRole(id, req.user.userId, 'EDITOR');
        if (!analysis.projectId) {
            const error = new Error('Analysis must belong to a project before extracting a knowledge graph.');
            error.statusCode = 400;
            throw error;
        }
        await assertWithinQuota(req.user.userId);
        const providerConfig = process.env.MOCK_AI === 'true'
            ? { provider: 'GEMINI', apiKey: null, modelName: null, userId: req.user.userId }
            : await resolveProviderForUser(req.user.userId, providerSettingsFor(analysis));

        const dispatch = await enqueueGraphExtraction({
            analysisId: id,
            projectId: analysis.projectId,
            userId: req.user.userId,
            traceId: req.id,
            providerConfig
        });

        return successResponse(res, {
            queued: Boolean(dispatch?.queued),
            analysisId: id,
            projectId: analysis.projectId,
            messageId: dispatch?.messageId || null
        }, 'Knowledge graph extraction queued', 202);
    } catch (error) {
        next(error);
    }
};

export const getAnalysisContracts = async (req, res, next) => {
    try {
        const { id } = req.params;
        const analysis = await requireAnalysisRole(id, req.user.userId, 'VIEWER');
        const requestedRaw = req.query?.type || 'all';
        const requestedTypes = String(requestedRaw).split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
        const invalid = requestedTypes.filter((t) => !ALLOWED_CONTRACT_TYPES.includes(t));
        if (invalid.length > 0) {
            const error = new Error(`Unsupported contract type(s): ${invalid.join(', ')}`);
            error.statusCode = 400;
            throw error;
        }
        const bundle = buildContractsForAnalysis(analysis, requestedTypes);
        return successResponse(res, bundle);
    } catch (error) {
        next(error);
    }
};

export const getBaseline = async (req, res, next) => {
    try {
        const result = await getBaselineForAnalysis({
            analysisId: req.params.id,
            userId: req.user.userId
        });
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

export const submitBaseline = async (req, res, next) => {
    try {
        const result = await submitBaselineForReview({
            analysisId: req.params.id,
            userId: req.user.userId,
            notes: req.body?.notes ?? null
        });
        return successResponse(res, result, 'Baseline submitted for review');
    } catch (error) {
        next(error);
    }
};

export const reviewAnalysisBaseline = async (req, res, next) => {
    try {
        const result = await reviewBaseline({
            analysisId: req.params.id,
            userId: req.user.userId,
            decision: req.body.decision,
            notes: req.body?.notes ?? null,
            expectedContentHash: req.body?.expectedContentHash ?? null
        });
        return successResponse(res, result, 'Baseline review recorded');
    } catch (error) {
        next(error);
    }
};

export const getChangeImpact = async (req, res, next) => {
    try {
        const report = await analyzeChangeImpact({
            analysisId: req.params.id,
            userId: req.user.userId,
            reqIds: req.body?.reqIds || [],
            maxDepth: req.body?.maxDepth ?? 3
        });
        return successResponse(res, report);
    } catch (error) {
        next(error);
    }
};

export const upsertTraceabilityLinks = async (req, res, next) => {
    try {
        const result = await upsertRequirementLinksForAnalysis({
            analysisId: req.params.id,
            userId: req.user.userId,
            links: req.body?.links || [],
            evidenceType: 'mcp-agent'
        });
        return successResponse(res, result, 'Traceability links recorded');
    } catch (error) {
        next(error);
    }
};

export const ingestAnalysisBrief = async (req, res, next) => {
    try {
        const { filename, mimeType, base64Data, textData, projectId, modelProvider, modelName } = req.body;
        let projectOrgId = null;
        if (projectId && typeof assertProjectAccess === 'function') {
            const resolvedProj = await assertProjectAccess(projectId, req.user.userId, 'EDITOR');
            projectOrgId = resolvedProj?.project?.organizationId || resolvedProj?.project?.team?.organizationId || null;
        }
        let providerConfig = null;
        if (String(mimeType || '').startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(filename)) {
            const visionSettings = {
                ...(modelProvider ? { modelProvider } : {}),
                ...(modelName ? { modelName } : {}),
                ...(projectOrgId ? { organizationId: projectOrgId } : {})
            };
            providerConfig = process.env.MOCK_AI === 'true'
                ? { provider: 'GEMINI', apiKey: null }
                : await resolveProviderForUser(req.user.userId, visionSettings).catch(() => null);
        }
        const artifact = await ingestBriefArtifact({
            userId: req.user.userId,
            projectId: projectId || null,
            filename,
            mimeType: mimeType || null,
            base64Data: base64Data || null,
            textData: textData || null,
            providerConfig
        });
        return successResponse(res, artifact, 'Brief artifact ingested', 201);
    } catch (error) {
        next(error);
    }
};

/** Opens the finished sample specification in the caller's workspace; no model, no allowance. */
export const postOpenSample = async (req, res, next) => {
    try {
        const result = await openSampleDocument(req.user.userId);
        return successResponse(res, result, result.created ? 'Sample document created' : 'Sample document found', result.created ? 201 : 200);
    } catch (error) {
        next(error);
    }
};

export const postImportSrs = async (req, res, next) => {
    try {
        const result = await importExistingSrs({
            userId: req.user.userId,
            filename: req.body.filename,
            mimeType: req.body.mimeType || null,
            base64Data: req.body.base64Data || null,
            textData: req.body.textData || null,
            projectId: req.body.projectId || null,
            teamId: req.body.teamId || null,
            organizationId: req.body.organizationId || null,
            templateId: req.body.templateId || null,
            formatId: req.body.formatId || null,
            inferCustomTemplate: Boolean(req.body.inferCustomTemplate),
            title: req.body.title || null,
            dryRun: Boolean(req.body.dryRun),
            suiteId: req.body.suiteId || null,
            suiteSlotKey: req.body.suiteSlotKey || null,
            modelProvider: req.body.modelProvider || null,
            modelName: req.body.modelName || null
        });
        return successResponse(
            res,
            result,
            result.preview ? 'Import preview ready' : 'Existing SRS imported',
            result.preview ? 200 : 201
        );
    } catch (error) {
        next(error);
    }
};

export const postImportMergeSrs = async (req, res, next) => {
    try {
        const result = await importMergeAnalysis({
            userId: req.user.userId,
            analysisId: req.params.id,
            filename: req.body.filename,
            mimeType: req.body.mimeType || null,
            base64Data: req.body.base64Data || null,
            textData: req.body.textData || null,
            dryRun: Boolean(req.body.dryRun),
            inPlace: Boolean(req.body.inPlace)
        });
        return successResponse(res, result, result.preview ? 'Merge diff preview ready' : 'Analysis updated from spreadsheet');
    } catch (error) {
        next(error);
    }
};

export const postEvolveSrs = async (req, res, next) => {
    try {
        const result = await evolveAnalysis({
            userId: req.user.userId,
            analysisId: req.params.id,
            changeRequest: req.body.changeRequest,
            dryRun: Boolean(req.body.dryRun)
        });
        return successResponse(res, result, result.preview ? 'Delta evolution preview ready' : 'New version created from change request');
    } catch (error) {
        next(error);
    }
};
