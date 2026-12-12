import { performAnalysis } from '../services/analysisService.js';
import { runReconciliation } from '../services/reconciliationService.js';
import { runBillingReminders } from '../services/billing/billingReminderService.js';
import { enqueueContinuation } from '../services/queueService.js';
import { extractGraph } from '../services/knowledge/graphService.js';
import { GRAPH_JOB_RETRIES, mergeAnalysisMetadata, trackGraphExtraction } from '../services/knowledge/graphStatus.js';
import { resolveProviderForUser } from '../services/providers/providerKeyService.js';
import { createStageBudget } from '../services/pipelineBudget.js';
import { withWorkerBudget } from '../utils/providerDeadline.js';
import { withSpan } from '../telemetry/otel.js';
import { log } from '../middleware/logger.js';
import {
    ACTIVE_ANALYSIS_STATES, JOB_INTERRUPTED, STALE_IN_PROGRESS_THRESHOLD_MS, failInterruptedJob
} from '../services/analysisJobState.js';


import prisma from '../config/prisma.js';
import { resolveAnalysisAccess, resolveProjectAccess } from '../utils/ownership.js';
import { hasMinimumRole } from '../contracts/collab.js';

export const processJob = async (req, res, next) => {
    const budget = createStageBudget();
    let claimed;
    try {
        // QStash payload may be thin ({ analysisId, userId, dispatchId }) or carry full fields
        const body = req.body || {};
        const { userId, analysisId, continuation, dispatchId, traceId: payloadTraceId } = body;
        const qstashMessageId = req.get?.('Upstash-Message-Id') || req.headers?.['upstash-message-id'] || null;
        const traceId = payloadTraceId || req.id || null;

        if (!userId || !analysisId) {
            return res.status(400).json({ error: "Missing required fields" });
        }

        const existing = await prisma.analysis.findUnique({ where: { id: analysisId } });
        if (!existing) return res.status(404).json({ error: "Analysis record not found" });
        if (existing.userId !== userId) {
            const access = typeof resolveAnalysisAccess === 'function'
                ? await resolveAnalysisAccess(analysisId, userId).catch(() => null)
                : null;
            if (!access || !hasMinimumRole(access.role, 'EDITOR')) {
                return res.status(403).json({ error: "userId mismatch with analysis record" });
            }
        }

        const text = body.text || existing.inputText;
        const projectId = body.projectId ?? existing.projectId ?? null;
        const parentId = body.parentId ?? existing.parentId ?? null;
        const rootId = body.rootId ?? existing.rootId ?? null;
        const settings = body.settings || existing.metadata?.promptSettings || {};

        if (!text) {
            return res.status(400).json({ error: "Missing analysis input text" });
        }

        log.info({ msg: "Worker received job", projectId, userId, analysisId, dispatchId, traceId, qstashMessageId, continuation: !!continuation });

        const expectedStatus = continuation ? 'IN_PROGRESS' : 'PENDING';
        const metadata = existing.metadata || {};
        const matchingDelivery = dispatchId
            ? metadata.workerDispatchId === dispatchId && metadata.workerDispatchClaimed === false
            : !metadata.workerDispatchId && !metadata.workerDispatchClaimed;
        const skip = () => {
            log.info({ msg: "Duplicate or superseded delivery skipped", analysisId, currentStatus: existing.status });
            return res.status(200).json({ success: true, skipped: true, reason: `Already ${existing.status}` });
        };
        if (existing.status !== expectedStatus || !matchingDelivery) return skip();

        // Claim this delivery exactly once using integer stateVersion CAS (falling back
        // to updatedAt+metadata only for mocked rows lacking stateVersion).
        const hasStateVersion = typeof existing.stateVersion === 'number';
        const { count } = await prisma.analysis.updateMany({
            where: {
                id: analysisId,
                status: expectedStatus,
                ...(hasStateVersion
                    ? { stateVersion: existing.stateVersion }
                    : { updatedAt: existing.updatedAt, ...(existing.metadata && { metadata: { equals: existing.metadata } }) })
            },
            data: {
                status: 'IN_PROGRESS',
                ...(hasStateVersion && { stateVersion: { increment: 1 } }),
                metadata: { ...metadata, workerDispatchClaimed: true }
            }
        });
        if (!count) return skip();
        claimed = { analysisId, userId, dispatchId };

        try {
            const originTraceparent = body.traceparent || null;
            const spanOptions = continuation && originTraceparent
                ? { links: [originTraceparent], attributes: { 'sra.analysis.id': analysisId, 'sra.continuation': true } }
                : { parentTraceparent: originTraceparent || undefined, attributes: { 'sra.analysis.id': analysisId, 'sra.continuation': false } };

            const result = await withSpan('worker.process_job', spanOptions, () =>
                performAnalysis(userId, text, projectId, parentId, rootId, settings, analysisId, { budget })
            );
            log.info({ msg: "Worker finished job", projectId });
            return res.status(200).json({ success: true, result });
        } catch (error) {
            if (error?.alreadyPersistedFailure) {
                log.warn({ msg: "Worker stopped after persisting terminal failure", analysisId });
                return res.status(200).json({ success: true, failed: true });
            }
            if (!error?.paused) throw error;

            // Out of time with work left. The checkpoint is already durable, so hand the
            // rest to a new invocation and report success — QStash must not treat this as
            // a failed delivery and retry the whole payload on its own terms.
            const handoff = await enqueueContinuation({ analysisId, userId, text, projectId, settings, parentId, rootId, ...(traceId && { traceId }) }, error.stage);
            if (handoff.failed) return res.status(200).json({ success: true, continued: false });

            log.info({ msg: "Worker yielded to continuation", analysisId, stage: error.stage });
            return res.status(200).json({ success: true, continued: true, stage: error.stage });
        }
    } catch (error) {
        log.error({ msg: "Worker failed", error: error.message });
        if (claimed) {
            try {
                const row = await prisma.analysis.findUnique({ where: { id: claimed.analysisId } });
                const prepared = error.preparedDispatchId;
                const ownsDispatch = prepared
                    ? row?.metadata?.workerDispatchId === prepared && !row?.metadata?.workerDispatchClaimed
                    : row?.metadata?.workerDispatchId === claimed.dispatchId && row?.metadata?.workerDispatchClaimed;
                if (row?.status === 'IN_PROGRESS' && ownsDispatch) {
                    await failInterruptedJob(row, JOB_INTERRUPTED);
                }
            } catch (persistError) {
                log.error({ msg: "Could not record interrupted worker", error: persistError.message });
            }
        }
        next(error);
    }
};

