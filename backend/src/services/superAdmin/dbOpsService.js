import prisma from '../../config/prisma.js';
import { getRedisClient } from '../../config/redis.js';
import { getEmbeddingRouterStatus } from '../knowledge/embeddings/router.js';
import { logAuditEvent } from '../../middleware/auditLogger.js';
import { truncateOpaqueId } from './logScrubber.js';

const PROBE_TIMEOUT_MS = 1500;
const STALLED_WARNING_MINUTES = 15;
const STALLED_RECOVERABLE_MINUTES = 30;

async function probeDatabase(db) {
    const started = Date.now();
    try {
        const status = await Promise.race([
            Promise.resolve(db.$queryRaw`SELECT 1`).then(() => 'UP').catch(() => 'DOWN'),
            new Promise((resolve) => setTimeout(() => resolve('TIMEOUT'), PROBE_TIMEOUT_MS))
        ]);
        return {
            status,
            latencyMs: Date.now() - started
        };
    } catch {
        return {
            status: 'ERROR',
            latencyMs: Date.now() - started
        };
    }
}

async function probeRedis(redisClient) {
    if (!redisClient) return 'DISABLED';
    try {
        return await Promise.race([
            Promise.resolve(redisClient.ping()).then((pong) => (pong === 'PONG' ? 'UP' : 'DEGRADED')).catch(() => 'DEGRADED'),
            new Promise((resolve) => setTimeout(() => resolve('DEGRADED'), PROBE_TIMEOUT_MS))
        ]);
    } catch {
        return 'DEGRADED';
    }
}

function getQueueMode() {
    if (process.env.MOCK_QSTASH === 'true') return 'MOCK_QSTASH';
    if (process.env.QSTASH_TOKEN) return 'UPSTASH_QSTASH';
    return 'UNCONFIGURED';
}

const STALLED_ACTIVE_STATUSES = ['PENDING', 'IN_PROGRESS'];

/**
 * Computes strictly non-PII, non-content operational database and queue telemetry.
 * Zero document bodies, titles, chat text, attachments, user emails, or org names are queried.
 */
