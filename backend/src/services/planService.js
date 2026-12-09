import prisma from '../config/prisma.js';
import { ErrorCodes } from '../utils/errorCodes.js';

/**
 * Plan entitlements: how many new analyses a user may start.
 *
 *   Personal (free)         PERSONAL_DAILY_ANALYSES per rolling 24 hours
 *   Team ($19 / seat)       unlimited while User.plan is TEAM and the paid period has not ended
 *                           (plus a two day grace for a late renewal webhook)
 *   Organization            unlimited for the owner and every member of an organization whose
 *                           billing is not CANCELED and whose onboarding is not SUSPENDED.
 *                           Organizations on a trial count as unlimited.
 *
 * The count is taken off the Analysis table, the same source assertWithinQuota uses, so there
 * is no counter to drift. It counts rows that came from starting a generation (metadata.trigger
 * "initial", written by addAnalysisJob). Wizard drafts, edits, chat changes, section refinements,
 * imports and failed runs are not counted, so editing a document never uses up the allowance.
 * Starting a new version from a document (regenerating in full) does count.
 *
 * The cap is a plan limit, not an abuse limit: abuse control stays in quotaService.
 * Set PERSONAL_DAILY_ANALYSES to 0 to turn the cap off.
 */

const num = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export const PERSONAL_DAILY_ANALYSES = num(process.env.PERSONAL_DAILY_ANALYSES, 3);
export const PLAN_WINDOW_MS = 24 * 60 * 60 * 1000;
// A renewal webhook can land a little after the period ends. Without this, a paying user would
// hit the Personal cap in that gap.
export const TEAM_GRACE_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * @param {string} userId
 * @param {{ db?: typeof prisma, now?: Date }} [opts]
 * @returns {Promise<{ unlimited: boolean, source: 'team' | 'organization' | null }>}
 */
export async function resolveAnalysisAllowance(userId, { db = prisma, now = new Date() } = {}) {
    const user = await db.user.findUnique({
        where: { id: userId },
        select: { plan: true, planPeriodEnd: true }
    });

    if (user?.plan === 'TEAM' && (!user.planPeriodEnd || user.planPeriodEnd.getTime() + TEAM_GRACE_MS > now.getTime())) {
        return { unlimited: true, source: 'team' };
    }

    // A missing billing row is a brand new organization that has not been touched by ops or the
    // payment webhook yet, which is a trial. Only an explicit CANCELED or SUSPENDED removes access.
    const org = await db.organization.findFirst({
        where: {
            AND: [
                { OR: [{ ownerId: userId }, { members: { some: { userId } } }] },
                {
                    NOT: {
                        billing: {
                            is: { OR: [{ status: 'CANCELED' }, { onboardingStatus: 'SUSPENDED' }] }
                        }
                    }
                }
            ]
        },
        select: { id: true }
    });

    return org ? { unlimited: true, source: 'organization' } : { unlimited: false, source: null };
}

/**
 * Analyses counted against the cap, oldest first. A user can hold more than the cap here (rows
 * created before the cap existed, or after it was lowered), so the next free slot is the
 * (used - limit + 1)th oldest row leaving the window, not simply the oldest.
 */
async function windowUsage(userId, db, now) {
    const since = new Date(now.getTime() - PLAN_WINDOW_MS);
    const rows = await db.analysis.findMany({
        where: {
            userId,
            status: { notIn: ['DRAFT', 'FAILED'] },
            metadata: { path: ['trigger'], equals: 'initial' },
            createdAt: { gte: since }
        },
        select: { createdAt: true },
        orderBy: { createdAt: 'asc' }
    });
    const used = rows.length;
    const nextFreeAt = used >= PERSONAL_DAILY_ANALYSES
        ? new Date(new Date(rows[used - PERSONAL_DAILY_ANALYSES].createdAt).getTime() + PLAN_WINDOW_MS)
        : null;
    return { used, nextFreeAt };
}

/** "about 5 hours", "about 40 minutes". Never rounds down to zero. */
function describeWait(freeAt, now) {
    const seconds = Math.max(60, Math.ceil((freeAt.getTime() - now.getTime()) / 1000));
    const hours = Math.ceil(seconds / 3600);
    const minutes = Math.ceil(seconds / 60);
    const label = seconds > 3600
        ? `about ${hours} hour${hours === 1 ? '' : 's'}`
        : `about ${minutes} minute${minutes === 1 ? '' : 's'}`;
    return { seconds, label };
}

/**
 * Throws a 429 when a Personal user has already started PERSONAL_DAILY_ANALYSES analyses in the
 * last 24 hours. Call once per new analysis, after the idempotency check, so a retried identical
 * submit is not refused for a job that was already accepted.
 *
 * @param {string} userId
 * @param {{ db?: typeof prisma, now?: Date }} [opts]
 */
export async function assertWithinPlanAllowance(userId, { db = prisma, now = new Date() } = {}) {
    if (process.env.NODE_ENV === 'test' && process.env.ENFORCE_PLAN_LIMITS_IN_TEST !== 'true') return;
    if (PERSONAL_DAILY_ANALYSES === 0) return;

    const allowance = await resolveAnalysisAllowance(userId, { db, now });
    if (allowance.unlimited) return;

    const { used, nextFreeAt } = await windowUsage(userId, db, now);
    if (used < PERSONAL_DAILY_ANALYSES) return;

    const wait = describeWait(nextFreeAt, now);
    const err = new Error(
        `You have used your ${PERSONAL_DAILY_ANALYSES} analyses for today on the Personal plan. ` +
        `Your next one is available in ${wait.label}. Upgrade to Team for unlimited analyses.`
    );
    err.statusCode = 429;
    err.code = ErrorCodes.PLAN_LIMIT_REACHED;
    err.retryAfter = wait.seconds;
    throw err;
}

/**
 * What the plan allows and what has been used, for the UI.
 *
 * @param {string} userId
 * @param {{ db?: typeof prisma, now?: Date }} [opts]
 */
export async function getPlanUsage(userId, { db = prisma, now = new Date() } = {}) {
    const allowance = await resolveAnalysisAllowance(userId, { db, now });
    if (allowance.unlimited || PERSONAL_DAILY_ANALYSES === 0) {
        return {
            plan: allowance.source === 'organization' ? 'ORGANIZATION' : allowance.source === 'team' ? 'TEAM' : 'PERSONAL',
            unlimited: true,
            limit: null,
            used: null,
            remaining: null,
            resetsAt: null
        };
    }

    const { used, nextFreeAt } = await windowUsage(userId, db, now);
    return {
        plan: 'PERSONAL',
        unlimited: false,
        limit: PERSONAL_DAILY_ANALYSES,
        used,
        remaining: Math.max(0, PERSONAL_DAILY_ANALYSES - used),
        resetsAt: nextFreeAt ? nextFreeAt.toISOString() : null
    };
}
