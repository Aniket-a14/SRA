import crypto from 'crypto';
import pg from 'pg';
import prisma from '../config/prisma.js';
import logger from '../config/logger.js';
import { failInterruptedJob } from './analysisJobState.js';

export const POSTGRES_QUEUE_CHANNEL = 'sra_job_enqueued';

/**
 * Determine active queue driver cleanly:
 * - 'local' when MOCK_QSTASH=true
 * - 'postgres' when QUEUE_DRIVER=postgres (self-hosted/Docker, zero SaaS/idle polling)
 * - 'qstash' default for Vercel serverless compatibility
 */
export function resolveQueueDriver() {
    if (process.env.MOCK_QSTASH === 'true') return 'local';
    const explicit = String(process.env.QUEUE_DRIVER || '').toLowerCase().trim();
    if (explicit === 'postgres' || explicit === 'pg') return 'postgres';
    if (explicit === 'local') return 'local';
    return 'qstash';
}

/**
 * Enqueue an idempotent durable job in PostgreSQL and send a zero-cost `NOTIFY`
 * so sleeping self-hosted workers wake immediately without idle polling.
 */
export async function enqueuePostgresWorkerJob({
    jobType = 'analysis.run',
    analysisId = null,
    idempotencyKey,
    payload,
    priority = 100,
    maxAttempts = 3,
    client = prisma
}) {
    if (!idempotencyKey) {
        throw new Error('idempotencyKey is required for Postgres worker jobs');
    }

    const job = await client.workerJob.upsert({
        where: { idempotencyKey },
        create: {
            jobType,
            analysisId,
            idempotencyKey,
            priority,
            maxAttempts,
            status: 'PENDING',
            payload: payload ?? {}
        },
        update: {}
    });

    if (typeof client.$queryRaw === 'function') {
        await client.$queryRaw`SELECT 1 FROM (SELECT pg_notify(${POSTGRES_QUEUE_CHANNEL}, ${job.id})) AS _n`.catch((err) => {
            logger.warn?.({ msg: '[PostgresWorker] pg_notify failed; falling back to safety sweep', jobId: job.id, error: err?.message });
        });
    }

    return job;
}

/**
 * Atomically claim the next ready job using `FOR UPDATE SKIP LOCKED`, also reclaiming
 * stale expired leases from crashed workers. Zero Redis commands required.
 */
export async function claimNextPostgresWorkerJob({
    workerId = `worker-${process.pid}`,
    leaseMs = 120000,
    client = prisma
} = {}) {
    if (typeof client?.$transaction !== 'function') return null;

    const claimToken = `${workerId}:${crypto.randomUUID()}`;
    return client.$transaction(async (tx) => {
        const rows = await tx.$queryRaw`
            WITH dead_lettered AS (
                UPDATE "worker_jobs"
                SET "status" = 'DEAD',
                    "deadLetterReason" = 'Worker lease expired on final attempt',
                    "lockedBy" = NULL,
                    "lockedUntil" = NULL,
                    "updatedAt" = NOW()
                WHERE "status" = 'CLAIMED'
                  AND "lockedUntil" < NOW()
                  AND "attempts" >= "maxAttempts"
                RETURNING "id"
            ),
            reclaimed AS (
                UPDATE "worker_jobs"
                SET "status" = 'PENDING', "lockedBy" = NULL, "lockedUntil" = NULL
                WHERE "status" = 'CLAIMED'
                  AND "lockedUntil" < NOW()
                  AND "attempts" < "maxAttempts"
                RETURNING "id"
            ),
            candidate AS (
                SELECT "id"
                FROM "worker_jobs"
                WHERE "status" IN ('PENDING', 'FAILED')
                  AND "availableAt" <= NOW()
                  AND "attempts" < "maxAttempts"
                ORDER BY "priority" ASC, "createdAt" ASC
                FOR UPDATE SKIP LOCKED
                LIMIT 1
            )
            UPDATE "worker_jobs" j
            SET "status" = 'CLAIMED',
                "lockedBy" = ${claimToken},
                "lockedUntil" = NOW() + (${Math.max(5000, leaseMs)} * INTERVAL '1 millisecond'),
                "attempts" = j."attempts" + 1,
                "updatedAt" = NOW()
            FROM candidate
            WHERE j."id" = candidate."id"
            RETURNING j.*;
        `;

        return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    });
}

