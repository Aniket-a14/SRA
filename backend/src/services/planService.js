import prisma from '../config/prisma.js';
import { ErrorCodes } from '../utils/errorCodes.js';

/**
 * Plan entitlements: who may start a new analysis.
 *
 *   Personal (free)       PERSONAL_DAILY_ANALYSES per rolling 24 hours
 *   Team ($19 / seat)     unlimited while User.plan is TEAM and the paid period has not ended
 *                         (plus a two day grace for a late renewal webhook)
 *   Organization          unlimited while the organization is paid (ACTIVE, MANUAL, PAST_DUE) or
 *                         inside its 7 day trial. When the trial ends, or the organization is
 *                         cancelled or suspended, new analyses in it are refused (402). Documents
 *                         already written stay available. A person who belongs to any entitled
 *                         organization is unlimited for work outside an organization too.
 *
 * What counts: each accepted generation, written to AnalysisAllowanceUse. The ledger is separate
 * from Analysis so deleting a document does not give the slot back. A run that ends FAILED does
 * not count. One suite generation counts once (see enqueueSuiteSlotAnalysis); edits, chat
 * changes, refinements, imports and drafts never count.
 *
 * The cap is a plan limit, not an abuse limit: abuse control stays in quotaService.
 * Set PERSONAL_DAILY_ANALYSES to 0 to turn the cap off.
 */

const num = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export const PERSONAL_DAILY_ANALYSES = num(process.env.PERSONAL_DAILY_ANALYSES, 3);
export const TRIAL_DAYS = 7;
export const PLAN_WINDOW_MS = 24 * 60 * 60 * 1000;
// A renewal webhook can land a little after the period ends. Without this, a paying user would
// hit the Personal cap in that gap.
export const TEAM_GRACE_MS = 2 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const PAID_STATUSES = new Set(['ACTIVE', 'MANUAL', 'PAST_DUE']);

const ORG_SELECT = {
    id: true,
    createdAt: true,
    billing: { select: { status: true, onboardingStatus: true, trialEndsAt: true } }
};

/**
 * Whether one organization may start new analyses right now. Pure.
 *
 * @param {{ createdAt: Date, billing?: { status?: string, onboardingStatus?: string, trialEndsAt?: Date | null } | null }} org
 * @param {Date} now
 * @returns {{ entitled: boolean, reason: 'paid' | 'trial' | 'trial_ended' | 'canceled' | 'suspended', trialEndsAt: Date | null }}
 */
export function evaluateOrgAccess(org, now = new Date()) {
    const billing = org?.billing || null;
    if (billing?.onboardingStatus === 'SUSPENDED') return { entitled: false, reason: 'suspended', trialEndsAt: null };
    if (billing?.status === 'CANCELED') return { entitled: false, reason: 'canceled', trialEndsAt: null };
    if (billing && PAID_STATUSES.has(billing.status)) return { entitled: true, reason: 'paid', trialEndsAt: null };

    // TRIALING, or an organization that has no billing row yet: a trial counted from creation.
    const trialEndsAt = billing?.trialEndsAt
        ? new Date(billing.trialEndsAt)
        : new Date(new Date(org.createdAt).getTime() + TRIAL_DAYS * DAY_MS);
    return trialEndsAt.getTime() > now.getTime()
        ? { entitled: true, reason: 'trial', trialEndsAt }
        : { entitled: false, reason: 'trial_ended', trialEndsAt };
}

/**
 * @typedef {Object} Allowance
 * @property {boolean} unlimited
 * @property {'team' | 'organization' | null} source
 * @property {Date | null} trialEndsAt        set when the unlimited access comes from a trial
 * @property {{ reason: string } | null} blocked  set when an organization may not start analyses
 */

/**
 * Team counts as active while paid, through the grace window after the period end, and with no
 * end date at all (granted by ops). Checkout and the analysis allowance both use this rule.
 */
