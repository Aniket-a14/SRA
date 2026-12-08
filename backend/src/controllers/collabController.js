import { getRedisClient } from '../config/redis.js';
import { COLLAB_LIMITS } from '../contracts/collab.js';
import { assertAnalysisAccess, resolveAnalysisAccess } from '../utils/ownership.js';
import { createSSEStream } from '../utils/sseWriter.js';
import { successResponse } from '../utils/response.js';
import logger from '../config/logger.js';
import {
    applyCollabSync,
    collabRoomChannel,
    getCollabDelta,
    getCollabState,
    listRoomPresence,
    updateTabPresence
} from '../services/collabService.js';
import {
    createAnalysisComment,
    deleteAnalysisComment,
    listAnalysisComments,
    updateAnalysisComment
} from '../services/commentService.js';

export const getState = async (req, res, next) => {
    try {
        const state = await getCollabState(req.user.userId, req.params.id);
        return successResponse(res, state);
    } catch (error) {
        next(error);
    }
};

export const getDelta = async (req, res, next) => {
    try {
        const { docEpoch, stateVectorBase64, stateVector } = req.query;
        const encodedVector = typeof stateVectorBase64 === 'string'
            ? stateVectorBase64
            : (typeof stateVector === 'string' ? stateVector : undefined);
        const delta = await getCollabDelta(req.user.userId, req.params.id, {
            docEpoch: typeof docEpoch === 'string' ? docEpoch : undefined,
            stateVectorBase64: encodedVector
        });
        return successResponse(res, delta);
    } catch (error) {
        next(error);
    }
};

export const postSync = async (req, res, next) => {
    try {
        const result = await applyCollabSync(req.user.userId, req.params.id, req.body);
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

export const postPresence = async (req, res, next) => {
    try {
        const result = await updateTabPresence(req.user.userId, req.params.id, req.body);
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

export const listComments = async (req, res, next) => {
    try {
        const { status, sectionId } = req.query;
        const comments = await listAnalysisComments(req.user.userId, req.params.id, {
            status: typeof status === 'string' ? status : 'ALL',
            sectionId: typeof sectionId === 'string' ? sectionId : undefined
        });
        return successResponse(res, { comments });
    } catch (error) {
        next(error);
    }
};

export const postComment = async (req, res, next) => {
    try {
        const comment = await createAnalysisComment(req.user.userId, req.params.id, req.body);
        return successResponse(res, { comment }, 'Comment added', 201);
    } catch (error) {
        next(error);
    }
};

export const patchComment = async (req, res, next) => {
    try {
        const comment = await updateAnalysisComment(
            req.user.userId,
            req.params.id,
            req.params.commentId,
            req.body
        );
        return successResponse(res, { comment });
    } catch (error) {
        next(error);
    }
};

export const deleteComment = async (req, res, next) => {
    try {
        const result = await deleteAnalysisComment(
            req.user.userId,
            req.params.id,
            req.params.commentId
        );
        return successResponse(res, result);
    } catch (error) {
        next(error);
    }
};

export const streamRoom = async (req, res, next) => {
    const { id: analysisId } = req.params;
    const userId = req.user.userId;

    let access;
    try {
        access = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
    } catch (error) {
        return next(error);
    }

    const sse = createSSEStream(res, req);
    const redis = getRedisClient();

    if (!redis) {
        await sse.writeEvent({ type: 'degraded', mode: 'poll', role: access.role });
        return sse.close();
    }

    const subscriber = redis.duplicate();
    let closed = false;
    let rotationTimer = null;
    let reauthTimer = null;

    const cleanup = () => {
        if (closed) return;
        closed = true;
        if (rotationTimer) clearTimeout(rotationTimer);
        if (reauthTimer) clearInterval(reauthTimer);
        subscriber.unsubscribe().catch(() => {});
        subscriber.quit().catch(() => {});
        sse.close();
    };

    req.on('close', cleanup);

    subscriber.on('message', async (_channel, rawMsg) => {
        if (closed) return;
        try {
            const event = JSON.parse(rawMsg);
            if ((event.type === 'access_revoked' || event.type === 'role_changed') && event.userId !== userId) {
                return;
            }
            if (event.type === 'access_revoked' && event.userId === userId) {
                await sse.writeEvent({ type: 'access_revoked' });
                cleanup();
                return;
            }
            await sse.writeEvent(event);
        } catch (err) {
            logger.warn({ msg: 'Collab SSE message error', analysisId, error: err.message });
        }
    });

    subscriber.on('error', (err) => {
        logger.warn({ msg: 'Collab subscriber error', analysisId, error: err.message });
    });

    try {
        await subscriber.subscribe(collabRoomChannel(analysisId));
        const presence = await listRoomPresence(analysisId);
        await sse.writeEvent({ type: 'connected', role: access.role, presence });
    } catch (err) {
        logger.warn({ msg: 'Collab SSE subscribe failed', analysisId, error: err.message });
        await sse.writeEvent({ type: 'degraded', mode: 'poll', role: access.role }).catch(() => {});
        return cleanup();
    }

    let currentRole = access.role;

    // Periodic membership & role recheck even if a Redis notification was missed.
    reauthTimer = setInterval(async () => {
        try {
            const latest = await resolveAnalysisAccess(analysisId, userId);
            if (!latest) {
                await sse.writeEvent({ type: 'access_revoked' }).catch(() => {});
                cleanup();
                return;
            }
            if (latest.role !== currentRole) {
                currentRole = latest.role;
                await sse.writeEvent({ type: 'role_changed', role: latest.role }).catch(() => {});
            }
        } catch {
            // Transient DB glitch waits until next interval or reconnect.
        }
    }, 30_000);
    if (reauthTimer.unref) reauthTimer.unref();

    // Rotate before Vercel Hobby 300s invocation cap so clients reconnect cleanly.
    const rotateMs = COLLAB_LIMITS.STREAM_ROTATE_MIN_MS +
        Math.floor(Math.random() * (COLLAB_LIMITS.STREAM_ROTATE_MAX_MS - COLLAB_LIMITS.STREAM_ROTATE_MIN_MS));
    rotationTimer = setTimeout(async () => {
        await sse.writeEvent({ type: 'stream_rotate' }).catch(() => {});
        cleanup();
    }, rotateMs);
    if (rotationTimer.unref) rotationTimer.unref();
};