export const reconcileJobs = async (req, res, next) => {
    try {
        const summary = await runReconciliation();
        log.info({ msg: "Reconciliation sweep complete", ...summary });
        return res.status(200).json({ success: true, ...summary });
    } catch (error) {
        log.error({ msg: "Reconciliation sweep failed", error: error.message });
        next(error);
    }
};

/** Daily QStash call: trial reminder emails to owners, and the hand-managed plans list to ops. */
export const billingRemindersJob = async (req, res, next) => {
    try {
        const summary = await runBillingReminders();
        log.info({ msg: 'Billing reminders sweep complete', trial: summary.trial, manual: summary.manual });
        return res.status(200).json({ success: true, ...summary });
    } catch (error) {
        log.error({ msg: 'Billing reminders sweep failed', error: error.message });
        next(error);
    }
};

export const extractGraphJob = async (req, res, next) => {
    try {
        const { analysisId, projectId, userId, traceId, dispatchId } = req.body || {};
        if (!analysisId || !projectId || !userId) {
            return res.status(400).json({ error: 'Missing required fields for graph extraction' });
        }

        const qstashMessageId = req.get?.('Upstash-Message-Id') || req.headers?.['upstash-message-id'] || null;
        const deliveryKey = dispatchId || qstashMessageId || null;

        const analysis = await prisma.analysis.findFirst({
            where: { id: analysisId },
            select: { userId: true, inputText: true, metadata: true, projectId: true }
        });
        if (!analysis) {
            return res.status(404).json({ error: 'Analysis record not found' });
        }

        if (analysis.projectId && analysis.projectId !== projectId) {
            return res.status(404).json({ error: 'Project not found' });
        }

        const access = await resolveProjectAccess(projectId, userId).catch(() => null);
        if (!access || (!hasMinimumRole(access.role, 'EDITOR') && analysis.userId !== userId)) {
            return res.status(404).json({ error: 'Project not found' });
        }

        const processedDispatches = Array.isArray(analysis.metadata?.completedGraphDispatchIds)
            ? analysis.metadata.completedGraphDispatchIds
            : [];
        if (deliveryKey && processedDispatches.includes(deliveryKey)) {
            log.info({ msg: 'Duplicate graph extraction dispatch skipped', analysisId, projectId, dispatchId: deliveryKey });
            return res.status(200).json({ success: true, deduplicated: true, analysisId, projectId });
        }

        const retried = Number(req.get?.('Upstash-Retried') || req.headers?.['upstash-retried'] || 0);

        await trackGraphExtraction(analysisId, async () => {
            const providerConfig = process.env.MOCK_AI === 'true'
                ? { provider: 'GEMINI', apiKey: null, modelName: null, userId }
                : await resolveProviderForUser(userId, analysis.metadata?.promptSettings);

            return withSpan('worker.extract_graph', {
                links: req.body?.traceparent ? [req.body.traceparent] : [],
                attributes: { 'sra.analysis.id': analysisId, 'sra.project.id': projectId }
            }, async () => {
                return withWorkerBudget(null, () => extractGraph(analysis.inputText, projectId, undefined, providerConfig, analysisId));
            });
        }, { finalAttempt: retried >= GRAPH_JOB_RETRIES });

        if (deliveryKey) {
            await mergeAnalysisMetadata(analysisId, {
                completedGraphDispatchIds: [...processedDispatches, deliveryKey].slice(-20)
            }).catch((err) => {
                log.warn({ msg: 'Could not record completedGraphDispatchId', analysisId, error: err.message });
            });
        }

        log.info({ msg: 'Graph extraction worker complete', analysisId, projectId, traceId });
        return res.status(200).json({ success: true, analysisId, projectId });
    } catch (error) {
        log.error({ msg: 'Graph extraction worker failed', error: error.message });
        next(error);
    }
};

