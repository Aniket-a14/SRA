/**
 * The refund and record-keeping rules that Terms and Privacy promise, as code.
 *
 * Terms section 4: a refund can be asked for within 14 days of the first payment for a plan.
 * Terms section 6: the setup fee for a dedicated server is refundable until our team starts work
 * on that server. Privacy "How long we keep it": billing records are kept 7 years, then deleted.
 *
 * Pure functions only, so the rules can be tested without a database or Dodo. If a number here
 * changes, the matching sentence on the Terms or Privacy page changes in the same commit; the
 * test in refund_policy.test.js reads those pages and fails when they drift apart.
 */

export const REFUND_WINDOW_DAYS = 14;
export const BILLING_RECORD_RETENTION_YEARS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

function asDate(value) {
    if (value === null || value === undefined || value === '') return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Is a plan refund still inside the window? `firstPaymentAt` is when the first payment for the
 * plan was taken. The last instant that counts is exactly 14 x 24 hours after it.
 */
export function planRefundWindow({ firstPaymentAt, now = new Date() } = {}) {
    const paidAt = asDate(firstPaymentAt);
    const at = asDate(now);
    if (!paidAt || !at) {
        return { known: false, eligible: false, deadline: null, daysLeft: null, reason: 'The first payment date is not known, so the window cannot be checked.' };
    }
    const deadline = new Date(paidAt.getTime() + REFUND_WINDOW_DAYS * DAY_MS);
    const msLeft = deadline.getTime() - at.getTime();
    if (msLeft >= 0) {
        return {
            known: true,
            eligible: true,
            deadline: deadline.toISOString(),
            daysLeft: Math.ceil(msLeft / DAY_MS),
            reason: `Inside the ${REFUND_WINDOW_DAYS}-day window.`
        };
    }
    return {
        known: true,
        eligible: false,
        deadline: deadline.toISOString(),
        daysLeft: 0,
        reason: `The ${REFUND_WINDOW_DAYS}-day window ended ${Math.floor(-msLeft / DAY_MS)} day(s) ago. Refund only where the law requires it or we charged in error.`
    };
}

/**
 * Has our team started work on the organization's dedicated server? Any of these says yes:
 * ops ticked "work started", ops saved a server address (provisionedAt or opsManagedTeiUrl), or
 * ops ticked "server ready". The customer's own save button cannot set or clear any of them
 * (orgService keeps them from the stored policy, not from the incoming one).
 */
export function serverWorkStarted(policies) {
    const emb = policies && typeof policies === 'object' && policies.embeddings && typeof policies.embeddings === 'object'
        ? policies.embeddings
        : {};
    const startedAt = emb.serverWorkStartedAt || emb.provisionedAt || emb.serverReadyAt || null;
    const hasAddress = Boolean(emb.opsManagedTeiUrl);
    return { started: Boolean(startedAt || hasAddress), startedAt: startedAt ? String(startedAt) : null };
}

export function setupFeeRefundStatus({ policies, dedicatedServerRegion = null } = {}) {
    const work = serverWorkStarted(policies);
    if (work.started) {
        return {
            eligible: false,
            workStarted: true,
            workStartedAt: work.startedAt,
            reason: 'Our team has started work on the server, so the setup fee is no longer refundable.'
        };
    }
    return {
        eligible: true,
        workStarted: false,
        workStartedAt: null,
        reason: dedicatedServerRegion
            ? 'Work on the server has not started, so the setup fee is still refundable.'
            : 'No dedicated server is set on this organization, and work has not started.'
    };
}

/** Billing records older than this are deleted. Calendar years, so leap days do not shift it. */
export function billingRecordCutoff(now = new Date()) {
    const at = asDate(now) || new Date();
    const cutoff = new Date(at.getTime());
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - BILLING_RECORD_RETENTION_YEARS);
    return cutoff;
}
