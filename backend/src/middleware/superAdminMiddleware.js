import { getActivePlatformAdmin } from '../services/superAdmin/adminService.js';

const ROLE_WEIGHT = {
    VIEWER: 1,
    FULL_ADMIN: 2
};

/**
 * Prevents caching of Super Admin telemetry and governance responses.
 */
export const noStoreHeaders = (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Vary', 'Authorization');
    next();
};

/**
 * Enforces active Super Admin authorization (`VIEWER` or `FULL_ADMIN`).
 * Requires interactive session auth (`authMethod === 'session'`) and refuses API keys.
 *
 * @param {'VIEWER' | 'FULL_ADMIN'} [minRole='VIEWER']
 */
export const requireSuperAdmin = (minRole = 'VIEWER') => async (req, res, next) => {
    try {
        if (!req.user?.userId) {
            const error = new Error('Authentication required');
            error.statusCode = 401;
            return next(error);
        }

        if (req.user.authMethod !== 'session') {
            const error = new Error('Super Admin endpoints require an interactive browser session; API keys are not allowed.');
            error.statusCode = 403;
            return next(error);
        }

        const admin = await getActivePlatformAdmin(req.user.userId);
        if (!admin || admin.status !== 'ACTIVE') {
            const error = new Error('Super Admin access required');
            error.statusCode = 403;
            return next(error);
        }

        const callerRank = ROLE_WEIGHT[admin.role] || 0;
        const requiredRank = ROLE_WEIGHT[minRole] || ROLE_WEIGHT.FULL_ADMIN;
        if (callerRank < requiredRank) {
            const error = new Error('This action requires FULL_ADMIN Super Admin permissions.');
            error.statusCode = 403;
            return next(error);
        }

        req.platformAdmin = admin;
        return next();
    } catch (error) {
        return next(error);
    }
};
