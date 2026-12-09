import prisma from '../config/prisma.js';
import logger from '../config/logger.js';
import { Prisma } from '../generated/prisma/index.js';
import { invalidateVersionedUserCache, userAnalysesCacheKeys } from '../utils/userCache.js';
import { publishProgress } from './progressService.js';
import { ErrorCodes } from '../utils/errorCodes.js';

export const ACTIVE_ANALYSIS_STATES = ['PENDING', 'IN_PROGRESS'];
export const STALE_IN_PROGRESS_THRESHOLD_MS = 30 * 60 * 1000;
export const JOB_INTERRUPTED = 'The background worker was interrupted. Resume the analysis to continue.';
export const HANDOFF_FAILED = 'The worker could not queue the next step. Resume the analysis to continue.';

// Both recovery sweeps must agree on which job owns an analysis. Dispatch IDs
// are unique. Legacy rows without one use their most recently enqueued job.
export const currentAnalysisWorkerJob = Prisma.sql`
    LATERAL (
        SELECT j."status", j."deadLetterReason"
        FROM "worker_jobs" j
        WHERE j."analysisId" = a."id"
          AND j."jobType" IN ('analysis.run', 'analysis.continuation')
          AND j."idempotencyKey" = COALESCE(NULLIF(a."metadata"->>'workerDispatchId', ''), j."idempotencyKey")
        ORDER BY j."createdAt" DESC, j."id" DESC
        LIMIT 1
    ) current_job ON TRUE
`;

export const leaseAborted = (message) => Object.assign(new Error(message), {
    code: 'LEASE_ABORTED',
    supersededExecution: true,
    statusCode: 409
});

export function failureDetails(metadata = {}) {
    return {
        failureReason: metadata?.userFriendlyError || metadata?.failureReason || null,
        failureCode: metadata?.failureCode || null,
        retryable: Boolean(metadata?.retryable),
        resumable: Boolean(metadata?.resumable)
    };
}

export async function invalidateAnalysisList(userId) {
    if (!userId) return;
    await invalidateVersionedUserCache(userAnalysesCacheKeys(userId));
}

/** Compare the snapshot with the live row so a late delivery cannot fail a newer run. */
export async function failInterruptedJob(row, message, client = prisma) {
    const { checkpointStage: _clearedStage, ...metadata } = row.metadata || {};
    const resultQuality = row.resultQuality === 'PARTIAL' ? 'PARTIAL' : 'NONE';
    // Even before the first checkpoint, a failed dispatch can retry the same record.
    const resumable = true;
    const hasStateVersion = typeof row.stateVersion === 'number';
    const { count } = await client.analysis.updateMany({
        where: {
            id: row.id,
            ...(row.userId ? { userId: row.userId } : {}),
            status: row.status,
            ...(hasStateVersion
                ? { stateVersion: row.stateVersion }
                : { updatedAt: row.updatedAt, ...(row.metadata && { metadata: { equals: row.metadata } }) })
        },
        data: {
            status: 'FAILED',
            resultQuality,
            ...(hasStateVersion && { stateVersion: { increment: 1 } }),
            title: 'Analysis interrupted',
            metadata: {
                ...metadata, resumable, retryable: true, failureReason: message,
                userFriendlyError: message, failureCode: ErrorCodes.SERVICE_UNAVAILABLE
            }
        }
    });
    if (count) {
        const sId = row.suiteId || metadata?.promptSettings?.suiteId;
        const sSlot = row.suiteSlotKey || metadata?.promptSettings?.suiteSlotKey;
        if (sId && sSlot) {
            await import('./suiteChainService.js')
                .then((m) => m.syncFailedAnalysisWithSuite({ analysisId: row.id, suiteId: sId, slotKey: sSlot, reason: message, client }))
                .catch(() => {});
        }
        // These side effects report a state transition the database already committed.
        const notifications = await Promise.allSettled([
            invalidateAnalysisList(row.userId),
            publishProgress(row.id, { stage: 'failed', terminal: true, status: 'FAILED', resultQuality, resumable, message, dispatchId: metadata.workerDispatchId ?? null })
        ]);
        for (const notification of notifications) {
            if (notification.status === 'rejected') {
                logger.warn({ msg: 'Could not notify clients of interrupted analysis', analysisId: row.id, error: notification.reason?.message });
            }
        }
    }
    return count;
}