export async function getDbOpsOverview({ db = prisma, redisClient = getRedisClient() } = {}) {
    const now = new Date();
    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const stalledCutoff = new Date(now.getTime() - STALLED_WARNING_MINUTES * 60 * 1000);

    const [
        dbProbe,
        redisStatus,
        embeddingRouter,
        totalUsers,
        newUsers24h,
        activeSessionsCount,
        lockedAccountsCount,
        organizationsCount,
        teamsCount,
        projectsCount,
        analysesByStatus,
        failed24hCount,
        stalledRows,
        tokenUsage24hRows,
        activeQuotaRows,
        securityAnomalyRows
    ] = await Promise.all([
        probeDatabase(db),
        probeRedis(redisClient),
        getEmbeddingRouterStatus().catch(() => ({ disabled: false, configured: false })),
        db.user.count({ where: { deletedAt: null } }),
        db.user.count({ where: { deletedAt: null, createdAt: { gte: twentyFourHoursAgo } } }),
        db.session.count({ where: { revoked: false, expiresAt: { gt: now } } }),
        db.user.count({ where: { deletedAt: null, lockedUntil: { gt: now } } }),
        db.organization.count(),
        db.team.count(),
        db.project.count(),
        db.analysis.groupBy({
            by: ['status'],
            _count: { _all: true }
        }),
        db.analysis.count({
            where: {
                status: 'FAILED',
                updatedAt: { gte: twentyFourHoursAgo }
            }
        }),
        db.analysis.findMany({
            where: {
                status: { in: STALLED_ACTIVE_STATUSES },
                updatedAt: { lt: stalledCutoff }
            },
            orderBy: { updatedAt: 'asc' },
            take: 25,
            select: {
                id: true,
                status: true,
                updatedAt: true,
                createdAt: true
            }
        }),
        db.tokenUsageEvent.groupBy({
            by: ['provider'],
            where: { createdAt: { gte: twentyFourHoursAgo } },
            _sum: { inputTokens: true, outputTokens: true, cachedTokens: true },
            _count: { _all: true }
        }),
        db.modelQuotaState.findMany({
            where: {
                exhaustedAt: { not: null },
                resetsAt: { gt: now }
            },
            select: {
                provider: true,
                modelName: true,
                exhaustionKind: true,
                resetsAt: true
            }
        }),
        db.auditLog.groupBy({
            by: ['action', 'status'],
            where: {
                createdAt: { gte: oneHourAgo },
                status: { in: ['failure', 'warning'] }
            },
            _count: { _all: true }
        })
    ]);

    const statusCounts = {
        DRAFT: 0,
        PENDING: 0,
        IN_PROGRESS: 0,
        COMPLETED: 0,
        FAILED: 0
    };
    for (const row of analysesByStatus) {
        statusCounts[row.status] = row._count?._all || 0;
    }

    const stalledJobs = stalledRows.map((row) => {
        const ageMinutes = Math.max(1, Math.round((now.getTime() - new Date(row.updatedAt).getTime()) / 60000));
        return {
            ref: truncateOpaqueId('anl', row.id),
            status: row.status,
            ageMinutes,
            recoverable: ageMinutes >= STALLED_RECOVERABLE_MINUTES,
            updatedAt: new Date(row.updatedAt).toISOString()
        };
    });

    const tokenUsageByProvider = tokenUsage24hRows.map((row) => {
        const promptTokens = row._sum?.inputTokens || 0;
        const completionTokens = row._sum?.outputTokens || 0;
        return {
            provider: row.provider,
            requests: row._count?._all || 0,
            totalTokens: promptTokens + completionTokens,
            promptTokens,
            completionTokens
        };
    });
    const totalTokens24h = tokenUsageByProvider.reduce((acc, item) => acc + item.totalTokens, 0);

    // Aggregate quota pressure across buckets without exposing any userId or error text
    const quotaMap = new Map();
    for (const q of activeQuotaRows) {
        const key = `${q.provider}:${q.modelName}:${q.exhaustionKind || 'LIMIT'}`;
        const existing = quotaMap.get(key) || {
            provider: q.provider,
            modelName: q.modelName,
            exhaustionKind: q.exhaustionKind || 'LIMIT',
            affectedBuckets: 0,
            earliestResetAt: null
        };
        existing.affectedBuckets += 1;
        const resetIso = q.resetsAt ? new Date(q.resetsAt).toISOString() : null;
        if (resetIso && (!existing.earliestResetAt || resetIso < existing.earliestResetAt)) {
            existing.earliestResetAt = resetIso;
        }
        quotaMap.set(key, existing);
    }

    const securityAnomalies1h = securityAnomalyRows
        .map((row) => ({
            action: row.action,
            status: row.status,
            count: row._count?._all || 0
        }))
        .sort((a, b) => b.count - a.count);

    return {
        checkedAt: now.toISOString(),
        probes: {
            database: dbProbe,
            redis: redisStatus,
            embeddings: embeddingRouter.disabled
                ? 'DISABLED'
                : (embeddingRouter.configured ? 'CONFIGURED' : 'LEXICAL_FALLBACK'),
            queue: getQueueMode()
        },
        inventory: {
            users: totalUsers,
            newUsers24h,
            activeSessions: activeSessionsCount,
            lockedAccounts: lockedAccountsCount,
            organizations: organizationsCount,
            teams: teamsCount,
            projects: projectsCount,
            analysesByStatus: statusCounts,
            failedAnalyses24h: failed24hCount
        },
        stalledJobs,
        tokenUsage24h: {
            totalTokens: totalTokens24h,
            byProvider: tokenUsageByProvider
        },
        activeQuotaPressure: Array.from(quotaMap.values()),
        securityAnomalies1h
    };
}

/**
 * Safely marks orphaned analyses stuck in PENDING/IN_PROGRESS past `minAgeMinutes` as FAILED
 * so user workspaces do not spin indefinitely. Never queries content columns.
 */
export async function recoverStalledAnalyses({
    minAgeMinutes = STALLED_RECOVERABLE_MINUTES,
    actorUserId,
    ipAddress = null,
    userAgent = null,
    db = prisma
}) {
    const safeMinutes = Math.max(15, Math.min(1440, Number(minAgeMinutes) || STALLED_RECOVERABLE_MINUTES));
    const cutoff = new Date(Date.now() - safeMinutes * 60 * 1000);

    const result = await db.analysis.updateMany({
        where: {
            status: { in: STALLED_ACTIVE_STATUSES },
            updatedAt: { lt: cutoff }
        },
        data: {
            status: 'FAILED',
            resultQuality: 'NONE'
        }
    });

    await logAuditEvent({
        userId: actorUserId,
        action: 'PLATFORM_OPS_RECOVER_STALLED',
        resource: 'AnalysisQueue',
        resourceId: 'stalled_recovery',
        ipAddress,
        userAgent,
        status: 'success',
        metadata: { minAgeMinutes: safeMinutes, recoveredCount: result.count }
    });

    return {
        recoveredCount: result.count,
        minAgeMinutes: safeMinutes
    };
}
