import prisma from '../config/prisma.js';
import { ErrorCodes } from '../utils/errorCodes.js';

/**
 * Plan entitlements: who may start a new analysis.
 *
 *   Personal (free)       PERSONAL_DAILY_ANALYSES per rolling 24 hours. Personal only (cannot
 *                         create teams).
 *   Pro ($12 / month)     unlimited analyses for one person everywhere. Personal only (cannot
 *                         create teams).
 *   Team ($49 / month)    one subscription, bought by one person, for a shared workspace of up to
 *                         TEAM_BASE_SEATS + teamExtraSeats seat holders (OWNER, ADMIN, EDITOR) plus
 *                         up to TEAM_VIEWER_CAP distinct Viewers at no cost, across every team the
 *                         buyer owns outside an organization. The buyer is unlimited everywhere
 *                         while User.plan is TEAM and the paid period has not ended (plus a two day
 *                         grace for a late renewal webhook). Inside a team the buyer owns, outside
 *                         any organization, the buyer and the covered seat holders (ordered by when
 *                         they first joined any of the buyer's teams) are unlimited; members' own
 *                         private projects stay on their own plan. A shared workspace whose owner
 *                         has no active Team cannot start analyses.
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
/** Seat-taking roles included in Team's base seats across every team the buyer owns. */
export const TEAM_BASE_SEATS = 5;
export const TEAM_SEATS = TEAM_BASE_SEATS;
export const TEAM_VIEWER_CAP = 20;
/**
 * Organization: read-only Auditors are viewers. They never take one of the paid people seats, and
 * an organization may have this many at no cost (Team has 20; an organization has more, since a
 * higher plan includes everything the lower one does).
 */
export const ORG_VIEWER_ROLE = 'AUDITOR';
export const ORG_VIEWER_CAP = 30;
export const MAX_EXTRA_SEATS = 50;
export const SEAT_ROLES = new Set(['OWNER', 'ADMIN', 'EDITOR']);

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
 * @property {'pro' | 'team' | 'organization' | null} source
 * @property {Date | null} trialEndsAt        set when the unlimited access comes from a trial
 * @property {{ reason: string, limit?: number } | null} blocked  set when a workspace may not start analyses
 */

/**
 * Paid individual plan check (PRO or TEAM) while paid, through the grace window after the period
 * end, and with no end date at all (granted by ops). Callers gating team features must check
 * `isTeamPlanActive` (or `user.plan === 'TEAM'`) specifically.
 */
export function isTeamActive(user, now = new Date()) {
    if (user?.plan !== 'TEAM' && user?.plan !== 'PRO') return false;
    if (!user.planPeriodEnd) return true;
    return new Date(user.planPeriodEnd).getTime() + TEAM_GRACE_MS > now.getTime();
}

/** True only when the user holds an active TEAM plan (not PRO or PERSONAL). */
export function isTeamPlanActive(user, now = new Date()) {
    return user?.plan === 'TEAM' && isTeamActive(user, now);
}

/** Seat limit for a Team owner: 5 base seats plus paid extra seats (0..50). */
export function seatLimitForOwner(owner) {
    const raw = Number(owner?.teamExtraSeats || 0);
    const extra = Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), MAX_EXTRA_SEATS) : 0;
    return TEAM_BASE_SEATS + extra;
}

/**
 * Computes seat holders and distinct Viewers across every team `ownerId` owns outside an
 * organization (`organizationId: null`), ordered by when each person first joined any of those teams.
 *
 * Anyone holding OWNER, ADMIN, or EDITOR in at least one of those teams takes a seat (even if
 * they are a Viewer in another). Only people who are solely VIEWER across all of the owner's
 * teams count as Viewers.
 *
 * @returns {Promise<{ seatHolders: string[], viewers: string[], seatsUsed: number, viewersUsed: number }>}
 */
export async function getTeamRoster(ownerId, { db = prisma } = {}) {
    const members = await db.teamMember.findMany({
        where: { team: { ownerId, organizationId: null }, userId: { not: ownerId } },
        select: { userId: true, role: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }]
    });
    const firstOrder = [];
    const seen = new Set();
    const hasSeatRole = new Set();
    const seatCountByUserId = new Map();

    for (const m of members) {
        if (!m?.userId || m.userId === ownerId) continue;
        if (!seen.has(m.userId)) {
            seen.add(m.userId);
            firstOrder.push(m.userId);
        }
        if (m.role !== 'VIEWER') {
            hasSeatRole.add(m.userId);
            seatCountByUserId.set(m.userId, (seatCountByUserId.get(m.userId) || 0) + 1);
        }
    }

    const seatHolders = [ownerId, ...firstOrder.filter((uid) => hasSeatRole.has(uid))];
    const viewers = firstOrder.filter((uid) => !hasSeatRole.has(uid));
    return {
        seatHolders,
        viewers,
        seatsUsed: seatHolders.length,
        viewersUsed: viewers.length,
        seatCountByUserId
    };
}

