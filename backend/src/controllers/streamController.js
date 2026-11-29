import { getAnalysisById } from '../services/analysisService.js';
import { getRedisClient } from '../config/redis.js';
import { failureDetails } from '../services/analysisJobState.js';
import { progressChannel } from '../services/progressService.js';
import { createSSEStream } from '../utils/sseWriter.js';
import logger from '../config/logger.js';
import prisma from '../config/prisma.js';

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

    // Late-joining client (e.g. page refresh after the job already finished) — nothing
    // will ever publish to this channel again, so answer from the DB and close.
    if (analysis.status === 'COMPLETED' || analysis.status === 'FAILED') {
        const failed = analysis.status === 'FAILED';
        const details = failed ? failureDetails(analysis.metadata) : {};
        await sse.writeEvent({
            stage: failed ? 'failed' : 'completed',
            terminal: true,
            status: analysis.status,
            resultQuality: analysis.resultQuality,
            ...details,
            message: failed ? details.failureReason || 'Analysis failed.' : 'Already finished.'
        });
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

    const cleanup = () => {
        if (closed) return;
        closed = true;
        subscriber.unsubscribe().catch(() => {});
        subscriber.quit().catch(() => {});
        sse.close();
    };

    subscriber.on('message', async (_channel, message) => {
        try {
            const event = JSON.parse(message);
            if (event.terminal && event.status) {
                const current = await prisma.analysis.findFirst({
                    where: { id, userId: req.user.userId },
                    select: { status: true, metadata: true }
                });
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

    req.on('close', cleanup);
};
