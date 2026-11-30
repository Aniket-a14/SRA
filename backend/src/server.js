import 'dotenv/config';
import app from './app.js';
import prisma from './config/prisma.js';
import { getRedisClient } from './config/redis.js';
import { runReconciliation } from './services/reconciliationService.js';
import { maybeReconcile } from './services/opportunisticReconcile.js';
import { drainLocalWorkerJobs } from './services/queueService.js';


const PORT = process.env.PORT || 3000;

import { validateEnv } from './config/env.js';

// Startup Validation (Hardening)
validateEnv();

const server = app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});

// Coordinate in-process reconciliation when Redis is present so multi-replica Compose stacks
// run only one sweep per interval via Redis NX lock; allow opt-in via ENABLE_LOCAL_CRON.
const RECONCILIATION_INTERVAL_MS = 15 * 60 * 1000;
const enableLocalSweep = process.env.ENABLE_LOCAL_CRON === 'true'
    || ((process.env.MOCK_QSTASH === 'true' || process.env.NODE_ENV === 'development') && !process.env.REDIS_URL);
if (enableLocalSweep || process.env.REDIS_URL) {
    const reconciliationInterval = setInterval(() => {
        const job = process.env.REDIS_URL && process.env.ENABLE_LOCAL_CRON !== 'true'
            ? maybeReconcile()
            : runReconciliation();
        job.catch(err => console.error('[Reconciliation] Sweep failed:', err.message));
    }, RECONCILIATION_INTERVAL_MS);
    reconciliationInterval.unref();
}

import { markShuttingDown } from './routes/healthRoutes.js';

// Graceful Shutdown — cleanly close all connections with load balancer draining
const gracefulShutdown = async (signal) => {
    console.log(`${signal} signal received: initiating graceful shutdown`);
    markShuttingDown();

    // 1. Drain window (2s) + await any in-process MOCK_QSTASH jobs before shutting backing stores down
    await Promise.all([
        new Promise(resolve => setTimeout(resolve, 2000)),
        drainLocalWorkerJobs(25000)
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
