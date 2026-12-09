import crypto from 'node:crypto';
import prisma from '../../config/prisma.js';
import { auditOrgAction, auditAccountAction } from '../../middleware/auditLogger.js';
import { notifyPlatformOps } from '../superAdmin/opsNotifier.js';
import { applyUserPlanEvent } from './userPlanBilling.js';

const REPLAY_TOLERANCE_SECONDS = 300;

export function isDodoWebhookConfigured() {
    return Boolean(process.env.DODO_PAYMENTS_WEBHOOK_SECRET?.trim());
}

function safeEqualText(a, b) {
    const bufA = Buffer.from(String(a || ''), 'utf8');
    const bufB = Buffer.from(String(b || ''), 'utf8');
    if (bufA.length === 0 || bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function decodeStandardSecret(rawSecret) {
    const trimmed = String(rawSecret || '').trim();
    if (trimmed.startsWith('whsec_')) {
        return Buffer.from(trimmed.slice('whsec_'.length), 'base64');
    }
    return Buffer.from(trimmed, 'utf8');
}

/**
 * Verifies Dodo Payments Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`)
 * as well as direct `x-dodo-signature` HMAC-SHA256 headers using timing-safe comparisons.
 */
export function verifyDodoWebhookSignature({ rawBody, headers = {}, secret = process.env.DODO_PAYMENTS_WEBHOOK_SECRET } = {}) {
    const cleanSecret = String(secret || '').trim();
    if (!cleanSecret) return false;

    const bodyText = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
    const normalizedHeaders = {};
    for (const [k, v] of Object.entries(headers || {})) {
        normalizedHeaders[k.toLowerCase()] = Array.isArray(v) ? v[0] : v;
    }

    // 1. Standard Webhooks spec (used by Dodo Payments)
    const webhookId = normalizedHeaders['webhook-id'];
    const webhookTs = normalizedHeaders['webhook-timestamp'];
    const webhookSig = normalizedHeaders['webhook-signature'];
    if (webhookId && webhookTs && webhookSig) {
        const tsNum = Number(webhookTs);
        if (!Number.isFinite(tsNum) || Math.abs(Math.floor(Date.now() / 1000) - tsNum) > REPLAY_TOLERANCE_SECONDS) {
            return false;
        }
        const signedPayload = `${webhookId}.${webhookTs}.${bodyText}`;
        const keyBytes = decodeStandardSecret(cleanSecret);
        const expectedB64 = crypto.createHmac('sha256', keyBytes).update(signedPayload).digest('base64');
        const candidates = String(webhookSig).split(/\s+/).filter(Boolean);
        return candidates.some((part) => {
            const [, sigValue] = part.includes(',') ? part.split(',', 2) : ['v1', part];
            return safeEqualText(sigValue, expectedB64);
        });
    }

    // 2. Fallback direct HMAC-SHA256 header (`x-dodo-signature`)
    const directSig = normalizedHeaders['x-dodo-signature'];
    if (directSig) {
        const cleanedSig = String(directSig).replace(/^sha256=/i, '').trim();
        const expectedHex = crypto.createHmac('sha256', cleanSecret).update(bodyText).digest('hex');
        return safeEqualText(cleanedSig.toLowerCase(), expectedHex.toLowerCase());
    }

    return false;
}

function resolvePlanTierFromPayload(data = {}, metadata = {}) {
    const rawTier = String(metadata.planTier || metadata.plan_tier || '').trim().toUpperCase();
    if (['TRIAL', 'TEAM', 'ORGANIZATION', 'ENTERPRISE'].includes(rawTier)) {
        return rawTier;
    }
    const productId = String(data.product_id || data.productId || '').trim();
    if (productId && [process.env.DODO_PRODUCT_TEAM_ID, process.env.DODO_PRODUCT_TEAM_ANNUAL_ID].includes(productId)) {
        return 'TEAM';
    }
    if (productId && [process.env.DODO_PRODUCT_ENTERPRISE_ID].includes(productId)) {
        return 'ENTERPRISE';
    }
    return 'ORGANIZATION';
}

function mapEventTransition(eventType) {
    const normalized = String(eventType || '').trim().toLowerCase();
    if (normalized === 'subscription.active' || normalized === 'payment.succeeded') {
        return { status: 'ACTIVE', auditAction: 'ORG_BILLING_ACTIVATED', eventCategory: 'ACTIVATED' };
    }
    if (normalized === 'subscription.renewed') {
        return { status: 'ACTIVE', auditAction: 'ORG_BILLING_RENEWED', eventCategory: 'RENEWED' };
    }
    if (normalized === 'subscription.on_hold' || normalized === 'payment.failed') {
        return { status: 'PAST_DUE', auditAction: 'ORG_BILLING_PAYMENT_FAILED', eventCategory: 'PAYMENT_FAILED' };
    }
    if (normalized === 'subscription.cancelled' || normalized === 'subscription.expired') {
        return { status: 'CANCELED', auditAction: 'ORG_BILLING_CANCELED', eventCategory: 'CANCELED' };
    }
    return null;
}

async function resolveTargetOrganization(tx, { metadata = {}, data = {} }) {
    const orgId = metadata.organizationId || metadata.organization_id || null;
    if (orgId) {
        const org = await tx.organization.findUnique({
            where: { id: String(orgId) },
            select: { id: true, slug: true }
        });
        if (org) return org;
    }

    const orgSlug = metadata.organizationSlug || metadata.organization_slug || null;
    if (orgSlug) {
        const org = await tx.organization.findUnique({
            where: { slug: String(orgSlug) },
            select: { id: true, slug: true }
        });
        if (org) return org;
    }

    const subId = data.subscription_id || data.subscriptionId || null;
    if (subId) {
        const billing = await tx.organizationBilling.findUnique({
            where: { dodoSubscriptionId: String(subId) },
            select: { organization: { select: { id: true, slug: true } } }
        });
        if (billing?.organization) return billing.organization;
    }

    const customerEmail = data.customer?.email || metadata.email || null;
    if (customerEmail) {
        const org = await tx.organization.findFirst({
            where: { owner: { email: String(customerEmail).trim().toLowerCase() } },
            orderBy: { createdAt: 'desc' },
            select: { id: true, slug: true }
        });
        if (org) return org;
    }

    return null;
}

/**
 * Idempotently processes a verified Dodo Payments webhook payload, updating OrganizationBilling
 * and dispatching zero-PII operator notifications.
 */
export async function processDodoWebhookEvent({
    eventId,
    eventType,
    payload = {},
    db = prisma,
    fetchImpl = fetch
} = {}) {
    const resolvedEventId = String(eventId || payload?.event_id || payload?.id || '').trim();
    const resolvedType = String(eventType || payload?.type || payload?.event_type || 'unknown').trim();
    const data = payload?.data || payload || {};
    const metadata = data?.metadata || payload?.metadata || {};

    if (!resolvedEventId) {
        const err = new Error('Webhook event ID is required');
        err.statusCode = 400;
        throw err;
    }

    const outcome = await db.$transaction(async (tx) => {
        const existingEvent = await tx.billingWebhookEvent.findUnique({
            where: { externalEventId: resolvedEventId },
            select: { id: true, organizationId: true }
        });
        if (existingEvent) {
            return { deduplicated: true, organizationId: existingEvent.organizationId };
        }

        const targetOrg = await resolveTargetOrganization(tx, { metadata, data });
        await tx.billingWebhookEvent.create({
            data: {
                provider: 'DODO',
                externalEventId: resolvedEventId,
                eventType: resolvedType,
                organizationId: targetOrg?.id || null
            }
        });

        // A Team purchase that is not tied to an organization belongs to the buyer's own account.
        if (!targetOrg) {
            const userPlan = await applyUserPlanEvent(tx, { eventType: resolvedType, data, metadata });
            if (userPlan) {
                return { deduplicated: false, ignored: false, organizationId: null, userPlan };
            }
        }

        const transition = mapEventTransition(resolvedType);
        if (!transition || !targetOrg) {
            return {
                deduplicated: false,
                ignored: true,
                organizationId: targetOrg?.id || null,
                orgSlug: targetOrg?.slug || null
            };
        }

        const existingBilling = await tx.organizationBilling.findUnique({
            where: { organizationId: targetOrg.id },
            select: { id: true, seatLimit: true, onboardingStatus: true }
        });

        const parsedSeats = Number(data.quantity || metadata.seatLimit || metadata.seats || existingBilling?.seatLimit || 10);
        const seatLimit = Number.isFinite(parsedSeats) && parsedSeats > 0 ? Math.min(Math.round(parsedSeats), 10000) : 10;
        const planTier = resolvePlanTierFromPayload(data, metadata);
        const periodEndRaw = data.next_billing_date || data.current_period_end || null;
        const currentPeriodEnd = periodEndRaw && !Number.isNaN(Date.parse(periodEndRaw)) ? new Date(periodEndRaw) : undefined;
        const cycle = data.payment_frequency_interval ? String(data.payment_frequency_interval).toLowerCase() : undefined;

        const billing = await tx.organizationBilling.upsert({
            where: { organizationId: targetOrg.id },
            create: {
                organizationId: targetOrg.id,
                planTier,
                status: transition.status,
                billingCycle: cycle || null,
                seatLimit,
                dodoCustomerId: data.customer?.customer_id || data.customer_id || null,
                dodoSubscriptionId: data.subscription_id || null,
                dodoProductId: data.product_id || null,
                currentPeriodEnd: currentPeriodEnd || null,
                onboardingStatus: 'NEEDS_SETUP'
            },
            update: {
                planTier,
                status: transition.status,
                ...(cycle ? { billingCycle: cycle } : {}),
                seatLimit,
                ...(data.customer?.customer_id || data.customer_id
                    ? { dodoCustomerId: String(data.customer?.customer_id || data.customer_id) }
                    : {}),
                ...(data.subscription_id ? { dodoSubscriptionId: String(data.subscription_id) } : {}),
                ...(data.product_id ? { dodoProductId: String(data.product_id) } : {}),
                ...(currentPeriodEnd ? { currentPeriodEnd } : {}),
                ...(transition.eventCategory === 'ACTIVATED' && !existingBilling
                    ? { onboardingStatus: 'NEEDS_SETUP' }
                    : {})
            }
        });

        return {
            deduplicated: false,
            ignored: false,
            organizationId: targetOrg.id,
            orgSlug: targetOrg.slug,
            transition,
            billing
        };
    });

    if (outcome.deduplicated || outcome.ignored) {
        return {
            processed: true,
            deduplicated: Boolean(outcome.deduplicated),
            ignored: Boolean(outcome.ignored),
            organizationId: outcome.organizationId
        };
    }

    if (outcome.userPlan) {
        const { matched, userId, action } = outcome.userPlan;
        if (matched) {
            await auditAccountAction(userId, `USER_PLAN_${action}`, { eventId: resolvedEventId, eventType: resolvedType });
        } else if (action === 'GRANT') {
            // Paid but no account carries the checkout email. No customer details are sent to
            // ops, only the event id; they match it in the Dodo dashboard and use
            // PATCH /admin/users/plan to activate the right account.
            await notifyPlatformOps({
                eventType: 'USER_PLAN_UNMATCHED_PAYMENT',
                summary: 'Team payment received but no account matches the checkout email. Activate it manually.',
                fields: { eventId: resolvedEventId, eventType: resolvedType },
                fetchImpl
            });
        }
        return {
            processed: true,
            deduplicated: false,
            ignored: false,
            organizationId: null,
            userPlanMatched: matched,
            planTier: 'TEAM'
        };
    }

    await auditOrgAction(null, outcome.organizationId, outcome.transition.auditAction, {
        eventId: resolvedEventId,
        eventType: resolvedType,
        planTier: outcome.billing.planTier,
        status: outcome.billing.status,
        seatLimit: outcome.billing.seatLimit
    });

    await notifyPlatformOps({
        eventType: outcome.transition.auditAction,
        summary:
            outcome.transition.eventCategory === 'PAYMENT_FAILED'
                ? `Payment failed / PAST_DUE for ${outcome.orgSlug}`
                : outcome.transition.eventCategory === 'CANCELED'
                    ? `Subscription canceled for ${outcome.orgSlug}`
                    : `Billing ${outcome.billing.status} for ${outcome.orgSlug} (${outcome.billing.planTier}, ${outcome.billing.seatLimit} seats)`,
        fields: {
            orgSlug: outcome.orgSlug,
            planTier: outcome.billing.planTier,
            billingStatus: outcome.billing.status,
            seatLimit: outcome.billing.seatLimit,
            onboardingStatus: outcome.billing.onboardingStatus
        },
        fetchImpl
    });

    return {
        processed: true,
        deduplicated: false,
        ignored: false,
        organizationId: outcome.organizationId,
        billingStatus: outcome.billing.status,
        planTier: outcome.billing.planTier
    };
}
