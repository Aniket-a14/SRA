import express from 'express';
import prisma from '../config/prisma.js';
import { getRedisClient } from '../config/redis.js';
import { authenticate } from '../middleware/authMiddleware.js';
import { healthLimiter } from '../middleware/rateLimiters.js';
import { getClusterTelemetrySnapshot, renderPrometheusMetrics } from '../utils/telemetry.js';
import { getEmbeddingRouterStatus } from '../services/knowledge/embeddings/router.js';
import logger from '../config/logger.js';
import { successResponse, errorResponse } from '../utils/response.js';

const router = express.Router();

/**
 * `SELECT 1` against the database, bounded to 2s. Resolves to UP, DOWN (the query failed) or
 * TIMEOUT. The reason is logged: the route used to swallow it, so a paused Supabase project
 * looked identical to a bad password in every log, and the hourly health check failed for
 * over a week with nothing to read.
 */
async function probeDatabase() {
    let timer;
    try {
        return await Promise.race([
            prisma.$queryRaw`SELECT 1`.then(() => 'UP').catch((error) => {
                logger.warn({ msg: '[health] Database probe failed', code: error?.code, error: String(error?.message || error).split('\n').find(Boolean)?.slice(0, 200) });
                return 'DOWN';
            }),
            new Promise((resolve) => { timer = setTimeout(() => resolve('TIMEOUT'), 2000); })
        ]);
    } finally {
        clearTimeout(timer);
    }
}

let isShuttingDown = false;
export const markShuttingDown = () => {
    isShuttingDown = true;
};

/**
 * 1. Liveness Probe: Verifies the Node.js event loop is responsive.
 */
router.get('/live', (req, res) => {
    if (isShuttingDown) {
        return errorResponse(res, 'Process is shutting down', 503, 'SHUTTING_DOWN', { uptime: process.uptime() });
    }
    return successResponse(res, {
        status: 'UP',
        uptime: process.uptime(),
        timestamp: new Date().toISOString()
    }, 'Process is alive');
});

/**
 * 2. Readiness Probe: Verifies backing dependencies (PostgreSQL, Redis, Credentials).
 */
router.get('/ready', healthLimiter, async (req, res) => {
    if (isShuttingDown) {
        return errorResponse(res, 'Process is shutting down', 503, 'SHUTTING_DOWN', { ready: false });
    }

    const routerStatus = await getEmbeddingRouterStatus();
    const embeddingsState = routerStatus.disabled
        ? 'DISABLED'
        : (routerStatus.configured ? 'CONFIGURED' : 'LEXICAL_FALLBACK');
    const services = {
        embeddings: embeddingsState,
        database: 'UNKNOWN',
        redis: 'UNKNOWN'
    };

    let isHealthy = true;

    // Database check with 2000ms timeout
    try {
        const dbResult = await probeDatabase();
        services.database = dbResult;
        if (dbResult !== 'UP') {
            isHealthy = false;
        }
    } catch {
        services.database = 'ERROR';
        isHealthy = false;
    }

    // Optional Redis check
    try {
        const redis = getRedisClient();
        if (redis) {
            const pong = await redis.ping();
            services.redis = pong === 'PONG' ? 'UP' : 'DEGRADED';
        } else {
            services.redis = 'DISABLED';
        }
    } catch {
        services.redis = 'DEGRADED';
    }

    const payload = {
        status: isHealthy ? 'UP' : 'DOWN',
        ready: isHealthy,
        timestamp: new Date().toISOString(),
        services
    };

    if (!isHealthy) {
        return errorResponse(res, 'Service dependencies unavailable', 503, 'SERVICE_UNAVAILABLE', payload);
    }

    return successResponse(res, payload, 'System ready');
});

/**
 * 3. Root Health Check (Backward-compatible with readiness reflection).
 */
router.get('/', healthLimiter, async (req, res) => {
    if (isShuttingDown) {
        return errorResponse(res, 'Process is shutting down', 503, 'SHUTTING_DOWN', { ready: false });
    }

    const routerStatus = await getEmbeddingRouterStatus().catch(() => ({
        disabled: false,
        configured: false
    }));
    const embeddingsState = routerStatus.disabled
        ? 'DISABLED'
        : (routerStatus.configured ? 'CONFIGURED' : 'LEXICAL_FALLBACK');

    const health = {
        status: 'UP',
        timestamp: new Date().toISOString(),
        services: {
            embeddings: embeddingsState,
            database: 'UNKNOWN'
        }
    };

    let isHealthy = true;

    try {
        const dbResult = await probeDatabase();
        health.services.database = dbResult;
        if (dbResult !== 'UP') {
            isHealthy = false;
        }
    } catch {
        health.services.database = 'ERROR';
        isHealthy = false;
    }

    health.status = isHealthy ? 'UP' : 'DOWN';

    if (!isHealthy) {
        return errorResponse(res, 'Database unavailable', 503, 'SERVICE_UNAVAILABLE', health);
    }

    return successResponse(res, health, 'System operational');
});

/**
 * 4. Authenticated Runtime Telemetry Snapshot (cluster-aggregated quantiles or Prometheus text).
 */
router.get('/metrics', healthLimiter, authenticate, async (req, res) => {
    if (req.query?.format === 'prometheus' || req.accepts(['json', 'text']) === 'text') {
        const body = await renderPrometheusMetrics();
        res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
        return res.status(200).send(body);
    }
    const snapshot = await getClusterTelemetrySnapshot();
    return successResponse(res, snapshot, 'Telemetry snapshot retrieved');
});

export default router;