export async function completePostgresWorkerJob(jobIdOrOpts, workerIdArg = null, clientArg = prisma) {
    const opts = (jobIdOrOpts && typeof jobIdOrOpts === 'object')
        ? jobIdOrOpts
        : { jobId: jobIdOrOpts, claimToken: workerIdArg, client: clientArg };
    const { jobId, claimToken = opts.workerId || null, client = prisma } = opts;

    if (claimToken && typeof client.workerJob?.updateMany === 'function') {
        const res = await client.workerJob.updateMany({
            where: { id: jobId, lockedBy: claimToken, status: 'CLAIMED' },
            data: {
                status: 'COMPLETED',
                completedAt: new Date(),
                lockedBy: null,
                lockedUntil: null
            }
        });
        return { count: res.count };
    }
    return client.workerJob.update({
        where: { id: jobId },
        data: {
            status: 'COMPLETED',
            completedAt: new Date(),
            lockedBy: null,
            lockedUntil: null
        }
    });
}

export async function extendPostgresWorkerJobLease({ jobId, claimToken, workerId, leaseMs = 120000, client = prisma }) {
    const ownerToken = claimToken || workerId;
    if (!ownerToken || typeof client?.workerJob?.updateMany !== 'function') return { count: 0 };
    return client.workerJob.updateMany({
        where: { id: jobId, lockedBy: ownerToken, status: 'CLAIMED' },
        data: {
            lockedUntil: new Date(Date.now() + Math.max(15000, leaseMs)),
            updatedAt: new Date()
        }
    });
}

export async function failPostgresWorkerJob(jobId, errorMessage, clientOrOpts = prisma) {
    const isClient = typeof clientOrOpts?.workerJob?.findUnique === 'function';
    const client = isClient ? clientOrOpts : (clientOrOpts?.client || prisma);
    const claimToken = isClient ? null : (clientOrOpts?.claimToken || null);

    const current = await client.workerJob.findUnique({ where: { id: jobId } });
    if (!current) return null;
    if (claimToken && (current.status !== 'CLAIMED' || current.lockedBy !== claimToken)) {
        return null;
    }

    const exhausted = current.attempts >= current.maxAttempts;
    const backoffMs = Math.min(60000, 2000 * Math.pow(2, Math.max(0, current.attempts - 1)));
    const nextStatus = exhausted ? 'DEAD' : 'FAILED';
    const nextData = {
        status: nextStatus,
        lockedBy: null,
        lockedUntil: null,
        deadLetterReason: exhausted ? String(errorMessage || 'Max attempts exceeded').slice(0, 500) : null,
        availableAt: exhausted ? current.availableAt : new Date(Date.now() + backoffMs)
    };

    if (claimToken && typeof client.workerJob?.updateMany === 'function') {
        const res = await client.workerJob.updateMany({
            where: { id: jobId, status: 'CLAIMED', lockedBy: claimToken },
            data: nextData
        });
        if (!res?.count) return null;
        return { ...current, ...nextData };
    }

    return client.workerJob.update({
        where: { id: jobId },
        data: nextData
    });
}

