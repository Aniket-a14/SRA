import { Client } from "@upstash/qstash";
import { log } from "../middleware/logger.js";
import prisma from "../config/prisma.js";
import crypto from 'crypto';
import { createNextVersion } from './versioning.js';
import { assertWithinQuota } from './quotaService.js';
import { assertWithinPlanAllowance, recordAllowanceUse } from './planService.js';
import { resolveProviderKey } from './providers/providerKeyService.js';
import { isModelExhausted } from './providers/modelQuotaService.js';
import {
    analysisAccessWhere,
    assertAnalysisAccess,
    assertProjectAccess,
    invalidateProjectMembersCaches
} from '../utils/ownership.js';
import { OUTBOX_EVENT_TYPES, buildWorkerEnvelope } from '../contracts/events.js';
import { getActiveTraceContext, formatTraceparent, injectTraceHeaders } from '../telemetry/otel.js';
import {
    recordOutboxEvent,
    markOutboxEventPublishedByDispatch,
    markOutboxEventDeadByDispatch,
    drainOutboxEvents
} from './outboxRelayService.js';

import { withProviderDeadline, withWorkerBudget } from '../utils/providerDeadline.js';
import {
    failInterruptedJob, failureDetails, HANDOFF_FAILED, leaseAborted, STALE_IN_PROGRESS_THRESHOLD_MS
} from './analysisJobState.js';
import { resolveQueueDriver, enqueuePostgresWorkerJob } from './postgresWorkerQueue.js';
import { GRAPH_JOB_RETRIES, markGraphStatus, trackGraphExtraction } from './knowledge/graphStatus.js';

const qstashClient = new Client({
    token: process.env.QSTASH_TOKEN,
});

export const publishQStashMessage = (message) => qstashClient.publishJSON(message);
export const runOutboxRelayCycle = (limit = 20) => drainOutboxEvents(publishQStashMessage, limit);

// Which QStash endpoint this actually resolved to.
//
// QStash is regional and there is no global router: `https://qstash.upstash.io` IS the
// eu-central-1 endpoint, and it is what the SDK falls back to when QSTASH_URL is unset. A
// us-east-1 account therefore authenticates against the wrong region by default and every
// publish fails with "user … not found in this region" — a message that reads like a bad
// credential and is not one. Setting QSTASH_URL is what picks the region; the us-east-1
// endpoint is `https://qstash-us-east-1.upstash.io`.
//
// Passing `token` alone also does not mean the SDK uses it: `resolveCredentials` only honours
// a config token verbatim when `baseUrl` is supplied alongside it. Otherwise it reads
// QSTASH_REGION and, if the matching <REGION>_QSTASH_URL / <REGION>_QSTASH_TOKEN pair exists,
// uses those instead — silently replacing the token on the line above.
//
// Both failures are invisible from our own configuration, so log the resolved endpoint once
// at boot and make it a glance rather than an excavation. The token is never logged.
log.info({
    msg: 'QStash client initialised',
    baseUrl: qstashClient.http?.baseUrl,
    region: process.env.QSTASH_REGION || 'unset (defaults to eu-central-1)',
    tokenConfigured: Boolean(process.env.QSTASH_TOKEN)
});

const BACKEND_URL = process.env.BACKEND_URL;

// Track in-process MOCK_QSTASH worker promises so gracefulShutdown can drain them on SIGTERM.
const activeLocalJobs = new Set();
const trackLocalJob = (promise) => {
    activeLocalJobs.add(promise);
    promise.finally(() => activeLocalJobs.delete(promise));
    return promise;
};

export const drainLocalWorkerJobs = async (timeoutMs = 25000) => {
    if (activeLocalJobs.size === 0) return;
    await Promise.race([
        Promise.allSettled([...activeLocalJobs]),
        new Promise((resolve) => setTimeout(resolve, timeoutMs))
    ]);
};

// Stable JSON keeps equivalent settings identical even when object keys arrive in a
// different order. Reuse search results are transient and do not define the request.
const stableSettings = value => {
    if (Array.isArray(value)) return value.map(stableSettings);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableSettings(value[key])]));
};

const computeSettingsHash = (settings, rootId = null) => {
    const { reuseMetadata: _reuseMetadata, ...generationSettings } = settings || {};
    return crypto.createHash('sha256')
        .update(JSON.stringify(stableSettings({ generationSettings, rootId: rootId ?? null })))
        .digest('hex');
};

const findMatchingActiveJob = async (client, baseLookup, inputHash, settingsHash) => {
    const exactMatch = await client.analysis.findFirst({
        where: {
            ...baseLookup,
            AND: [
                { metadata: { path: ['inputHash'], equals: inputHash } },
                { metadata: { path: ['settingsHash'], equals: settingsHash } }
            ]
        },
        select: { id: true, status: true }
    });
    if (exactMatch) return exactMatch;

    if (typeof client.analysis.findMany !== 'function') return null;

    // Compatibility during rollout: match active jobs created before settingsHash existed
    // only when their stored promptSettings resolve to the same hash.
    const legacyCandidates = await client.analysis.findMany({
        where: {
            ...baseLookup,
            metadata: { path: ['inputHash'], equals: inputHash }
        },
        select: { id: true, status: true, rootId: true, metadata: true }
    });
    const legacyMatch = legacyCandidates.find((row) => {
        if (row.metadata?.settingsHash) return false;
        const createRootId = row.rootId === row.id ? null : (row.rootId ?? null);
        return computeSettingsHash(row.metadata?.promptSettings, createRootId) === settingsHash;
    });
    return legacyMatch ? { id: legacyMatch.id, status: legacyMatch.status } : null;
};

