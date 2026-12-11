import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { evaluateOrgAccess } from '../planService.js';
import { sendCustomerEmail, trialReminderEmail } from '../customerEmail.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** The days before a hand-managed Team plan ends at which ops are reminded. */
export const TEAM_REMINDER_DAYS = Object.freeze([14, 3]);
/** A hand-managed Team plan keeps working this long after its end date (see isTeamActive). */
const TEAM_GRACE_DAYS = 2;
/** Organization plans set up by hand have no end date: ops are reminded once a year to check them. */
const ORG_REVIEW_LEAD_DAYS = 14;

const dayKey = (date) => new Date(date).toISOString().slice(0, 10);

/**
 * Claims one reminder before sending it. The unique (kind, subjectId, marker) row is what stops two
 * overlapping runs, or a retried run, from sending the same email twice. Returns false when it was
 * already claimed.
 */
async function claim(db, kind, subjectId, marker) {
    try {
        await db.billingReminderLog.create({ data: { kind, subjectId, marker } });
        return true;
    } catch (err) {
        if (err?.code === 'P2002') return false;
        throw err;
    }
}

/** A send that failed gives its claim back, so tomorrow's run tries again instead of never. */
async function release(db, kind, subjectId, marker) {
    try {
        await db.billingReminderLog.delete({ where: { kind_subjectId_marker: { kind, subjectId, marker } } });
    } catch (err) {
        logger.warn({ msg: 'Could not release a reminder claim', kind, error: err.message });
    }
}

/**
 * Which trial reminder an organization is due: 'TRIAL_2_DAYS' (day 5 of 7) or 'TRIAL_LAST_DAY'
 * (day 7). Pure. Null when it has no trial running, or more than 2 days left.
 */
export function trialReminderDue(org, now = new Date()) {
    const access = evaluateOrgAccess(org, now);
    if (access.reason !== 'trial' || !access.trialEndsAt) return null;
    if (org.billing?.dodoSubscriptionId) return null;
    const left = access.trialEndsAt.getTime() - now.getTime();
    if (left <= DAY_MS) return { kind: 'TRIAL_LAST_DAY', trialEndsAt: access.trialEndsAt };
    if (left <= 2 * DAY_MS) return { kind: 'TRIAL_2_DAYS', trialEndsAt: access.trialEndsAt };
    return null;
}

/**
 * Emails the owner of each organization whose trial is nearly over, once per reminder. The marker is
 * the trial's end day, so a trial ops extend gets its reminders again for the new end.
 */
export async function sendTrialReminders({ db = prisma, now = new Date(), send = sendCustomerEmail } = {}) {
    const orgs = await db.organization.findMany({
        where: {
            OR: [
                // An organization with no billing row has a trial counted from its creation.
                { billing: null, createdAt: { gt: new Date(now.getTime() - 7 * DAY_MS) } },
                { billing: { is: { status: 'TRIALING', trialEndsAt: { gt: now, lte: new Date(now.getTime() + 2 * DAY_MS) } } } }
            ]
        },
        select: {
            id: true, slug: true, name: true, createdAt: true,
            billing: { select: { status: true, onboardingStatus: true, trialEndsAt: true, dodoSubscriptionId: true } },
            owner: { select: { email: true, deletedAt: true } }
        }
    });

    const out = { checked: orgs.length, sent: 0, skipped: 0, failed: 0 };
    for (const org of orgs) {
        const due = trialReminderDue(org, now);
        if (!due || !org.owner?.email || org.owner.deletedAt) { out.skipped += 1; continue; }
        const marker = dayKey(due.trialEndsAt);
        if (!(await claim(db, due.kind, org.id, marker))) { out.skipped += 1; continue; }
        let result;
        try {
            result = await send({ to: org.owner.email, ...trialReminderEmail({ kind: due.kind, orgName: org.name, orgSlug: org.slug, endsAt: due.trialEndsAt }) });
        } catch {
            result = { sent: false, reason: 'provider_error' };
        }
        if (result.sent) {
            out.sent += 1;
        } else if (result.reason === 'not_configured' || result.reason === 'test') {
            // Nothing could have been sent: leave no claim behind, and do not count a failure.
            await release(db, due.kind, org.id, marker);
            out.skipped += 1;
        } else {
            await release(db, due.kind, org.id, marker);
            out.failed += 1;
        }
    }
    return out;
}

/**
 * Plans that ops manage by hand and that need a look soon: a dated Team plan about to end, and an
 * Organization set up by hand once a year. Carries no customer address: Team plans are named by
 * a short account ref plus the note ops wrote when they set it up (invoice number, what was agreed).
 */
