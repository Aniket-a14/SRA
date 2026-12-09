import prisma from '../../config/prisma.js';
import { auditAccountAction } from '../../middleware/auditLogger.js';

/**
 * Sets an individual account's plan by hand: for a Team payment whose checkout email does not
 * match any account, a refund, or a comped seat. Returns only what the portal needs, never the
 * email back.
 */
export async function setUserPlanOps({ email, plan, planPeriodEnd = null, actorUserId, db = prisma }) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const user = await db.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true, plan: true, planPeriodEnd: true, deletedAt: true }
    });
    if (!user || user.deletedAt) {
        const err = new Error('No active account with that email');
        err.statusCode = 404;
        throw err;
    }

    const periodEnd = plan === 'TEAM' && planPeriodEnd ? new Date(planPeriodEnd) : null;
    if (periodEnd && Number.isNaN(periodEnd.getTime())) {
        const err = new Error('planPeriodEnd must be a valid date');
        err.statusCode = 400;
        throw err;
    }

    const updated = await db.user.update({
        where: { id: user.id },
        data: { plan, planPeriodEnd: periodEnd },
        select: { id: true, plan: true, planPeriodEnd: true }
    });

    await auditAccountAction(user.id, 'USER_PLAN_SET_BY_OPS', {
        actorUserId,
        from: { plan: user.plan, planPeriodEnd: user.planPeriodEnd },
        to: { plan: updated.plan, planPeriodEnd: updated.planPeriodEnd }
    });

    return { userId: updated.id, plan: updated.plan, planPeriodEnd: updated.planPeriodEnd };
}
