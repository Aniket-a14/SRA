import express from 'express';
import { authenticate, requireScope } from '../middleware/authMiddleware.js';
import { getTokenUsageSummary } from '../services/tokenUsageService.js';
import { successResponse } from '../utils/response.js';

const router = express.Router();
router.use(authenticate);

router.get('/usage', requireScope('read'), async (req, res, next) => {
    try {
        const projectId = req.query?.projectId ? String(req.query.projectId) : null;
        const days = req.query?.days ? Number(req.query.days) : 30;
        const summary = await getTokenUsageSummary({
            userId: req.user.userId,
            projectId,
            days
        });
        return successResponse(res, summary);
    } catch (error) {
        next(error);
    }
});

export default router;