export function isTeamActive(user, now = new Date()) {
    if (user?.plan !== 'TEAM') return false;
    if (!user.planPeriodEnd) return true;
    return new Date(user.planPeriodEnd).getTime() + TEAM_GRACE_MS > now.getTime();
}

/**
 * @param {string} userId
 * @param {{ db?: typeof prisma, now?: Date, organizationId?: string | null }} [opts]
 *   organizationId: the organization the analysis is for. Work inside an organization is decided
 *   by that organization alone.
 * @returns {Promise<Allowance>}
 */
async function resolveAllowanceWithPortal(userId, { db = prisma, now = new Date(), organizationId = null } = {}) {
    if (organizationId) {
        const org = await db.organization.findUnique({ where: { id: organizationId }, select: ORG_SELECT });
        if (!org) return { allowance: { unlimited: false, source: null, trialEndsAt: null, blocked: null }, hasBillingPortal: false };
        const access = evaluateOrgAccess(org, now);
        return {
            allowance: access.entitled
                ? { unlimited: true, source: 'organization', trialEndsAt: access.trialEndsAt, blocked: null }
                : { unlimited: false, source: null, trialEndsAt: null, blocked: { reason: access.reason } },
            hasBillingPortal: false
        };
    }

    const user = await db.user.findUnique({
        where: { id: userId },
        select: { plan: true, planPeriodEnd: true, planSubscriptionId: true }
    });
    // Any tracked subscription, not only an active Team: after a refund or dispute revokes Team
    // the subscription can still renew, and the portal is where the customer cancels it.
    const hasBillingPortal = Boolean(user?.planSubscriptionId);
    if (isTeamActive(user, now)) {
        return { allowance: { unlimited: true, source: 'team', trialEndsAt: null, blocked: null }, hasBillingPortal };
    }

    const orgs = await db.organization.findMany({
        where: { OR: [{ ownerId: userId }, { members: { some: { userId } } }] },
        select: ORG_SELECT
    });
    const entitled = orgs.map((o) => evaluateOrgAccess(o, now)).filter((a) => a.entitled);
    if (entitled.length > 0) {
        // Prefer a paid organization; otherwise report the trial that ends last.
        const paid = entitled.find((a) => a.reason === 'paid');
        const trialEndsAt = paid ? null : new Date(Math.max(...entitled.map((a) => a.trialEndsAt.getTime())));
        return { allowance: { unlimited: true, source: 'organization', trialEndsAt, blocked: null }, hasBillingPortal };
    }

    return { allowance: { unlimited: false, source: null, trialEndsAt: null, blocked: null }, hasBillingPortal };
}

export async function resolveAnalysisAllowance(userId, { db = prisma, now = new Date(), organizationId = null } = {}) {
    const { allowance } = await resolveAllowanceWithPortal(userId, { db, now, organizationId });
    return allowance;
}

/**
 * Ledger rows inside the window that count, oldest first. A run that ended FAILED is not
 * counted; a deleted analysis still is. With more than the cap inside the window (the cap was
 * lowered), the next free slot is the (used - limit + 1)th oldest row leaving it.
 */
