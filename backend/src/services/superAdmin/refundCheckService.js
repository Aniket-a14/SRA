import prisma from '../../config/prisma.js';
import { getDodoSubscription } from '../billing/dodoApi.js';
import { planRefundWindow, setupFeeRefundStatus, REFUND_WINDOW_DAYS } from '../billing/refundPolicy.js';

function opsError(message, statusCode, code) {
    const err = new Error(message);
    err.statusCode = statusCode;
    if (code) err.code = code;
    err.exposeToClient = true;
    return err;
}

/**
 * Read-only answer to "can this customer still have a refund under our Terms?", for the person
 * handling a refund request. It never issues a refund and never changes anything.
 *
 * kind "plan": the 14-day window, counted from the first payment. The date comes from Dodo (the
 * subscription's created_at) because our own database does not keep payment dates. Pass an account
 * `email` (Pro or Team) or an organization `orgId`.
 *
 * kind "setup": the setup fee, refundable until our team starts work on the server. Pass `orgId`.
 * No Dodo call: the moment work starts is recorded on the organization by ops.
 *
 * The customer's email is used to find the account and is never returned.
 */
export async function checkRefundEligibility({
    kind,
    email = null,
    orgId = null,
    now = new Date(),
    db = prisma,
    fetchSubscription = getDodoSubscription
} = {}) {
    if (kind === 'setup') {
        if (!orgId) throw opsError('The setup fee check needs an organization.', 400, 'VALIDATION_FAILED');
        const org = await db.organization.findUnique({
            where: { id: orgId },
            select: { id: true, slug: true, policies: true, billing: { select: { dedicatedServerRegion: true } } }
        });
        if (!org) throw opsError('Organization not found', 404, 'NOT_FOUND');
        return {
            kind: 'setup',
            target: 'organization',
            orgSlug: org.slug,
            ...setupFeeRefundStatus({ policies: org.policies, dedicatedServerRegion: org.billing?.dedicatedServerRegion || null })
        };
    }

    if (kind !== 'plan') throw opsError('kind must be "plan" or "setup".', 400, 'VALIDATION_FAILED');
    if (Boolean(email) === Boolean(orgId)) {
        throw opsError('Give either an account email or an organization, not both.', 400, 'VALIDATION_FAILED');
    }

    let subscriptionId;
    let target;
    let orgSlug = null;
    if (email) {
        const user = await db.user.findUnique({
            where: { email: String(email).trim().toLowerCase() },
            select: { planSubscriptionId: true, deletedAt: true }
        });
        if (!user || user.deletedAt) throw opsError('No active account with that email', 404, 'NOT_FOUND');
        subscriptionId = user.planSubscriptionId;
        target = 'account';
    } else {
        const org = await db.organization.findUnique({
            where: { id: orgId },
            select: { slug: true, billing: { select: { dodoSubscriptionId: true } } }
        });
        if (!org) throw opsError('Organization not found', 404, 'NOT_FOUND');
        subscriptionId = org.billing?.dodoSubscriptionId || null;
        target = 'organization';
        orgSlug = org.slug;
    }
    if (!subscriptionId) {
        throw opsError('No paid subscription is tracked for this customer, so there is no first payment to count from.', 409, 'BILLING_NO_SUBSCRIPTION');
    }

    const subscription = await fetchSubscription(subscriptionId);
    const window = planRefundWindow({ firstPaymentAt: subscription?.created_at, now });
    if (!window.known) {
        // Never guess a date: a wrong "yes" refunds money we owe nothing on, a wrong "no" refuses
        // a customer who is owed it. Send ops to the Dodo dashboard instead.
        throw opsError(
            'Dodo did not return when this subscription started. Read the first payment date in the Dodo dashboard instead.',
            502,
            'BILLING_PROVIDER_ERROR'
        );
    }
    return {
        kind: 'plan',
        target,
        ...(orgSlug ? { orgSlug } : {}),
        windowDays: REFUND_WINDOW_DAYS,
        firstPaymentAt: new Date(subscription.created_at).toISOString(),
        eligible: window.eligible,
        deadline: window.deadline,
        daysLeft: window.daysLeft,
        reason: window.reason
    };
}
