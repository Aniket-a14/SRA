import 'dotenv/config';
import app from './app.js';
import prisma from './config/prisma.js';
import { getRedisClient } from './config/redis.js';
import { runReconciliation } from './services/reconciliationService.js';
import { maybeReconcile } from './services/opportunisticReconcile.js';
import { drainLocalWorkerJobs, runOutboxRelayCycle } from './services/queueService.js';
import { resolveQueueDriver, startPostgresWorkerLoop, extendPostgresWorkerJobLease } from './services/postgresWorkerQueue.js';
import { performAnalysis } from './services/analysisService.js';
import { resolveAnalysisAccess, resolveProjectAccess } from './utils/ownership.js';
import { hasMinimumRole } from './contracts/collab.js';
import { withWorkerBudget } from './utils/providerDeadline.js';
import { extractGraph } from './services/knowledge/graphService.js';
import { trackGraphExtraction } from './services/knowledge/graphStatus.js';
import { backfillMissingChunkVectors } from './services/knowledge/embeddingService.js';
import { resolveProviderForUser } from './services/providers/providerKeyService.js';
import { failInterruptedJob } from './services/analysisJobState.js';
import { flushSpans } from './telemetry/otel.js';
import { validateEnv } from './config/env.js';
import { markShuttingDown } from './routes/healthRoutes.js';

const PORT = process.env.PORT || 3000;
const SERVICE_ROLE = process.env.SERVICE_ROLE || 'all';

// Startup Validation (Hardening)
validateEnv();

const server = app.listen(PORT, () => {
    console.log(`Server running on port ${PORT} (role=${SERVICE_ROLE})`);
});

let outboxTimer;
let reconciliationTimer;
let postgresWorkerHandle = null;
let drainingOutbox = false;