export async function failDeadLetteredAnalyses(client = prisma) {
    if (typeof client?.workerJob?.findMany !== 'function' || typeof client?.analysis?.findMany !== 'function') {
        return 0;
    }
    const stuck = await client.analysis.findMany({
        where: { status: { in: ['PENDING', 'IN_PROGRESS'] } },
        orderBy: { updatedAt: 'asc' },
        take: 500
    }).catch(() => []);
    const activeIds = stuck.map((a) => a.id).filter(Boolean);
    if (activeIds.length === 0) return 0;

    const deadJobs = await client.workerJob.findMany({
        where: {
            status: 'DEAD',
            jobType: { in: ['analysis.run', 'analysis.continuation'] },
            analysisId: { in: activeIds }
        },
        select: { analysisId: true, idempotencyKey: true, deadLetterReason: true },
        orderBy: { updatedAt: 'desc' }
    }).catch(() => []);
    if (deadJobs.length === 0) return 0;

    let failedCount = 0;
    for (const row of stuck) {
        const activeDispatchId = row.metadata?.workerDispatchId || null;
        const jobMeta = deadJobs.find((j) => (
            j.analysisId === row.id
            && (!activeDispatchId || j.idempotencyKey === activeDispatchId)
        ));
        if (!jobMeta) continue;
        await failInterruptedJob(
            row,
            jobMeta.deadLetterReason || 'The background worker exhausted its retry attempts. Resume the analysis to continue.'
        ).catch(() => {});
        failedCount += 1;
    }
    return failedCount;
}

/**
 * Start a self-hosted Postgres LISTEN/NOTIFY + lease-recovery worker loop.
 * Idles at zero queries while awaiting notifications, with a 60s safety sweep for missed notifies.
 */
export async function startPostgresWorkerLoop({
    onJob,
    workerId = `worker-${process.pid}`,
    connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL,
    sweepIntervalMs = 60000
}) {
    if (!connectionString || typeof onJob !== 'function') {
        return { stop: async () => {} };
    }

    let running = true;
    let activeDrain = null;
    const pgClient = new pg.Client({ connectionString });
    pgClient.on('error', (err) => {
        logger.error({ msg: '[PostgresWorker] Listener connection error; falling back to safety sweep', error: err.message });
    });

    const drainAvailable = () => {
        if (!running || activeDrain) return activeDrain || Promise.resolve();
        activeDrain = (async () => {
            try {
                while (running) {
                    let job = null;
                    try {
                        job = await claimNextPostgresWorkerJob({ workerId });
                        await failDeadLetteredAnalyses().catch(() => {});
                    } catch (claimErr) {
                        logger.error({ msg: '[PostgresWorker] Claim failure; will retry on sweep', error: claimErr.message });
                        break;
                    }
                    if (!job) break;
                    const claimToken = job.lockedBy || workerId;
                    try {
                        await onJob(job, { workerId, claimToken });
                        await completePostgresWorkerJob({ jobId: job.id, claimToken });
                    } catch (err) {
                        logger.error({ msg: '[PostgresWorker] Job failed', jobId: job.id, error: err.message });
                        await failPostgresWorkerJob(job.id, err.message, { claimToken }).catch(() => {});
                    }
                }
            } finally {
                activeDrain = null;
            }
        })();
        return activeDrain;
    };

    try {
        await pgClient.connect();
        await pgClient.query(`LISTEN ${POSTGRES_QUEUE_CHANNEL}`);
        pgClient.on('notification', () => {
            void drainAvailable();
        });
    } catch (err) {
        logger.warn({ msg: '[PostgresWorker] LISTEN setup failed; using low-frequency sweep only', error: err.message });
    }

    const sweepTimer = setInterval(() => {
        void drainAvailable();
    }, Math.max(10000, sweepIntervalMs));
    sweepTimer.unref?.();

    void drainAvailable();

    return {
        drain: drainAvailable,
        stop: async () => {
            running = false;
            clearInterval(sweepTimer);
            if (activeDrain) {
                await Promise.race([
                    activeDrain,
                    new Promise((resolve) => setTimeout(resolve, 5000).unref?.())
                ]).catch(() => {});
            }
            await pgClient.end().catch(() => {});
        }
    };
}