/**
 * The seat holders covered by a Team subscription: the owner and the first (limit - 1) others
 * with a seat role, ordered by when they first joined any of the owner's non-org teams.
 *
 * @returns {Promise<string[]>}
 */
export async function teamSeatHolders(ownerId, { db = prisma, limit = TEAM_BASE_SEATS } = {}) {
    return (await getTeamRoster(ownerId, { db })).seatHolders.slice(0, limit);
}

/** How many people take a seat in `ownerId`'s non-org teams (owner included, uncapped). */
export async function countTeamSeatsUsed(ownerId, { db = prisma } = {}) {
    return (await getTeamRoster(ownerId, { db })).seatsUsed;
}

/**
 * @param {string} userId
 * @param {{ db?: typeof prisma, now?: Date, organizationId?: string | null, teamWorkspace?: { ownerId: string } | null }} [opts]
 *   organizationId: the organization the analysis is for. Work inside an organization is decided
 *   by that organization alone.
 *   teamWorkspace: set when the analysis is in a project of a team outside any organization. Work
 *   there is decided by the team owner's Team plan alone.
 * @returns {Promise<{ allowance: Allowance, hasBillingPortal: boolean, extraSeats?: number, periodEnd?: Date | null }>}
 */
async function resolveAllowanceWithPortal(userId, { db = prisma, now = new Date(), organizationId = null, teamWorkspace = null } = {}) {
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

    if (teamWorkspace?.ownerId) {
        const owner = await db.user.findUnique({
            where: { id: teamWorkspace.ownerId },
            select: { plan: true, planPeriodEnd: true, teamExtraSeats: true, deletedAt: true }
        });
        const blocked = (reason, extra = {}) => ({
            allowance: { unlimited: false, source: null, trialEndsAt: null, blocked: { reason, ...extra } },
            hasBillingPortal: false
        });
        if (!owner || owner.deletedAt || !isTeamPlanActive(owner, now)) return blocked('team_inactive');
        const limit = seatLimitForOwner(owner);
        const holders = await teamSeatHolders(teamWorkspace.ownerId, { db, limit });
        if (!holders.includes(userId)) return blocked('team_seats', { limit });
        return { allowance: { unlimited: true, source: 'team', trialEndsAt: null, blocked: null }, hasBillingPortal: false };
    }

    const user = await db.user.findUnique({
        where: { id: userId },
        select: { plan: true, planPeriodEnd: true, planSubscriptionId: true, teamExtraSeats: true }
    });
    // Any tracked subscription, not only an active plan: after a refund or dispute revokes access
    // the subscription can still renew, and the portal is where the customer cancels it.
    const hasBillingPortal = Boolean(user?.planSubscriptionId);
    if (isTeamActive(user, now)) {
        const source = user.plan === 'PRO' ? 'pro' : 'team';
        const extraSeats = source === 'team' ? seatLimitForOwner(user) - TEAM_BASE_SEATS : 0;
        return {
            allowance: { unlimited: true, source, trialEndsAt: null, blocked: null },
            hasBillingPortal,
            extraSeats,
            periodEnd: user.planPeriodEnd || null
        };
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

export async function resolveAnalysisAllowance(userId, { db = prisma, now = new Date(), organizationId = null, teamWorkspace = null } = {}) {
    const { allowance } = await resolveAllowanceWithPortal(userId, { db, now, organizationId, teamWorkspace });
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
    suspended: 'This organization is suspended. Contact support to start new analyses. Everything already written stays available to read, edit and export.',
    team_inactive: "This shared workspace's Team plan is not active. Its owner can renew Team to start new analyses here. Everything already written stays available to read, edit and export."
};

function formatBlockedMessage(blocked) {
    if (blocked?.reason === 'team_seats') {
        const limit = blocked.limit || TEAM_BASE_SEATS;
        return `Team covers ${limit} seats and this shared workspace's plan is full, so you can't start analyses here. Ask the owner to free a seat or add extra seats, or work in your own projects.`;
    }
    return BLOCKED_MESSAGES[blocked?.reason] || BLOCKED_MESSAGES.trial_ended;
}

/**
 * Decides whether a new analysis may start, and throws if not.
 *
 *   - Inside an organization that is not entitled, or a shared workspace whose owner has no
 *     active Team (or that has no seat for this person): 402 PLAN_TRIAL_ENDED.
 *   - A Personal user at the cap: 429 PLAN_LIMIT_REACHED with Retry-After.
 *
 * Call once per new analysis, after the duplicate check, inside the transaction that creates it.
 *
 * @param {string} userId
 * @param {{ db?: typeof prisma, now?: Date, organizationId?: string | null, teamWorkspace?: { ownerId: string } | null }} [opts]
 * @returns {Promise<{ limited: boolean }>} limited: the caller should write a ledger row
 */
export async function assertWithinPlanAllowance(userId, { db = prisma, now = new Date(), organizationId = null, teamWorkspace = null } = {}) {
    if (process.env.NODE_ENV === 'test' && process.env.ENFORCE_PLAN_LIMITS_IN_TEST !== 'true') return { limited: false };

    const allowance = await resolveAnalysisAllowance(userId, { db, now, organizationId, teamWorkspace });

    if (allowance.blocked) throw planBlockedError(allowance.blocked);
    if (allowance.unlimited || PERSONAL_DAILY_ANALYSES === 0) return { limited: false };

    const { used, nextFreeAt } = await windowUsage(userId, db, now);
    if (used < PERSONAL_DAILY_ANALYSES) return { limited: true };

    const wait = describeWait(nextFreeAt, now);
    const err = new Error(
        `You have used your ${PERSONAL_DAILY_ANALYSES} analyses for today on the Personal plan. ` +
        `Your next one is available in ${wait.label}. Upgrade to Pro for unlimited analyses, or to Team to work with others.`
    );
    err.statusCode = 429;
    err.code = ErrorCodes.PLAN_LIMIT_REACHED;
    err.retryAfter = wait.seconds;
    throw err;
}

function planBlockedError(blocked) {
    const err = new Error(formatBlockedMessage(blocked));
    err.statusCode = 402;
    err.code = ErrorCodes.PLAN_TRIAL_ENDED;
    return err;
}

export const SUITE_PLAN_MESSAGE =
    'Document suites (URS, FRS and design documents written together and linked) are on Pro, Team and Organization. ' +
    'The Personal plan writes one specification at a time. Upgrade to Pro to generate a suite.';

/**
 * Multi-document suites are a paid feature: a person on the Personal plan writes one document at
 * a time. Anyone with unlimited access (Pro, a Team seat, or a paid or trialing Organization) may
 * create and generate suites; everyone else gets 403 PLAN_003. A workspace that is blocked (trial
 * ended, cancelled, no seat) gets the same 402 as starting an analysis. Reading, exporting and
 * attaching to an existing suite are not gated here.
 */
export async function assertSuiteAllowance(userId, { db = prisma, now = new Date(), organizationId = null, teamWorkspace = null } = {}) {
    if (process.env.NODE_ENV === 'test' && process.env.ENFORCE_PLAN_LIMITS_IN_TEST !== 'true') return;

    const allowance = await resolveAnalysisAllowance(userId, { db, now, organizationId, teamWorkspace });
    if (allowance.unlimited) return;
    if (allowance.blocked) throw planBlockedError(allowance.blocked);

    const err = new Error(SUITE_PLAN_MESSAGE);
    err.statusCode = 403;
    err.code = ErrorCodes.PLAN_REQUIRED;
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
    const { allowance, hasBillingPortal, extraSeats = 0, periodEnd = null } = await resolveAllowanceWithPortal(userId, { db, now });
    if (allowance.unlimited || PERSONAL_DAILY_ANALYSES === 0) {
        const plan = allowance.source === 'organization'
            ? 'ORGANIZATION'
            : allowance.source === 'pro'
                ? 'PRO'
                : allowance.source === 'team'
                    ? 'TEAM'
                    : 'PERSONAL';
        let teamSeats = null;
        if (allowance.source === 'team') {
            const roster = await getTeamRoster(userId, { db });
            teamSeats = {
                used: roster.seatsUsed,
                limit: TEAM_BASE_SEATS + extraSeats,
                extraSeats,
                viewersUsed: roster.viewersUsed,
                viewersLimit: TEAM_VIEWER_CAP
            };
        }
        return {
            plan,
            unlimited: true,
            limit: null,
            used: null,
            remaining: null,
            resetsAt: null,
            trialEndsAt: allowance.trialEndsAt ? allowance.trialEndsAt.toISOString() : null,
            hasBillingPortal,
            // Last paid instant of an individual Pro or Team plan. Null for organizations and ops grants.
            periodEnd: periodEnd ? new Date(periodEnd).toISOString() : null,
            teamSeats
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
        hasBillingPortal,
        periodEnd: null,
        teamSeats: null
    };
}

/** Deletes ledger rows older than twice the window. Run from the reconciliation sweep. */
export async function pruneAllowanceUses({ db = prisma, now = new Date() } = {}) {
    const cutoff = new Date(now.getTime() - 2 * PLAN_WINDOW_MS);
    const { count } = await db.analysisAllowanceUse.deleteMany({ where: { createdAt: { lt: cutoff } } });
    return count;
}
