import prisma from '../config/prisma.js';
import logger from '../config/logger.js';
import { purgeExpiredDeletions } from './auth/accountDeletionService.js';
import { reconcileOutboxEvents } from './outboxRelayService.js';

import {
    ACTIVE_ANALYSIS_STATES, STALE_IN_PROGRESS_THRESHOLD_MS, JOB_INTERRUPTED, failInterruptedJob
} from './analysisJobState.js';

export { STALE_IN_PROGRESS_THRESHOLD_MS };

// A DRAFT row is only ever deleted by performAnalysis's success path when it's
// successfully converted into a real analysis (analysisService.js). One that's still
// DRAFT after 24h was abandoned by the user (or its conversion attempt failed before
// reaching that cleanup step) and is safe to prune.
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;

/** Force-transitions PENDING/IN_PROGRESS rows stuck past the worker's realistic worst-case runtime to FAILED. */
export const reconcileStaleInProgress = async () => {
    const staleBefore = new Date(Date.now() - STALE_IN_PROGRESS_THRESHOLD_MS);

    // Update a bounded batch. Each write compares its snapshot so a worker that
    // made progress or was resumed after the read keeps ownership of its row.
    const stale = await prisma.analysis.findMany({
        where: { status: { in: ACTIVE_ANALYSIS_STATES }, updatedAt: { lt: staleBefore } },
        select: { id: true, userId: true, status: true, updatedAt: true, resultQuality: true, metadata: true },
        orderBy: { updatedAt: 'asc' },
        take: 100
    });
    let activeDispatchIds = new Set();
    const dispatchCandidates = stale.map((a) => a.metadata?.workerDispatchId).filter(Boolean);
    if (dispatchCandidates.length > 0 && typeof prisma.workerJob?.findMany === 'function') {
        const now = new Date();
        const liveJobs = await prisma.workerJob.findMany({
            where: {
                idempotencyKey: { in: dispatchCandidates },
                OR: [
                    { status: { in: ['PENDING', 'FAILED'] } },
                    { status: 'CLAIMED', lockedUntil: { gt: now } }
                ]
            },
            select: { idempotencyKey: true }
        }).catch(() => []);
        activeDispatchIds = new Set(liveJobs.map((j) => j.idempotencyKey));
    }

    let count = 0;
    for (const analysis of stale) {
        const dispatchId = analysis.metadata?.workerDispatchId;
        if (dispatchId && activeDispatchIds.has(dispatchId)) {
            continue;
        }
        count += await failInterruptedJob(analysis, JOB_INTERRUPTED);
    }

    if (count > 0) {
        logger.warn({ msg: '[Reconciliation] Force-failed stale active analyses', count, staleBefore });
    }
    return count;
};

/** Deletes DRAFT rows that were never promoted to PENDING within the TTL window. */
export const pruneOrphanedDrafts = async () => {
    const staleBefore = new Date(Date.now() - DRAFT_TTL_MS);

    const { count } = await prisma.analysis.deleteMany({
        where: { status: 'DRAFT', createdAt: { lt: staleBefore } }
    });

    if (count > 0) {
        logger.info({ msg: '[Reconciliation] Pruned orphaned draft analyses', count, staleBefore });
    }
    return count;
};

// How long audit records are kept. Long enough to investigate an incident nobody noticed
// at the time, short enough that the trail does not itself become an unbounded store of
// personal data — an audit log retained forever is its own GDPR problem, since it holds IP
// addresses and user agents.
export const AUDIT_LOG_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** Drops audit records past the retention window. */
export const pruneAuditLog = async () => {
    const cutoff = new Date(Date.now() - AUDIT_LOG_RETENTION_MS);

    const { count } = await prisma.auditLog.deleteMany({
        where: { createdAt: { lt: cutoff } }
    });

    if (count > 0) {
        logger.info({ msg: '[Reconciliation] Pruned expired audit records', count, cutoff });
    }
    return count;
};

export const SEMANTIC_CACHE_RETENTION_MS = 60 * 24 * 60 * 60 * 1000;

/** Drops expired semantic refinement cache entries past retention window. */
export const pruneSemanticCache = async () => {
    if (!prisma.semanticPipelineCache?.deleteMany) return 0;
    const cutoff = new Date(Date.now() - SEMANTIC_CACHE_RETENTION_MS);
    const { count } = await prisma.semanticPipelineCache.deleteMany({
        where: { lastHitAt: { lt: cutoff } }
    });
    if (count > 0) {
        logger.info({ msg: '[Reconciliation] Pruned expired SemanticPipelineCache entries', count, cutoff });
    }
    return count;
};

export const COLLAB_RECEIPT_RETENTION_MS = 24 * 60 * 60 * 1000;

/** Drops expired collaborative sync idempotency receipts past the 24h retry window. */
export const pruneCollabSyncReceipts = async () => {
    if (!prisma.collabSyncReceipt?.deleteMany) return 0;
    const cutoff = new Date(Date.now() - COLLAB_RECEIPT_RETENTION_MS);
    const { count } = await prisma.collabSyncReceipt.deleteMany({
        where: { createdAt: { lt: cutoff } }
    });
    if (count > 0) {
        logger.info({ msg: '[Reconciliation] Pruned expired collab sync receipts', count, cutoff });
    }
    return count;
};

export const runReconciliation = async () => {
    // Run retention work first. A slow batch of stale workers must not postpone it.
    const { due: deletionsDue, purged: accountsPurged } = await purgeExpiredDeletions();
    let outbox;
    if (prisma.outboxEvent?.findMany || prisma.outboxEvent?.deleteMany) {
        const { publishQStashMessage } = await import('./queueService.js');
        outbox = await reconcileOutboxEvents(publishQStashMessage).catch(() => ({ claimed: 0, published: 0, pruned: 0 }));
    }
    const auditPruned = await pruneAuditLog();
    const semanticCachePruned = await pruneSemanticCache();
    await pruneCollabSyncReceipts().catch(() => 0);
    let backfilledChunks = 0;
    if (process.env.MOCK_AI !== 'true' && (prisma.knowledgeChunk || prisma.$queryRaw)) {
        const { backfillMissingChunkVectors } = await import('./knowledge/embeddingService.js');
        const backfillRes = await backfillMissingChunkVectors({ limit: 20 }).catch(() => ({ updated: 0 }));
        backfilledChunks = backfillRes?.updated || 0;
    }
    const [failedCount, prunedCount] = await Promise.all([
        reconcileStaleInProgress(),
        pruneOrphanedDrafts()
    ]);

    return {
        failedCount,
        prunedCount,
        auditPruned,
        semanticCachePruned,
        deletionsDue,
        accountsPurged,
        ...(backfilledChunks > 0 ? { backfilledChunks } : {}),
        ...(outbox ? { outbox } : {})
    };
};