export async function listManualPlansEndingSoon({ db = prisma, now = new Date() } = {}) {
    const lead = Math.max(...TEAM_REMINDER_DAYS);
    const users = await db.user.findMany({
        where: {
            plan: { in: ['TEAM', 'PRO'] },
            planSubscriptionId: null,
            deletedAt: null,
            planPeriodEnd: { gt: new Date(now.getTime() - TEAM_GRACE_DAYS * DAY_MS), lte: new Date(now.getTime() + lead * DAY_MS) }
        },
        select: { id: true, plan: true, planPeriodEnd: true }
    });

    // A subscriber whose Dodo plan lapsed also has no subscription id and a dated end, so "set by
    // hand" is proven only by the audit row ops leave when they set a plan.
    const notes = new Map();
    const setByOps = new Set();
    if (users.length) {
        const audits = await db.auditLog.findMany({
            where: { action: 'USER_PLAN_SET_BY_OPS', userId: { in: users.map((u) => u.id) } },
            orderBy: { createdAt: 'desc' },
            select: { userId: true, metadata: true }
        });
        for (const a of audits) {
            setByOps.add(a.userId);
            if (!notes.has(a.userId) && typeof a.metadata?.note === 'string') notes.set(a.userId, a.metadata.note);
        }
    }

    const items = users.filter((u) => setByOps.has(u.id)).map((u) => {
        const daysLeft = Math.ceil((new Date(u.planPeriodEnd).getTime() - now.getTime()) / DAY_MS) || 0;
        return {
            kind: 'TEAM_ENDING',
            subjectId: u.id,
            ref: u.id.slice(0, 8),
            plan: u.plan,
            endsAt: new Date(u.planPeriodEnd),
            daysLeft,
            note: scrubNote(notes.get(u.id)),
            // 'MANUAL_TEAM_3D' covers the last 3 days, 'MANUAL_TEAM_14D' the days before that.
            reminder: daysLeft <= Math.min(...TEAM_REMINDER_DAYS) ? 'MANUAL_TEAM_3D' : 'MANUAL_TEAM_14D'
        };
    });

    const orgs = await db.organization.findMany({
        where: { billing: { is: { status: 'MANUAL' } } },
        select: { id: true, slug: true, createdAt: true, billing: { select: { activatedAt: true, opsNotes: true } } }
    });
    for (const org of orgs) {
        const anchor = new Date(org.billing?.activatedAt || org.createdAt);
        const next = nextAnniversary(anchor, now);
        const daysLeft = Math.ceil((next.getTime() - now.getTime()) / DAY_MS) || 0;
        if (daysLeft > ORG_REVIEW_LEAD_DAYS) continue;
        items.push({
            kind: 'ORG_REVIEW',
            subjectId: org.id,
            ref: org.slug,
            endsAt: next,
            daysLeft,
            note: scrubNote(org.billing?.opsNotes),
            reminder: 'MANUAL_ORG_REVIEW'
        });
    }

    return items.sort((a, b) => a.endsAt - b.endsAt);
}

/** The next time the anchor's month and day come round, today included. */
export function nextAnniversary(anchor, now) {
    // The day a plan was set up is not its anniversary: the first review comes a year later.
    const year = Math.max(now.getUTCFullYear(), anchor.getUTCFullYear() + 1);
    const candidate = new Date(Date.UTC(year, anchor.getUTCMonth(), anchor.getUTCDate()));
    return candidate.getTime() + DAY_MS <= now.getTime()
        ? new Date(Date.UTC(year + 1, anchor.getUTCMonth(), anchor.getUTCDate()))
        : candidate;
}

/** Notes are free text ops typed. An address pasted into one must not travel to mail, the Attention list or logs. */
export function scrubNote(note) {
    if (typeof note !== 'string') return null;
    // Any run of non-space characters around an @ goes, whatever the local part holds (accents,
    // quotes, full-width @): a missed address is worse than a mangled note.
    const clean = note.replace(/\S*(?:[@＠﹫]|&#0*64;|&#x0*40;|&commat;)\S*/gi, '[email removed]').trim();
    return clean || null;
}

/** One email to ops listing what is coming up, once per plan and reminder. Never names a customer address. */
export async function sendManualPlanReminders({ db = prisma, now = new Date(), send = sendCustomerEmail, opsEmail = process.env.ADMIN_ALERT_EMAIL } = {}) {
    const items = await listManualPlansEndingSoon({ db, now });
    const out = { due: items.length, sent: 0, skipped: 0, failed: 0 };
    if (!items.length) return out;
    if (!opsEmail) return { ...out, skipped: items.length, reason: 'no_ops_email' };

    const fresh = [];
    for (const item of items) {
        const marker = dayKey(item.endsAt);
        if (await claim(db, item.reminder, item.subjectId, marker)) fresh.push({ ...item, marker });
        else out.skipped += 1;
    }
    if (!fresh.length) return out;

    const frontend = (process.env.FRONTEND_URL || 'https://sra-xi.vercel.app').replace(/\/$/, '');
    const lines = fresh.map((i) => i.kind === 'TEAM_ENDING'
        ? `- Team plan set by hand, account ref ${i.ref}: ${i.daysLeft > 0 ? `ends in ${i.daysLeft} day${i.daysLeft === 1 ? '' : 's'}` : 'has ended and is in its 2 day grace period'} (${dayKey(i.endsAt)}).${i.note ? ` Note when set up: ${i.note}` : ''}`
        : `- Organization ${i.ref} (set up by hand): yearly review due ${dayKey(i.endsAt)}.${i.note ? ` Note: ${i.note}` : ''}`);
    let result;
    try {
        result = await send({
            to: opsEmail,
            subject: `[SRA Ops] ${fresh.length} hand-managed plan${fresh.length === 1 ? '' : 's'} need a look`,
            text: [...lines, '', `Open the admin portal: ${frontend}/admin?tab=attention`].join('\n')
        });
    } catch {
        result = { sent: false, reason: 'provider_error' };
    }
    if (result.sent) {
        out.sent = fresh.length;
    } else {
        for (const i of fresh) await release(db, i.reminder, i.subjectId, i.marker);
        if (result.reason === 'not_configured' || result.reason === 'test') out.skipped += fresh.length;
        else out.failed = fresh.length;
    }
    return out;
}

export async function runBillingReminders(opts = {}) {
    const trial = await sendTrialReminders(opts);
    const manual = await sendManualPlanReminders(opts);
    return { trial, manual };
}