export const addAnalysisJob = async (userId, text, projectId, settings, parentId = null, rootId = null, options = {}) => {
    const driver = resolveQueueDriver();
    const useMockQueue = driver === 'local' || (driver === 'qstash' && process.env.NODE_ENV === 'development');
    if (driver === 'qstash' && !useMockQueue && !BACKEND_URL) {
        throw new Error("BACKEND_URL is not defined");
    }
    const traceId = options?.traceId || null;

    const normalizedProjectId = projectId ?? null;
    const normalizedParentId = parentId ?? null;
    const normalizedRootId = rootId ?? null;

    if (normalizedProjectId) {
        await assertProjectAccess(normalizedProjectId, userId, 'EDITOR');
    }

    if (normalizedParentId) {
        const { analysis: ownedParent } = await assertAnalysisAccess(normalizedParentId, userId, 'EDITOR');
        if (normalizedRootId && ownedParent.rootId && ownedParent.rootId !== normalizedRootId) {
            const mismatchError = new Error('Analysis not found');
            mismatchError.statusCode = 404;
            throw mismatchError;
        }
    }

    if (normalizedRootId) {
        await assertAnalysisAccess(normalizedRootId, userId, 'EDITOR');
    }

    // 0. IDEMPOTENCY CHECK
    // Prevent duplicate submissions while an identical job is PENDING or IN_PROGRESS.
    // Use a hash of the input text + generation settings for efficient comparison.
    const inputHash = crypto.createHash('sha256').update(text).digest('hex');
    const settingsHash = computeSettingsHash(settings, normalizedRootId);
    const lookup = {
        userId,
        projectId: normalizedProjectId,
        parentId: normalizedParentId,
        ...(normalizedRootId && { rootId: normalizedRootId }),
        status: { in: ['PENDING', 'IN_PROGRESS'] }
    };
    const existingJob = await findMatchingActiveJob(prisma, lookup, inputHash, settingsHash);
    if (existingJob) return existingJob;

    // ABUSE / COST GUARD — throws a 429 (with Retry-After) if the user is over their
    // concurrency or daily quota. Runs AFTER the idempotency check so a retried identical
    // submit doesn't burn quota, and BEFORE creating the record so we never persist a job
    // the user isn't allowed to start.
    await assertWithinQuota(userId);

    // BYOK PRE-FLIGHT — generation runs on the user's own provider key; embeddings run on
    // the hybrid cost-optimized router without a platform Gemini key. Resolve the key up
    // front so a missing key returns a clear 400 at submit time instead of silently creating
    // a job that fails later in the worker. Skipped under MOCK_AI.
    if (process.env.MOCK_AI !== 'true') {
        try {
            await resolveProviderKey(userId, settings?.modelProvider, settings?.modelName, {
                organizationId: settings?.organizationId || null
            });
        } catch (keyErr) {
            keyErr.statusCode ||= 400;
            throw keyErr;
        }
    }

    // 1. Create the Analysis record immediately with PENDING status
    let finalRootId = normalizedRootId;
    const newId = crypto.randomUUID();
    const initialDispatchId = crypto.randomUUID();

    const traceCtx = getActiveTraceContext();
    const activeTraceparent = traceCtx ? formatTraceparent(traceCtx) : null;
    const envelope = buildWorkerEnvelope(OUTBOX_EVENT_TYPES.ANALYSIS_REQUESTED, {
        dispatchId: initialDispatchId,
        analysisId: newId,
        userId,
        ...(traceId && { traceId }),
        ...(activeTraceparent && { traceparent: activeTraceparent })
    });

    const created = await prisma.$transaction(async (tx) => {
        // Serialize identical submissions across tabs before rechecking the row.
        // The lock is transaction scoped and released before the queue publish.
        const dedupKey = JSON.stringify([userId, normalizedProjectId, normalizedParentId, normalizedRootId, inputHash, settingsHash]);
        // Cast void to text because Prisma $queryRaw cannot deserialize PostgreSQL void columns.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${dedupKey}, 0))::text AS locked`;
        const duplicate = await findMatchingActiveJob(tx, lookup, inputHash, settingsHash);
        if (duplicate) return duplicate;

        // Plan cap. Checked after the duplicate return so a retried identical submit is never
        // refused for a job that was already accepted, and under a per-user lock so two
        // different submits arriving together cannot both read "2 of 3 used".
        // chargeAllowance is false for the later documents of a suite run that was already
        // accepted (one suite counts once), so they skip both the check and the ledger.
        const chargeAllowance = options?.chargeAllowance !== false;
        let allowance = { limited: false };
        if (chargeAllowance) {
            await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`plan-allowance:${userId}`}, 0))::text AS locked`;
            // A project in a team outside any organization is a shared workspace: whether it may
            // start analyses is decided by the team owner's Team plan, not the requester's.
            const organizationId = settings?.organizationId || null;
            let teamWorkspace = null;
            if (!organizationId && normalizedProjectId) {
                const project = await tx.project.findUnique({
                    where: { id: normalizedProjectId },
                    select: { team: { select: { ownerId: true, organizationId: true } } }
                });
                if (project?.team && !project.team.organizationId) teamWorkspace = { ownerId: project.team.ownerId };
            }
            allowance = await assertWithinPlanAllowance(userId, { db: tx, organizationId, teamWorkspace });
        }

        const templateFields = {
            ...(settings?.templateId ? { templateId: settings.templateId } : {}),
            ...(settings?.templateVersion ? { templateVersion: Number(settings.templateVersion) } : {}),
            ...(settings?.documentCategory ? { documentCategory: settings.documentCategory } : {}),
            ...(settings?.suiteId ? { suiteId: settings.suiteId } : {}),
            ...(settings?.suiteSlotKey ? { suiteSlotKey: settings.suiteSlotKey } : {})
        };

        let createdRow;
        if (!finalRootId) {
            finalRootId = newId;
            createdRow = await tx.analysis.create({
                data: {
                    id: newId,
                    userId,
                    inputText: text,
                    resultJson: {},
                    version: 1,
                    title: `Analysis in Progress (v1)`,
                    rootId: finalRootId,
                    parentId: normalizedParentId,
                    projectId: normalizedProjectId,
                    ...templateFields,
                    status: 'PENDING',
                    resultQuality: 'NONE',
                    metadata: {
                        trigger: 'initial',
                        source: 'ai',
                        promptSettings: settings,
                        inputHash, settingsHash, workerDispatchId: initialDispatchId, workerDispatchClaimed: false,
                        ...(traceId && { traceId })
                    }
                }
            });
        } else {
            createdRow = await createNextVersion(tx, finalRootId, (version) => ({
                id: newId,
                userId,
                inputText: text,
                resultJson: {},
                version,
                title: `Analysis in Progress (v${version})`,
                rootId: finalRootId,
                parentId: normalizedParentId,
                projectId: normalizedProjectId,
                ...templateFields,
                status: 'PENDING',
                resultQuality: 'NONE',
                metadata: {
                    trigger: 'initial',
                    source: 'ai',
                    promptSettings: settings,
                    inputHash, settingsHash, workerDispatchId: initialDispatchId, workerDispatchClaimed: false,
                    ...(traceId && { traceId })
                }
            }));
        }

        // The row is created and the ledger written together: a slot is never spent without a
        // document, and deleting the document later does not give it back.
        if (allowance.limited) {
            await recordAllowanceUse(userId, newId, { db: tx });
        }

        if (driver === 'postgres') {
            await enqueuePostgresWorkerJob({
                jobType: 'analysis.run',
                analysisId: newId,
                idempotencyKey: initialDispatchId,
                payload: envelope,
                client: tx
            });
        } else if (!useMockQueue) {
            await recordOutboxEvent(tx, {
                eventType: OUTBOX_EVENT_TYPES.ANALYSIS_REQUESTED,
                aggregateId: newId,
                dispatchId: initialDispatchId,
                payload: envelope,
                traceContext: traceCtx
            });
        }

        return createdRow;
    });

    if (created.id !== newId) return { id: created.id, status: created.status };

    // The dashboard list is cached for an hour and every other mutation drops that key —
    // creation was the one that did not. A new analysis therefore did not appear in the
    // sidebar or the analyses list at all until the cache aged out, which reads as the run
    // having silently vanished, and as still being missing after closing and reopening the
    // site. It has to happen here, before dispatch, so the row is visible while it runs.
    await invalidateProjectMembersCaches(created.projectId ?? normalizedProjectId, userId);

    // Thin queue message: heavy inputText and promptSettings live in Postgres and are read by processJob.
    const payload = envelope;

    if (useMockQueue) {
        log.info({ msg: "MOCK_QSTASH enabled: Skipping QStash publish and processing locally", analysisId: newId });
        trackLocalJob((async () => {
            try {
                const { performAnalysis } = await import('./analysisService.js');
                await prisma.analysis.updateMany({
                    where: { id: newId, userId, status: 'PENDING' },
                    data: { status: 'IN_PROGRESS', metadata: { ...(created.metadata || {}), workerDispatchClaimed: true } }
                });
                await performAnalysis(userId, text, projectId, parentId, finalRootId, settings, newId);
                log.info({ msg: "MOCK_QSTASH: Local job completed", analysisId: newId });
            } catch (error) {
                log.error({ msg: "MOCK_QSTASH: Local job failed", error: error.message, stack: error.stack });
                const row = await prisma.analysis.findUnique({ where: { id: newId } }).catch(() => null);
                if (row && row.metadata?.workerDispatchId === initialDispatchId && ['PENDING', 'IN_PROGRESS'].includes(row.status)) await failInterruptedJob(row, row.status === 'PENDING' ? HANDOFF_FAILED : 'The local analysis worker stopped. Resume the analysis to continue.').catch(() => {});
            }
        })());

        return { id: newId, status: 'PENDING' };
    }

    if (driver === 'postgres') {
        log.info({ msg: "Job queued in PostgreSQL SKIP LOCKED transaction", analysisId: newId, dispatchId: initialDispatchId, traceId });
        return { id: newId, status: 'PENDING', driver: 'postgres' };
    }

    try {
        const baseUrl = BACKEND_URL.replace(/\/$/, "");
        const result = await qstashClient.publishJSON({
            url: `${baseUrl}/api/worker/process`,
            failureCallback: `${baseUrl}/api/worker/dlq`,
            headers: injectTraceHeaders({ 'Upstash-Deduplication-Id': initialDispatchId }),
            body: payload,
            retries: 3,
        });
        await markOutboxEventPublishedByDispatch(initialDispatchId);

        log.info({ msg: "Job sent to QStash", jobId: result.messageId, analysisId: newId, traceId });
        return { id: newId, status: 'PENDING' };
    } catch (error) {
        log.error({ msg: "Failed to send job to QStash", error: error.message, analysisId: newId });
        if (process.env.OUTBOX_AUTHORITATIVE === 'true') {
            // Transactional outbox relay owns retries and eventual delivery when authoritative.
            return { id: newId, status: 'PENDING', queuedViaOutbox: true };
        }
        const queued = await prisma.analysis.findUnique({ where: { id: newId } });
        // A late publish error cannot fail work that QStash already delivered.
        if (queued?.status === 'PENDING' && queued.metadata?.workerDispatchId === initialDispatchId && !queued.metadata?.workerDispatchClaimed) {
            const failed = await failInterruptedJob(queued, 'Could not queue this analysis. Resume to try again.');
            if (failed) {
                await markOutboxEventDeadByDispatch(initialDispatchId, error?.message || 'Fast-path QStash publish failed');
                return { id: newId, status: 'FAILED' };
            }
            const current = await prisma.analysis.findUnique({ where: { id: newId } });
            if (current) return { id: newId, status: current.status };
        } else if (queued) {
            return { id: newId, status: queued.status };
        }
        throw error;
    }
};

/**
 * Hand a partially-run analysis to a fresh worker invocation.
 *
 * Called when the pipeline yields at a stage boundary because it is out of function time
 * (see pipelineBudget.js). Unlike resumeAnalysisJob this is machine-driven and mid-flight:
 * the row deliberately stays IN_PROGRESS so the UI keeps showing a running job, and the
 * payload carries `continuation: true` so the worker's PENDING-only guard lets it back in.
 *
 * @param {object} payload - the original worker payload for this analysis
 * @param {string} stage - the stage that had just completed when the budget ran out
 */
export const enqueueContinuation = async (payload, stage) => {
    // In-process mode has no function time limit, so a continuation should never be
    // requested there; recursing through HTTP would be wrong. Run it inline instead.
    const driver = resolveQueueDriver();
    const useMockQueue = driver === 'local' || (driver === 'qstash' && process.env.NODE_ENV === 'development');
    if (driver === 'qstash' && !useMockQueue && !BACKEND_URL) throw new Error("BACKEND_URL is not defined");
    const expectedWorker = payload.expectedWorker;
    const row = (!useMockQueue || expectedWorker)
        ? await prisma.analysis.findUnique({ where: { id: payload.analysisId } })
        : null;
    if (expectedWorker && (
        row?.status !== 'IN_PROGRESS'
        || (expectedWorker.dispatchId && row.metadata?.workerDispatchId !== expectedWorker.dispatchId)
        || (expectedWorker.executionToken && row.metadata?.workerExecutionToken !== expectedWorker.executionToken)
    )) {
        throw leaseAborted('Worker lease ownership lost before preparing continuation');
    }
    if (useMockQueue) {
        log.info({ msg: "MOCK_QSTASH: continuing analysis in-process", analysisId: payload.analysisId, stage });
        const { performAnalysis } = await import('./analysisService.js');
        await performAnalysis(
            payload.userId, payload.text, payload.projectId,
            payload.parentId, payload.rootId, payload.settings, payload.analysisId
        );
        return { continued: true, inProcess: true };
    }

    const dispatchId = crypto.randomUUID();
    if (!row || row.status !== 'IN_PROGRESS') {
        throw new Error('Analysis is no longer active.');
    }
    if (row.userId !== payload.userId) {
        await assertAnalysisAccess(row.id, payload.userId, 'EDITOR');
    }
    const traceCtx = getActiveTraceContext();
    const activeTraceparent = traceCtx ? formatTraceparent(traceCtx) : null;
    const thinContinuationBody = buildWorkerEnvelope(OUTBOX_EVENT_TYPES.ANALYSIS_CONTINUATION, {
        analysisId: payload.analysisId,
        userId: payload.userId,
        dispatchId,
        continuation: true,
        resumedAfter: stage,
        stage,
        ...(payload.traceId && { traceId: payload.traceId }),
        ...(activeTraceparent && { traceparent: activeTraceparent })
    });

    const hasStateVersion = typeof row.stateVersion === 'number';
    const persistContinuation = async (client) => {
        const { count } = await client.analysis.updateMany({
            where: {
                id: row.id,
                userId: row.userId,
                status: row.status,
                ...(hasStateVersion ? { stateVersion: row.stateVersion } : { updatedAt: row.updatedAt })
            },
            data: {
                ...(hasStateVersion && { stateVersion: { increment: 1 } }),
                metadata: { ...row.metadata, workerDispatchId: dispatchId, workerDispatchClaimed: false }
            }
        });
        if (!count) throw new Error('Analysis changed while preparing a continuation.');
        if (driver === 'postgres') {
            await enqueuePostgresWorkerJob({
                jobType: 'analysis.continuation',
                analysisId: payload.analysisId,
                idempotencyKey: dispatchId,
                payload: thinContinuationBody,
                client
            });
        } else {
            await recordOutboxEvent(client, {
                eventType: OUTBOX_EVENT_TYPES.ANALYSIS_CONTINUATION,
                aggregateId: row.id,
                dispatchId,
                payload: thinContinuationBody,
                traceContext: traceCtx
            });
        }
    };

    if (typeof prisma.$transaction === 'function') {
        await prisma.$transaction((tx) => persistContinuation(tx));
    } else {
        await persistContinuation(prisma);
    }

    if (driver === 'postgres') {
        log.info({ msg: "Analysis continuation queued in PostgreSQL SKIP LOCKED transaction", analysisId: payload.analysisId, stage, dispatchId });
        return { continued: true, driver: 'postgres' };
    }

    const baseUrl = BACKEND_URL.replace(/\/$/, "");
    let result;
    try {
        // Reserve time for QStash dispatch and recording a failed handoff after a pipeline yield.
        result = await withWorkerBudget(null, () => withProviderDeadline(() => qstashClient.publishJSON({
            url: `${baseUrl}/api/worker/process`,
            failureCallback: `${baseUrl}/api/worker/dlq`,
            headers: injectTraceHeaders({ 'Upstash-Deduplication-Id': dispatchId }),
            body: thinContinuationBody,
            retries: 3
        }), 15000));
        await markOutboxEventPublishedByDispatch(dispatchId);
    } catch (error) {
        if (process.env.OUTBOX_AUTHORITATIVE === 'true') {
            return { continued: true, queuedViaOutbox: true };
        }
        try {
            const queued = await prisma.analysis.findUnique({ where: { id: row.id } });
            if (queued?.status === 'FAILED') {
                await markOutboxEventDeadByDispatch(dispatchId, error?.message || 'Continuation aborted');
                return { continued: false, failed: true };
            }
            if (queued && (queued.metadata?.workerDispatchId !== dispatchId || queued.metadata.workerDispatchClaimed)) {
                return { continued: true };
            }
            if (queued?.status === 'IN_PROGRESS') {
                const failed = await failInterruptedJob(queued, HANDOFF_FAILED);
                if (failed) {
                    await markOutboxEventDeadByDispatch(dispatchId, error?.message || 'Continuation QStash publish failed');
                    return { continued: false, failed: true };
                }
                const current = await prisma.analysis.findUnique({ where: { id: row.id } });
                if (current?.status === 'FAILED') return { continued: false, failed: true };
                if (current && (current.metadata?.workerDispatchId !== dispatchId || current.metadata.workerDispatchClaimed)) {
                    return { continued: true };
                }
            }
            throw error;
        } catch (recoveryError) {
            const tagged = new Error('Could not resolve continuation handoff', { cause: recoveryError });
            tagged.preparedDispatchId = dispatchId;
            throw tagged;
        }
    }

    log.info({ msg: "Analysis continuation queued", analysisId: payload.analysisId, stage, jobId: result.messageId });
    return { continued: true, messageId: result.messageId };
};

/**
 * Re-run a FAILED (or stale IN_PROGRESS) analysis from its last checkpoint instead of
 * starting over. Resets the row to PENDING and re-dispatches the SAME analysisId to the
 * worker; performAnalysis then loads `metadata.checkpoint` and skips the stages that
 * already completed. Ownership + BYOK key are re-validated first.
 */
export const resumeAnalysisJob = async (userId, analysisId, modelOverride = {}) => {
    const driver = resolveQueueDriver();
    const useMockQueue = driver === 'local' || (driver === 'qstash' && process.env.NODE_ENV === 'development');
    if (driver === 'qstash' && !useMockQueue && !BACKEND_URL) throw new Error("BACKEND_URL is not defined");

    const { analysis } = await assertAnalysisAccess(analysisId, userId, 'EDITOR');
    const stale = analysis.status === 'IN_PROGRESS' &&
        Date.now() - analysis.updatedAt?.getTime() >= STALE_IN_PROGRESS_THRESHOLD_MS;
    if (analysis.status !== 'FAILED' && !stale) {
        const err = new Error(`This analysis cannot be resumed while its status is ${analysis.status}.`);
        err.statusCode = 409;
        throw err;
    }

    const stored = analysis.metadata?.promptSettings || {};

    // Switching model on resume is the remedy for the most common reason a run dies: the
    // selected model's daily quota ran out partway through. The checkpoint is provider-
    // agnostic — it holds finished stage *output*, not anything model-specific — so the
    // remaining stages can be completed by a different model without redoing the earlier ones.
    // Written back into promptSettings below, because the worker resolves keys from those.
    const organizationId = analysis.project?.organizationId
        || analysis.project?.team?.organizationId
        || stored.organizationId
        || null;
    const settings = {
        ...stored,
        ...(organizationId ? { organizationId } : {}),
        ...(modelOverride.modelProvider ? { modelProvider: modelOverride.modelProvider } : {}),
        ...(modelOverride.modelName ? { modelName: modelOverride.modelName } : {})
    };

    // BYOK pre-flight (same rule as a fresh submit) — the platform key funds embeddings only.
    if (process.env.MOCK_AI !== 'true') {
        try {
            await resolveProviderKey(userId, settings?.modelProvider, settings?.modelName, { organizationId });
        } catch (keyErr) {
            keyErr.statusCode ||= 400; throw keyErr;
        }

        // Refuse a model we already know is spent, rather than letting the run restart, burn
        // its checkpoint progress and die at the same wall.
        if (await isModelExhausted(userId, settings?.modelProvider, settings?.modelName)) {
            const err = new Error(
                `${settings.modelName} has no quota left right now. Pick a different model to resume with.`
            );
            err.statusCode = 429;
            throw err;
        }
    }

    // Reset to PENDING so the worker's atomic PENDING → IN_PROGRESS transition fires. The
    // checkpoint lives in metadata and is intentionally preserved here. The chosen model is
    // persisted so the worker (and any later resume) uses it rather than the original.
    const dispatchId = crypto.randomUUID();
    const {
        failureReason: _failureReason, userFriendlyError: _userFriendlyError,
        failureCode: _failureCode, retryable: _retryable, failedStage: _failedStage,
        ...resumeMeta
    } = analysis.metadata || {};
    const createRootId = analysis.rootId === analysis.id ? null : (analysis.rootId ?? null);
    const inputHash = analysis.metadata?.inputHash || crypto.createHash('sha256').update(analysis.inputText || '').digest('hex');
    const settingsHash = computeSettingsHash(settings, createRootId);
    const traceId = modelOverride?.traceId || analysis.metadata?.traceId || null;
    const traceCtx = getActiveTraceContext();
    const activeTraceparent = traceCtx ? formatTraceparent(traceCtx) : null;
    const payload = buildWorkerEnvelope(OUTBOX_EVENT_TYPES.ANALYSIS_REQUESTED, {
        analysisId,
        dispatchId,
        userId,
        ...(traceId && { traceId }),
        ...(activeTraceparent && { traceparent: activeTraceparent })
    });

    const hasStateVersion = typeof analysis.stateVersion === 'number';
    const persistResume = async (client) => {
        const { count } = await client.analysis.updateMany({
            where: {
                id: analysisId,
                status: analysis.status,
                ...(hasStateVersion ? { stateVersion: analysis.stateVersion } : { updatedAt: analysis.updatedAt })
            },
            data: {
                status: 'PENDING',
                ...(hasStateVersion && { stateVersion: { increment: 1 } }),
                title: 'Resuming analysis…',
                metadata: {
                    ...resumeMeta,
                    checkpointRetryUsed: false,
                    promptSettings: settings,
                    inputHash,
                    settingsHash,
                    workerDispatchId: dispatchId,
                    workerDispatchClaimed: false,
                    ...(traceId && { traceId })
                }
            }
        });
        if (!count) throw Object.assign(new Error('Analysis state changed. Refresh and try again.'), { statusCode: 409 });
        if (driver === 'postgres') {
            await enqueuePostgresWorkerJob({
                jobType: 'analysis.run',
                analysisId,
                idempotencyKey: dispatchId,
                payload,
                client
            });
        } else if (!useMockQueue) {
            await recordOutboxEvent(client, {
                eventType: OUTBOX_EVENT_TYPES.ANALYSIS_REQUESTED,
                aggregateId: analysisId,
                dispatchId,
                payload,
                traceContext: traceCtx
            });
        }
    };

    if (typeof prisma.$transaction === 'function' && (driver === 'postgres' || Boolean(prisma.outboxEvent?.create))) {
        await prisma.$transaction((tx) => persistResume(tx));
    } else {
        await persistResume(prisma);
    }
    await invalidateProjectMembersCaches(analysis.projectId, userId);

    if (useMockQueue) {
        log.info({ msg: "MOCK_QSTASH: Resuming analysis locally", analysisId });
        trackLocalJob((async () => {
            try {
                const { performAnalysis } = await import('./analysisService.js');
                // Worker normally does the PENDING → IN_PROGRESS flip; do it here for the mock path.
                await prisma.analysis.updateMany({ where: { id: analysisId, status: 'PENDING' }, data: { status: 'IN_PROGRESS' } });
                await performAnalysis(userId, analysis.inputText, analysis.projectId, analysis.parentId, analysis.rootId, settings, analysisId);
            } catch (error) {
                log.error({ msg: "MOCK_QSTASH: Resume failed", error: error.message });
                const row = await prisma.analysis.findUnique({ where: { id: analysisId } }).catch(() => null);
                if (row && ['PENDING', 'IN_PROGRESS'].includes(row.status)) {
                    await failInterruptedJob(row, row.status === 'PENDING' ? HANDOFF_FAILED : 'The local analysis worker stopped. Resume the analysis to continue.').catch(() => {});
                }
            }
        })());
        return { id: analysisId, status: 'PENDING' };
    }

    if (driver === 'postgres') {
        log.info({ msg: "Resume job queued in PostgreSQL SKIP LOCKED transaction", analysisId, dispatchId, traceId });
        return { id: analysisId, status: 'PENDING', driver: 'postgres' };
    }

    const baseUrl = BACKEND_URL.replace(/\/$/, "");
    try {
        const result = await qstashClient.publishJSON({
            url: `${baseUrl}/api/worker/process`,
            failureCallback: `${baseUrl}/api/worker/dlq`,
            headers: injectTraceHeaders({ 'Upstash-Deduplication-Id': dispatchId }),
            body: payload,
            retries: 3
        });
        await markOutboxEventPublishedByDispatch(dispatchId);
        log.info({ msg: "Resume job sent to QStash", jobId: result.messageId, analysisId, traceId });
    } catch (error) {
        log.error({ msg: "Failed to send resume job to QStash", error: error.message, analysisId });
        if (process.env.OUTBOX_AUTHORITATIVE === 'true') {
            return { id: analysisId, status: 'PENDING', queuedViaOutbox: true };
        }
        const queued = await prisma.analysis.findUnique({ where: { id: analysisId } });
        if (queued?.status === 'PENDING' && queued.metadata?.workerDispatchId === dispatchId) {
            const failed = await failInterruptedJob(queued, HANDOFF_FAILED);
            if (failed) {
                await markOutboxEventDeadByDispatch(dispatchId, error?.message || 'Resume QStash publish failed');
            }
            if (!failed) {
                const current = await prisma.analysis.findUnique({ where: { id: analysisId } });
                if (current && current.status !== 'FAILED') return { id: analysisId, status: current.status };
            }
        } else if (queued && queued.status !== 'FAILED') {
            return { id: analysisId, status: queued.status };
        }
        throw error;
    }
    return { id: analysisId, status: 'PENDING' };
};

/**
 * Dispatch async knowledge-graph extraction as an explicit durable worker job instead of an
 * un-awaited serverless tail promise that gets frozen/killed on 200 OK.
 */
export const enqueueGraphExtraction = async ({ analysisId, projectId, userId, traceId = null, providerConfig = null }) => {
    if (!projectId || !analysisId || !userId) return { queued: false };
    const driver = resolveQueueDriver();
    const useMockQueue = driver === 'local' || (driver === 'qstash' && (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test'));
    if (driver === 'qstash' && !useMockQueue && !BACKEND_URL) {
        throw new Error('BACKEND_URL is not defined');
    }

    // Written before dispatch, so a worker that finishes first is not overwritten.
    await markGraphStatus(analysisId, 'RUNNING');

    if (useMockQueue) {
        trackLocalJob((async () => {
            try {
                const [{ extractGraph }, { resolveProviderForUser }] = await Promise.all([
                    import('./knowledge/graphService.js'),
                    import('./providers/providerKeyService.js')
                ]);
                const row = await prisma.analysis.findUnique({
                    where: { id: analysisId },
                    select: { inputText: true, metadata: true }
                });
                if (!row?.inputText) return;
                await trackGraphExtraction(analysisId, async () => {
                    const resolvedConfig = providerConfig || await resolveProviderForUser(userId, row.metadata?.promptSettings);
                    return withWorkerBudget(null, () => extractGraph(row.inputText, projectId, undefined, resolvedConfig, analysisId));
                });
            } catch (err) {
                log.error({ msg: 'Local graph extraction failed', analysisId, projectId, error: err.message });
            }
        })());
        return { queued: true, inProcess: true };
    }

    try {
        const traceCtx = getActiveTraceContext();
        const activeTraceparent = traceCtx ? formatTraceparent(traceCtx) : null;
        const graphDispatchId = crypto.randomUUID();
        const graphEnvelope = buildWorkerEnvelope(OUTBOX_EVENT_TYPES.GRAPH_EXTRACT, {
            analysisId,
            projectId,
            userId,
            dispatchId: graphDispatchId,
            ...(traceId && { traceId }),
            ...(activeTraceparent && { traceparent: activeTraceparent })
        });

        if (driver === 'postgres') {
            await enqueuePostgresWorkerJob({
                jobType: 'graph.extract',
                analysisId,
                idempotencyKey: graphDispatchId,
                payload: graphEnvelope
            });
            log.info({ msg: 'Graph extraction job queued in PostgreSQL SKIP LOCKED driver', analysisId, projectId, dispatchId: graphDispatchId, traceId });
            return { queued: true, driver: 'postgres', dispatchId: graphDispatchId };
        }

        if (prisma.outboxEvent?.create) {
            await recordOutboxEvent(prisma, {
                eventType: OUTBOX_EVENT_TYPES.GRAPH_EXTRACT,
                aggregateId: analysisId,
                dispatchId: graphDispatchId,
                payload: graphEnvelope,
                traceContext: traceCtx
            });
        }

        const baseUrl = BACKEND_URL.replace(/\/$/, "");
        const result = await withWorkerBudget(null, () => withProviderDeadline(() => qstashClient.publishJSON({
            url: `${baseUrl}/api/worker/extract-graph`,
            headers: injectTraceHeaders({ 'Upstash-Deduplication-Id': graphDispatchId }),
            body: graphEnvelope,
            retries: GRAPH_JOB_RETRIES
        }), 10000));
        await markOutboxEventPublishedByDispatch(graphDispatchId);
        log.info({ msg: 'Graph extraction job sent to QStash', jobId: result.messageId, analysisId, projectId, traceId });
        return { queued: true, messageId: result.messageId };
    } catch (error) {
        await markGraphStatus(analysisId, 'FAILED', 'The build could not be started.');
        throw error;
    }
};

/**
 * Dispatch durable async vector backfill for active KnowledgeChunk rows created without embeddings
 * during transient provider errors on finalization.
 */
export const enqueueKnowledgeBackfill = async ({ analysisId, projectId = null, userId, traceId = null }) => {
    if (!analysisId || !userId) return { queued: false };
    const driver = resolveQueueDriver();
    const useMockQueue = driver === 'local' || (driver === 'qstash' && (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test'));
    if (driver === 'qstash' && !useMockQueue && !BACKEND_URL) {
        throw new Error('BACKEND_URL is not defined');
    }

    if (useMockQueue) {
        trackLocalJob((async () => {
            try {
                const { backfillMissingChunkVectors } = await import('./knowledge/embeddingService.js');
                await withWorkerBudget(null, () => backfillMissingChunkVectors({ analysisId, limit: 50 }));
            } catch (err) {
                log.error({ msg: 'Local knowledge backfill failed', analysisId, projectId, error: err.message });
            }
        })());
        return { queued: true, inProcess: true };
    }

    const traceCtx = getActiveTraceContext();
    const activeTraceparent = traceCtx ? formatTraceparent(traceCtx) : null;
    const backfillDispatchId = crypto.randomUUID();
    const backfillEnvelope = buildWorkerEnvelope(OUTBOX_EVENT_TYPES.KNOWLEDGE_BACKFILL, {
        analysisId,
        ...(projectId ? { projectId } : {}),
        userId,
        dispatchId: backfillDispatchId,
        ...(traceId && { traceId }),
        ...(activeTraceparent && { traceparent: activeTraceparent })
    });

    if (driver === 'postgres') {
        await enqueuePostgresWorkerJob({
            jobType: 'knowledge.backfill',
            analysisId,
            idempotencyKey: backfillDispatchId,
            payload: backfillEnvelope
        });
        log.info({ msg: 'Knowledge vector backfill job queued in PostgreSQL SKIP LOCKED driver', analysisId, projectId, dispatchId: backfillDispatchId, traceId });
        return { queued: true, driver: 'postgres', dispatchId: backfillDispatchId };
    }

    if (prisma.outboxEvent?.create) {
        await recordOutboxEvent(prisma, {
            eventType: OUTBOX_EVENT_TYPES.KNOWLEDGE_BACKFILL,
            aggregateId: analysisId,
            dispatchId: backfillDispatchId,
            payload: backfillEnvelope,
            traceContext: traceCtx
        });
    }

    const baseUrl = BACKEND_URL.replace(/\/$/, "");
    const result = await withWorkerBudget(null, () => withProviderDeadline(() => qstashClient.publishJSON({
        url: `${baseUrl}/api/worker/backfill-knowledge`,
        headers: injectTraceHeaders({ 'Upstash-Deduplication-Id': backfillDispatchId }),
        body: backfillEnvelope,
        retries: 2
    }), 10000));
    await markOutboxEventPublishedByDispatch(backfillDispatchId);
    log.info({ msg: 'Knowledge vector backfill job sent to QStash', jobId: result.messageId, analysisId, projectId, traceId });
    return { queued: true, messageId: result.messageId };
};

/**
 * Poll a job's status and, once finished, its result.
 *
 * `userId` is required and filtered in the query. This looked up the row by id alone, and
 * the row it returns carries `resultJson` — the entire generated SRS. Any authenticated
 * caller who had an analysis id could therefore read another user's whole document through
 * the polling endpoint, while every other read path (`getAnalysisById`) checked ownership.
 * Analysis ids are not a secret: they sit in URLs, in `sra.config.json`, and in the
 * traceability records the CLI publishes.
 *
 * An id belonging to someone else is reported as `unknown`, exactly like an id that does
 * not exist — a "not yours" answer would still confirm the id is real.
 */
export const getJobStatus = async (jobId, userId) => {
    if (!userId) throw new Error('getJobStatus requires a userId');

    const analysis = await prisma.analysis.findFirst({
        where: {
            id: jobId,
            ...analysisAccessWhere(userId)
        },
        select: {
            status: true,
            resultQuality: true,
            resultJson: true,
            metadata: true,
            id: true
        }
    });
    if (!analysis) return { status: 'unknown' };
    const { metadata, ...result } = analysis;
    const stage = result.status === 'COMPLETED' ? 'completed'
        : result.status === 'FAILED' ? 'failed'
        : metadata?.checkpointStage || (
            result.status === 'PENDING' ? 'queued'
            : result.status === 'IN_PROGRESS' ? 'running'
            : null
        );
    return {
        ...result,
        result: result.resultJson,
        stage,
        ...(result.status === 'FAILED' && failureDetails(metadata))
    };
};