async function windowUsage(userId, db, now) {
    const since = new Date(now.getTime() - PLAN_WINDOW_MS);
    const uses = await db.analysisAllowanceUse.findMany({
        where: { userId, createdAt: { gte: since } },
        select: { analysisId: true, createdAt: true },
        orderBy: { createdAt: 'asc' }
    });
    const ids = uses.map((u) => u.analysisId).filter(Boolean);
    const failed = ids.length
        ? await db.analysis.findMany({ where: { id: { in: ids }, status: 'FAILED' }, select: { id: true } })
        : [];
    const failedIds = new Set(failed.map((a) => a.id));
    const counted = uses.filter((u) => !u.analysisId || !failedIds.has(u.analysisId));

    const used = counted.length;
    const nextFreeAt = used >= PERSONAL_DAILY_ANALYSES
        ? new Date(new Date(counted[used - PERSONAL_DAILY_ANALYSES].createdAt).getTime() + PLAN_WINDOW_MS)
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

const BLOCKED_MESSAGES = {
    trial_ended: `Your organization's ${TRIAL_DAYS} day trial has ended. An owner can activate a plan to start new analyses. Everything already written stays available to read, edit and export.`,
    canceled: "This organization's plan has been cancelled. An owner can reactivate it to start new analyses. Everything already written stays available to read, edit and export.",
    suspended: 'This organization is suspended. Contact support to start new analyses. Everything already written stays available to read, edit and export.'
};

/**
 * Decides whether a new analysis may start, and throws if not.
 *
 *   - Inside an organization that is not entitled: 402 PLAN_TRIAL_ENDED.
 *   - A Personal user at the cap: 429 PLAN_LIMIT_REACHED with Retry-After.
 *
 * Call once per new analysis, after the duplicate check, inside the transaction that creates it.
 *
 * @param {string} userId
 * @param {{ db?: typeof prisma, now?: Date, organizationId?: string | null }} [opts]
 * @returns {Promise<{ limited: boolean }>} limited: the caller should write a ledger row
 */
export async function assertWithinPlanAllowance(userId, { db = prisma, now = new Date(), organizationId = null } = {}) {
    if (process.env.NODE_ENV === 'test' && process.env.ENFORCE_PLAN_LIMITS_IN_TEST !== 'true') return { limited: false };

    const allowance = await resolveAnalysisAllowance(userId, { db, now, organizationId });

    if (allowance.blocked) {
        const err = new Error(BLOCKED_MESSAGES[allowance.blocked.reason] || BLOCKED_MESSAGES.trial_ended);
        err.statusCode = 402;
        err.code = ErrorCodes.PLAN_TRIAL_ENDED;
        throw err;
    }
    if (allowance.unlimited || PERSONAL_DAILY_ANALYSES === 0) return { limited: false };

    const { used, nextFreeAt } = await windowUsage(userId, db, now);
    if (used < PERSONAL_DAILY_ANALYSES) return { limited: true };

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

/** Writes the ledger row for an accepted analysis. Call in the same transaction as the insert. */
export async function recordAllowanceUse(userId, analysisId, { db = prisma } = {}) {
    await db.analysisAllowanceUse.create({ data: { userId, analysisId } });
}

/**
 * What the plan allows and what has been used, for the UI.
 *
 * @param {string} userId
 * @param {{ db?: typeof prisma, now?: Date }} [opts]
 */
export async function getPlanUsage(userId, { db = prisma, now = new Date() } = {}) {
    const { allowance, hasBillingPortal } = await resolveAllowanceWithPortal(userId, { db, now });
    if (allowance.unlimited || PERSONAL_DAILY_ANALYSES === 0) {
        return {
            plan: allowance.source === 'organization' ? 'ORGANIZATION' : allowance.source === 'team' ? 'TEAM' : 'PERSONAL',
            unlimited: true,
            limit: null,
            used: null,
            remaining: null,
            resetsAt: null,
            trialEndsAt: allowance.trialEndsAt ? allowance.trialEndsAt.toISOString() : null,
            hasBillingPortal
        };
    }

    const { used, nextFreeAt } = await windowUsage(userId, db, now);
    return {
        plan: 'PERSONAL',
        unlimited: false,
        limit: PERSONAL_DAILY_ANALYSES,
        used,
        remaining: Math.max(0, PERSONAL_DAILY_ANALYSES - used),
        resetsAt: nextFreeAt ? nextFreeAt.toISOString() : null,
        trialEndsAt: null,
        hasBillingPortal
    };
}

/** Deletes ledger rows older than twice the window. Run from the reconciliation sweep. */
export async function pruneAllowanceUses({ db = prisma, now = new Date() } = {}) {
    const cutoff = new Date(now.getTime() - 2 * PLAN_WINDOW_MS);
    const { count } = await db.analysisAllowanceUse.deleteMany({ where: { createdAt: { lt: cutoff } } });
    return count;
}
