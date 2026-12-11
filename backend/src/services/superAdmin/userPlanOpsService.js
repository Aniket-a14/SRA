import prisma from '../../config/prisma.js';
import { auditAccountAction } from '../../middleware/auditLogger.js';
import { sendCustomerEmail, setUpByHandEmail } from '../customerEmail.js';

/**
 * Sets an individual account's plan by hand: for a Team payment whose checkout email does not
 * match any account, a refund, or a comped seat. Returns only what the portal needs, never the
 * email back.
 */
export async function setUserPlanOps({ email, plan, planPeriodEnd = null, teamExtraSeats, note = null, notifyCustomer = false, actorUserId, db = prisma }) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const user = await db.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true, plan: true, planPeriodEnd: true, planSubscriptionId: true, teamExtraSeats: true, deletedAt: true }
    });
    if (!user || user.deletedAt) {
        const err = new Error('No active account with that email');
        err.statusCode = 404;
        throw err;
    }

    const periodEnd = (plan === 'TEAM' || plan === 'PRO') && planPeriodEnd ? new Date(planPeriodEnd) : null;
    if (periodEnd && Number.isNaN(periodEnd.getTime())) {
        const err = new Error('planPeriodEnd must be a valid date');
        err.statusCode = 400;
        throw err;
    }

    const data = { plan, planPeriodEnd: periodEnd };
    if (plan !== 'TEAM') {
        data.teamExtraSeats = 0;
    } else if (teamExtraSeats !== undefined) {
        const seats = Number(teamExtraSeats);
        if (!Number.isInteger(seats) || seats < 0 || seats > 50) {
            const err = new Error('teamExtraSeats must be a whole number from 0 to 50');
            err.statusCode = 400;
            throw err;
        }
        data.teamExtraSeats = seats;
    }

    const updated = await db.user.update({
        where: { id: user.id },
        data,
        select: { id: true, plan: true, planPeriodEnd: true }
    });

    await auditAccountAction(user.id, 'USER_PLAN_SET_BY_OPS', {
        actorUserId,
        from: { plan: user.plan, planPeriodEnd: user.planPeriodEnd },
        to: { plan: updated.plan, planPeriodEnd: updated.planPeriodEnd, teamExtraSeats: data.teamExtraSeats },
        ...(note ? { note: String(note).trim().slice(0, 240) } : {})
    });

    // A paid plan with no end date never follows webhooks again, so a subscription still on the
    // account keeps charging the customer for a plan they now have for free. Say so at once.
    const liveSubscription = (updated.plan === 'PRO' || updated.plan === 'TEAM') && !updated.planPeriodEnd && user.planSubscriptionId;
    // Only when ops ticked the box. The address is the one ops typed to find the account.
    let confirmation = null;
    if (notifyCustomer && updated.plan === 'TEAM') {
        const result = await sendCustomerEmail({
            to: normalizedEmail,
            ...setUpByHandEmail({ kind: 'team', extraSeats: data.teamExtraSeats ?? user.teamExtraSeats, paidThrough: updated.planPeriodEnd })
        });
        confirmation = { sent: result.sent, ...(result.sent ? {} : { reason: result.reason }) };
    }

    return {
        userId: updated.id,
        plan: updated.plan,
        planPeriodEnd: updated.planPeriodEnd,
        ...(confirmation ? { confirmation } : {}),
        ...(liveSubscription ? {
            warning: `This account still has Dodo subscription ${user.planSubscriptionId}. Cancel it in Dodo, or the customer keeps paying for a plan granted here without an end date.`
        } : {})
    };
}