// Run background sweeps & outbox relay only in worker / combined instances — never inside pure API instances.
if (SERVICE_ROLE !== 'api') {
    const queueDriver = resolveQueueDriver();
    if (queueDriver === 'postgres') {
        startPostgresWorkerLoop({
            onJob: async (job, { workerId, claimToken } = {}) => {
                const payload = job.payload || {};
                const analysisId = payload.analysisId || job.analysisId;
                const userId = payload.userId;
                const ownerToken = claimToken || job.lockedBy || workerId;
                if (!analysisId || !userId) return;

                const leaseAbort = new AbortController();
                const leaseTimer = ownerToken
                    ? setInterval(async () => {
                        try {
                            const leaseRes = await extendPostgresWorkerJobLease({ jobId: job.id, claimToken: ownerToken });
                            if (!leaseRes?.count) {
                                leaseAbort.abort(new Error('Worker lease ownership lost'));
                            }
                        } catch {
                            // Transient heartbeat query error will retry before TTL expires
                        }
                    }, 30000)
                    : null;
                leaseTimer?.unref?.();

                try {
                    if (job.jobType === 'graph.extract') {
                        const projectId = payload.projectId;
                        if (!projectId) return;
                        const row = await prisma.analysis.findFirst({
                            where: { id: analysisId },
                            select: { userId: true, inputText: true, metadata: true, projectId: true }
                        });
                        if (!row?.inputText || (row.projectId && row.projectId !== projectId)) return;
                        const access = await resolveProjectAccess(projectId, userId).catch(() => null);
                        if (!access || (!hasMinimumRole(access.role, 'EDITOR') && row.userId !== userId)) return;
                        await trackGraphExtraction(analysisId, async () => {
                            const providerConfig = process.env.MOCK_AI === 'true'
                                ? { provider: 'GEMINI', apiKey: null, modelName: null, userId }
                                : await resolveProviderForUser(userId, row.metadata?.promptSettings);
                            return withWorkerBudget(null, () => extractGraph(row.inputText, projectId, undefined, providerConfig, analysisId));
                        }, { finalAttempt: !(job.attempts < job.maxAttempts) });
                        return;
                    }

                    if (job.jobType === 'knowledge.backfill') {
                        const row = await prisma.analysis.findFirst({
                            where: { id: analysisId },
                            select: { userId: true }
                        });
                        if (!row) return;
                        if (row.userId !== userId) {
                            const access = await resolveAnalysisAccess(analysisId, userId).catch(() => null);
                            if (!access || !hasMinimumRole(access.role, 'EDITOR')) return;
                        }
                        await withWorkerBudget(null, () => backfillMissingChunkVectors({ analysisId, limit: 50 }));
                        return;
                    }

                    const row = await prisma.analysis.findUnique({ where: { id: analysisId } });
                    if (!row || !row.inputText) return;

                    if (row.userId !== userId) {
                        const access = await resolveAnalysisAccess(analysisId, userId).catch(() => null);
                        if (!access || !hasMinimumRole(access.role, 'EDITOR')) {
                            await failInterruptedJob(row, 'Editor access was revoked before execution.').catch(() => {});
                            return;
                        }
                    }

                    const metadata = row.metadata || {};
                    if (payload.dispatchId && metadata.workerDispatchId && metadata.workerDispatchId !== payload.dispatchId) {
                        return;
                    }

                    const isLeaseRetry = Boolean(
                        payload.dispatchId
                        && metadata.workerDispatchId === payload.dispatchId
                        && metadata.workerDispatchClaimed === true
                        && row.status === 'IN_PROGRESS'
                    );
                    const allowedStatus = (payload.continuation || isLeaseRetry) ? 'IN_PROGRESS' : 'PENDING';
                    if (row.status !== allowedStatus) return;

                    const hasStateVersion = typeof row.stateVersion === 'number';
                    const claim = await prisma.analysis.updateMany({
                        where: {
                            id: analysisId,
                            status: allowedStatus,
                            ...(hasStateVersion ? { stateVersion: row.stateVersion } : { updatedAt: row.updatedAt })
                        },
                        data: {
                            status: 'IN_PROGRESS',
                            ...(hasStateVersion && { stateVersion: { increment: 1 } }),
                            metadata: { ...metadata, workerDispatchClaimed: true, workerExecutionToken: ownerToken }
                        }
                    });
                    if (!claim?.count) {
                        return;
                    }

                    await performAnalysis(
                        userId,
                        row.inputText,
                        row.projectId,
                        row.parentId,
                        row.rootId,
                        metadata.promptSettings || {},
                        analysisId,
                        { executionToken: ownerToken, signal: leaseAbort.signal }
                    );
                } finally {
                    if (leaseTimer) clearInterval(leaseTimer);
                }
            }
        }).then((handle) => {
            postgresWorkerHandle = handle;
        }).catch((err) => {
            console.error('[PostgresWorker] Failed to start:', err.message);
        });
    }
    const RECONCILIATION_INTERVAL_MS = 15 * 60 * 1000;
    const enableLocalSweep = process.env.ENABLE_LOCAL_CRON === 'true'
        || ((process.env.MOCK_QSTASH === 'true' || process.env.NODE_ENV === 'development') && !process.env.REDIS_URL);
    if (enableLocalSweep || process.env.REDIS_URL) {
        reconciliationTimer = setInterval(() => {
            const job = process.env.REDIS_URL && process.env.ENABLE_LOCAL_CRON !== 'true'
                ? maybeReconcile()
                : runReconciliation();
            job.catch(err => console.error('[Reconciliation] Sweep failed:', err.message));
        }, RECONCILIATION_INTERVAL_MS);
        reconciliationTimer.unref();
    }

    const enableOutboxLoop = process.env.OUTBOX_RELAY_ENABLED === 'true'
        || (SERVICE_ROLE === 'worker' && process.env.MOCK_QSTASH !== 'true' && Boolean(process.env.BACKEND_URL));
    if (enableOutboxLoop) {
        const pollMs = Math.max(1000, Number(process.env.OUTBOX_POLL_INTERVAL_MS) || 5000);
        outboxTimer = setInterval(() => {
            if (drainingOutbox) return;
            drainingOutbox = true;
            runOutboxRelayCycle()
                .catch(err => console.error('[OutboxRelay] Cycle failed:', err.message))
                .finally(() => { drainingOutbox = false; });
        }, pollMs);
        outboxTimer.unref();
    }
}

// Graceful Shutdown — cleanly close all connections with load balancer draining
const gracefulShutdown = async (signal) => {
    console.log(`${signal} signal received: initiating graceful shutdown`);
    markShuttingDown();
    if (outboxTimer) clearInterval(outboxTimer);
    if (reconciliationTimer) clearInterval(reconciliationTimer);
    if (postgresWorkerHandle) await postgresWorkerHandle.stop().catch(() => {});

    // 1. Drain window (2s) + await any in-process MOCK_QSTASH jobs + flush OTel spans
    await Promise.all([
        new Promise(resolve => setTimeout(resolve, 2000)),
        drainLocalWorkerJobs(25000),
        flushSpans()
    ]);

    server.close(async () => {
        console.log('HTTP server closed. Disconnecting backing stores...');
        try {
            await prisma.$disconnect();
            console.log('Prisma disconnected');
        } catch (e) {
            console.error('Prisma disconnect error:', e.message);
        }
        try {
            const redis = getRedisClient();
            if (redis) {
                await redis.quit();
                console.log('Redis disconnected');
            }
        } catch (e) {
            console.error('Redis disconnect error:', e.message);
        }
        process.exit(0);
    });

    // Force exit fallback timeout (35s) allowing in-flight streaming/analyses to drain
    setTimeout(() => {
        console.error('Forced shutdown after 35s timeout');
        process.exit(1);
    }, 35000);
};

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
