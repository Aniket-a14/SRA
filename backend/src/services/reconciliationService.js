import prisma from '../config/prisma.js';
import logger from '../config/logger.js';
import { purgeExpiredDeletions } from './auth/accountDeletionService.js';
import { billingRecordCutoff } from './billing/refundPolicy.js';
import { reconcileOutboxEvents } from './outboxRelayService.js';

import {
    STALE_IN_PROGRESS_THRESHOLD_MS, JOB_INTERRUPTED, currentAnalysisWorkerJob, failInterruptedJob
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
    // All claims belong to the PostgreSQL worker, which reclaims expired leases
    // with attempts remaining and dead-letters exhausted ones. Exclude owned
    // rows before the limit so they cannot block later abandoned analyses.
    const stale = await prisma.$queryRaw`
        SELECT a."id", a."userId", a."status", a."updatedAt", a."stateVersion", a."resultQuality", a."metadata"
        FROM "Analysis" a
        LEFT JOIN ${currentAnalysisWorkerJob}
        WHERE a."status" IN ('PENDING', 'IN_PROGRESS')
          AND a."updatedAt" < ${staleBefore}
          AND (current_job."status" IS NULL OR current_job."status" NOT IN ('PENDING', 'FAILED', 'CLAIMED', 'DEAD'))
        ORDER BY a."updatedAt", a."id"
        LIMIT 100
    `.catch((error) => {
        logger.warn({ msg: '[Reconciliation] Could not verify stale analysis dispatches', error: error.message });
        return [];
    });

    let count = 0;
    for (const analysis of stale) {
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

/**
 * Billing event records (one row per payment, renewal, refund or dispute notice we processed) are
 * kept 7 years, as the Privacy page says, and then deleted. They hold no card data and no content,
 * and deleting an account does not touch them.
 */
export const pruneBillingEvents = async (now = new Date()) => {
    if (!prisma.billingWebhookEvent?.deleteMany) return 0;
    const cutoff = billingRecordCutoff(now);
    const { count } = await prisma.billingWebhookEvent.deleteMany({
        where: { processedAt: { lt: cutoff } }
    });
    if (count > 0) {
        logger.info({ msg: '[Reconciliation] Pruned billing event records past retention', count, cutoff });
    }
    return count;
};

// How long audit records are kept. Long enough to investigate an incident nobody noticed
// at the time, short enough that the trail does not itself become an unbounded store of
// personal data — an audit log retained forever is its own GDPR problem, since it holds IP
// addresses and user agents.
export const AUDIT_LOG_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

// Records written for an organization are kept 7 years, the same as billing records, because
// regulated companies are asked for that trail by their own auditors. They still end: the
// organization's own settings and the Privacy page both state the period.
export const ORG_AUDIT_LOG_RETENTION_YEARS = 7;

export const orgAuditLogCutoff = (now = new Date()) => {
    const cutoff = new Date(now.getTime());
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - ORG_AUDIT_LOG_RETENTION_YEARS);
    return cutoff;
};

/**
 * Drops audit records past the retention window: 90 days for personal records, 7 years for
 * records that belong to an organization. A record whose organization was deleted loses its
 * organization link and falls back to the 90 day rule.
 */
export const pruneAuditLog = async (now = new Date()) => {
    const cutoff = new Date(now.getTime() - AUDIT_LOG_RETENTION_MS);
    const orgCutoff = orgAuditLogCutoff(now);

    const { count } = await prisma.auditLog.deleteMany({
        where: {
            OR: [
                { organizationId: null, createdAt: { lt: cutoff } },
                { organizationId: { not: null }, createdAt: { lt: orgCutoff } }
            ]
        }
    });

    if (count > 0) {
        logger.info({ msg: '[Reconciliation] Pruned expired audit records', count, cutoff, orgCutoff });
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
    const billingEventsPruned = await pruneBillingEvents().catch(() => 0);
    const semanticCachePruned = await pruneSemanticCache();
    await pruneCollabSyncReceipts().catch(() => 0);
    // Allowance ledger rows past twice the 24h window can no longer affect any limit.
    if (prisma.analysisAllowanceUse?.deleteMany) {
        const { pruneAllowanceUses } = await import('./planService.js');
        await pruneAllowanceUses().catch(() => 0);
    }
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
        billingEventsPruned,
        semanticCachePruned,
        deletionsDue,
        accountsPurged,
        ...(backfilledChunks > 0 ? { backfilledChunks } : {}),
        ...(outbox ? { outbox } : {})
    };
};
