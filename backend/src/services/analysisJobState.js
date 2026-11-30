import prisma from '../config/prisma.js';
import { getRedisClient } from '../config/redis.js';
import { publishProgress } from './progressService.js';
import { ErrorCodes } from '../utils/errorCodes.js';

export const ACTIVE_ANALYSIS_STATES = ['PENDING', 'IN_PROGRESS'];
export const STALE_IN_PROGRESS_THRESHOLD_MS = 30 * 60 * 1000;
export const JOB_INTERRUPTED = 'The background worker was interrupted. Resume the analysis to continue.';
export const HANDOFF_FAILED = 'The worker could not queue the next step. Resume the analysis to continue.';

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
    try {
        const redis = getRedisClient();
        if (!redis) return;
        if (typeof redis.incr === 'function') {
            await redis.incr(`user:analyses:ver:${userId}`).catch(() => {});
        }
        await redis.del?.(`user:analyses:v2:${userId}`);
    } catch { /* Cache invalidation is best effort. */ }
}

/** Compare the snapshot with the live row so a late delivery cannot fail a newer run. */
export async function failInterruptedJob(row, message) {
    const { checkpointStage: _clearedStage, ...metadata } = row.metadata || {};
    const resultQuality = row.resultQuality === 'PARTIAL' ? 'PARTIAL' : 'NONE';
    // Even before the first checkpoint, a failed dispatch can retry the same record.
    const resumable = true;
    const hasStateVersion = typeof row.stateVersion === 'number';
    const { count } = await prisma.analysis.updateMany({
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
        await Promise.all([
            invalidateAnalysisList(row.userId),
            publishProgress(row.id, { stage: 'failed', terminal: true, status: 'FAILED', resultQuality, resumable, message, dispatchId: metadata.workerDispatchId ?? null })
        ]);
    }
    return count;
}