export const backfillKnowledgeJob = async (req, res, next) => {
    try {
        const { analysisId = null, userId, traceId } = req.body || {};
        if (analysisId) {
            if (!userId) {
                return res.status(400).json({ error: 'Missing required fields for knowledge backfill' });
            }
            const analysis = await prisma.analysis.findFirst({
                where: { id: analysisId },
                select: { userId: true }
            });
            if (!analysis) {
                return res.status(404).json({ error: 'Analysis record not found' });
            }
            if (analysis.userId !== userId) {
                const access = await resolveAnalysisAccess(analysisId, userId).catch(() => null);
                if (!access || !hasMinimumRole(access.role, 'EDITOR')) {
                    return res.status(404).json({ error: 'Analysis record not found' });
                }
            }
        }

        const { backfillMissingChunkVectors } = await import('../services/knowledge/embeddingService.js');
        const summary = await withSpan('worker.backfill_knowledge', {
            links: req.body?.traceparent ? [req.body.traceparent] : [],
            attributes: { ...(analysisId ? { 'sra.analysis.id': analysisId } : {}) }
        }, () => withWorkerBudget(null, () => backfillMissingChunkVectors({ analysisId, limit: 50 })));

        log.info({ msg: 'Knowledge backfill worker complete', analysisId, ...summary, traceId });
        return res.status(200).json({ success: true, analysisId, ...summary });
    } catch (error) {
        log.error({ msg: 'Knowledge backfill worker failed', error: error.message });
        next(error);
    }
};

export const handleDeadLetterJob = async (req, res, next) => {
    try {
        const source = req.body?.sourceBody;
        if (typeof source !== 'string') return res.status(200).json({ success: true, skipped: true });
        let payload;
        try {
            payload = JSON.parse(Buffer.from(source, 'base64').toString('utf8'));
        } catch {
            return res.status(400).json({ error: 'Invalid failure callback source body' });
        }
        const { analysisId, userId, dispatchId, traceId } = payload || {};
        if (!analysisId || !userId) return res.status(400).json({ error: 'Invalid failure callback payload' });

        const qstashStatus = req.body?.status ?? null;
        const qstashDlqId = req.body?.dlqId ?? null;
        log.warn({ msg: "[QStash DLQ] Received failure callback", analysisId, userId, dispatchId, traceId, qstashStatus, qstashDlqId });

        const row = await prisma.analysis.findUnique({ where: { id: analysisId } });
        if (!row || row.userId !== userId || !ACTIVE_ANALYSIS_STATES.includes(row.status) ||
            row.metadata?.workerDispatchId !== dispatchId) {
            return res.status(200).json({ success: true, skipped: true });
        }
        // A late or duplicate callback must never kill a worker that is still running.
        if (row.metadata?.workerDispatchClaimed &&
            Date.now() - row.updatedAt.getTime() < STALE_IN_PROGRESS_THRESHOLD_MS) {
            return res.status(200).json({ success: true, skipped: true });
        }
        const dlqContextReason = qstashStatus
            ? `${JOB_INTERRUPTED} (Queue status ${qstashStatus})`
            : JOB_INTERRUPTED;
        const count = await failInterruptedJob(row, dlqContextReason);
        return res.status(200).json({ success: true, dlqRecorded: Boolean(count) });
    } catch (error) {
        log.error({ msg: "[QStash DLQ] Error processing dead letter webhook", error: error.message });
        next(error);
    }
};
