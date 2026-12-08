import { getAnalysisById } from '../services/analysisService.js';
import { getRedisClient } from '../config/redis.js';
import { failureDetails } from '../services/analysisJobState.js';
import { progressChannel } from '../services/progressService.js';
import { createSSEStream } from '../utils/sseWriter.js';
import logger from '../config/logger.js';
import { resolveAnalysisAccess } from '../utils/ownership.js';

export const streamAnalysisProgress = async (req, res, next) => {
    const { id } = req.params;

    let analysis;
    try {
        analysis = await getAnalysisById(req.user.userId, id); // null on not-found or ownership mismatch, handled below
    } catch (error) {
        return next(error);
    }

    if (!analysis) {
        const error = new Error('Analysis not found');
        error.statusCode = 404;
        return next(error);
    }

    const sse = createSSEStream(res, req);

    const emitTerminalSnapshot = async (snapshot) => {
        const failed = snapshot.status === 'FAILED';
        const details = failed ? failureDetails(snapshot.metadata) : {};
        const qualityGateStatus = snapshot.qualityGateStatus || snapshot.metadata?.qualityGateStatus || null;
        const needsWorkReasons = Array.isArray(snapshot.needsWorkReasons)
            ? snapshot.needsWorkReasons
            : (Array.isArray(snapshot.metadata?.needsWorkReasons) ? snapshot.metadata.needsWorkReasons : []);
        const needsWork = !failed && qualityGateStatus === 'NEEDS_WORK';
        await sse.writeEvent({
            stage: failed ? 'failed' : 'completed',
            terminal: true,
            status: snapshot.status,
            resultQuality: snapshot.resultQuality,
            ...(qualityGateStatus ? { qualityGateStatus } : {}),
            ...(needsWorkReasons.length > 0 ? { needsWorkReasons } : {}),
            ...details,
            message: failed
                ? (details.failureReason || 'Analysis failed.')
                : needsWork
                    ? 'Analysis finished, but needs work.'
                    : 'Already finished.'
        });
    };

    // Late-joining client (e.g. page refresh after the job already finished) — nothing
    // will ever publish to this channel again, so answer from the DB and close.
    if (analysis.status === 'COMPLETED' || analysis.status === 'FAILED') {
        await emitTerminalSnapshot(analysis);
        return sse.close();
    }

    const redis = getRedisClient();
    if (!redis) {
        await sse.writeEvent({ stage: 'unavailable', terminal: true, message: 'Live progress is unavailable; the page will fall back to polling.' });
        return sse.close();
    }

    // A subscriber connection can't issue any other Redis command, so this must be a
    // dedicated duplicate — never the shared client also used for caching/rate limiting.
    const subscriber = redis.duplicate();
    let closed = false;
    let reauthTimer = null;

    const cleanup = () => {
        if (closed) return;
        closed = true;
        if (reauthTimer) clearInterval(reauthTimer);
        subscriber.unsubscribe().catch(() => {});
        subscriber.quit().catch(() => {});
        sse.close();
    };

    subscriber.on('message', async (_channel, message) => {
        try {
            const event = JSON.parse(message);
            if (event.terminal && event.status) {
                const access = await resolveAnalysisAccess(id, req.user.userId);
                const current = access?.analysis;
                if (!current || current.status !== event.status) return;
                if (event.status === 'FAILED' &&
                    (current.metadata?.workerDispatchId ?? null) !== (event.dispatchId ?? null)) return;
                delete event.dispatchId;
                await sse.writeEvent(event);
                cleanup();
                return;
            }
            await sse.writeEvent(event);
            if (event.terminal) cleanup();
        } catch (error) {
            logger.warn({ msg: 'Could not verify progress event', error: error.message, analysisId: id });
        }
    });

    subscriber.on('error', (err) => {
        logger.warn({ msg: 'Progress subscriber error', analysisId: id, error: err.message });
    });

    try {
        await subscriber.subscribe(progressChannel(id));
    } catch (err) {
        logger.warn({ msg: 'Failed to subscribe to progress channel', analysisId: id, error: err.message });
        subscriber.quit().catch(() => {});
        await sse.writeEvent({ stage: 'unavailable', terminal: true, message: 'Live progress unavailable; falling back to polling.' });
        return sse.close();
    }

    // Re-check DB after subscribing so a terminal publish during the Redis handshake is never missed.
    try {
        const latest = await getAnalysisById(req.user.userId, id);
        if (!latest || latest.status === 'COMPLETED' || latest.status === 'FAILED') {
            if (latest) await emitTerminalSnapshot(latest);
            cleanup();
            return;
        }
    } catch {
        // Live subscription is already attached; proceed if transient DB check fails.
    }

    reauthTimer = setInterval(async () => {
        try {
            const latest = await resolveAnalysisAccess(id, req.user.userId);
            if (!latest) cleanup();
        } catch {
            // Transient DB error waits for next check.
        }
    }, 20_000);
    if (reauthTimer.unref) reauthTimer.unref();

    req.on('close', cleanup);
};
