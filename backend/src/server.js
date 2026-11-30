import 'dotenv/config';
import app from './app.js';
import prisma from './config/prisma.js';
import { getRedisClient } from './config/redis.js';
import { runReconciliation } from './services/reconciliationService.js';
import { maybeReconcile } from './services/opportunisticReconcile.js';
import { drainLocalWorkerJobs, runOutboxRelayCycle } from './services/queueService.js';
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
let drainingOutbox = false;

// Run background sweeps & outbox relay only in worker / combined instances — never inside pure API instances.
if (SERVICE_ROLE !== 'api') {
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
