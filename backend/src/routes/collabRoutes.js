import express from 'express';
import { authenticate, requireScope } from '../middleware/authMiddleware.js';
import { validate } from '../middleware/validationMiddleware.js';
import {
    collabAnalysisParamSchema,
    collabPresenceSchema,
    collabSyncSchema,
    commentParamSchema,
    createCommentSchema,
    listCommentsSchema,
    updateCommentSchema
} from '../utils/validationSchemas.js';
import {
    deleteComment,
    getDelta,
    getState,
    listComments,
    patchComment,
    postComment,
    postPresence,
    postSync,
    streamRoom
} from '../controllers/collabController.js';

const router = express.Router();

router.use(authenticate);

// Route-specific 1 MB cap (strictly below Vercel's 4.5 MB cap and separate from 15 MB global limit)
router.use((req, res, next) => {
    const contentLength = Number(req.headers['content-length'] || 0);
    if (Number.isFinite(contentLength) && contentLength > 1024 * 1024) {
        return res.status(413).json({ error: 'Collaboration payload exceeds 1 MB limit' });
    }
    if (req.body && Buffer.byteLength(JSON.stringify(req.body), 'utf8') > 1024 * 1024) {
        return res.status(413).json({ error: 'Collaboration payload exceeds 1 MB limit' });
    }
    next();
});

router.get('/:id/state', requireScope('read'), validate(collabAnalysisParamSchema), getState);
router.get('/:id/delta', requireScope('read'), validate(collabAnalysisParamSchema), getDelta);
router.get('/:id/stream', requireScope('read'), validate(collabAnalysisParamSchema), streamRoom);
router.post('/:id/sync', requireScope('write'), validate(collabSyncSchema), postSync);
router.post('/:id/presence', requireScope('read'), validate(collabPresenceSchema), postPresence);
router.get('/:id/comments', requireScope('read'), validate(listCommentsSchema), listComments);
router.post('/:id/comments', requireScope('write'), validate(createCommentSchema), postComment);
router.patch('/:id/comments/:commentId', requireScope('write'), validate(updateCommentSchema), patchComment);
router.delete('/:id/comments/:commentId', requireScope('write'), validate(commentParamSchema), deleteComment);

export default router;
