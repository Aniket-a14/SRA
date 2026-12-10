import crypto from 'node:crypto';
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { auditOrgAction, auditAccountAction } from '../../middleware/auditLogger.js';
import { notifyPlatformOps } from '../superAdmin/opsNotifier.js';
import { getDodoPayment, getDodoSubscription } from './dodoApi.js';
import {
    applyUserPlanEvent,
    applyUserRefundOrDisputeEvent,
    isIndividualTeamPayload,
    isRefundOrDisputeEvent,
    payloadProductIds,
    resolveIndividualPlanFromPayload
} from './userPlanBilling.js';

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
 * with timing-safe comparisons. This is the only scheme Dodo signs with; a bare body HMAC is not
 * accepted, because it carries no timestamp and so could be replayed.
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
        // Each entry is "<version>,<signature>"; Dodo signs with v1 only.
        return candidates.some((part) => {
            const [version, sigValue] = part.split(',', 2);
            return version === 'v1' && safeEqualText(sigValue, expectedB64);
        });
    }

    return false;
}

function configuredIds(...values) {
    return values.flatMap((v) => String(v || '').split(',')).map((id) => id.trim()).filter(Boolean);
}

/**
 * Products that may activate an organization. Organizations are billed by hand (ops use
 * PATCH /admin/orgs/:orgId/billing), so this is empty unless an organization product is created
 * in Dodo and listed in DODO_PRODUCT_ORG_IDS (comma separated) or DODO_PRODUCT_ENTERPRISE_ID.
 */
function orgProductIds() {
    return configuredIds(process.env.DODO_PRODUCT_ORG_IDS, process.env.DODO_PRODUCT_ENTERPRISE_ID);
}

/**
 * The tier comes from the product only: a static payment link lets the payer set metadata.
 * Null when the payload names no product (a subscription payment), so the stored tier stays.
 */
function resolvePlanTierFromPayload(data = {}) {
    const named = payloadProductIds(data);
    if (named.length === 0) return null;
    const enterprise = configuredIds(process.env.DODO_PRODUCT_ENTERPRISE_ID);
    return named.some((id) => enterprise.includes(id)) ? 'ENTERPRISE' : 'ORGANIZATION';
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

async function resolveTargetOrganization(tx, { metadata = {}, data = {}, eventType = '', env = process.env }) {
    // A Team product is a personal plan. It never activates an organization, whatever the
    // metadata says: a static Dodo payment link lets the payer add metadata_organizationId.
    if (isIndividualTeamPayload(data, env)) return null;

    // A subscription already linked to an organization: this is how its payments, which name no
    // product, find the org. The link counts only when it was made for an organization product;
    // older code could link a Team subscription to an organization, and those links are ignored.
    const allowed = orgProductIds();
    const subId = data.subscription_id || data.subscriptionId || null;
    if (subId) {
        const billing = await tx.organizationBilling.findUnique({
            where: { dodoSubscriptionId: String(subId) },
            select: { dodoProductId: true, organization: { select: { id: true, slug: true } } }
        });
        if (billing?.organization && allowed.includes(String(billing.dodoProductId || ''))) return billing.organization;
    }

    // Anything else must name an organization product. A subscription payment names no product
    // at all (Dodo leaves product_cart empty), so it can never reach an organization by metadata.
    if (!payloadProductIds(data).some((id) => allowed.includes(id))) return null;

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

    // An organization product with no organization named: fall back to the buyer's own
    // organization by email, unless the payload is for a person (it carries a user id, or its
    // subscription already belongs to a user) or is a subscription payment, which its
    // subscription events place instead.
    const customerEmail = data.customer?.email || metadata.email || null;
    const subscriptionPayment = Boolean(subId) && String(eventType || '').trim().toLowerCase().startsWith('payment.');
    const forUser = subscriptionPayment
        || Boolean(metadata.userId || metadata.user_id)
        || Boolean(subId && await tx.user.findUnique({ where: { planSubscriptionId: String(subId) }, select: { id: true } }));
    if (customerEmail && !forUser) {
        const org = await tx.organization.findFirst({
            where: { owner: { email: String(customerEmail).trim().toLowerCase() } },
            orderBy: { createdAt: 'desc' },
            select: { id: true, slug: true }
        });
        if (org) return org;
    }

    return null;
}

function formatPlanLabel(plan) {
    if (plan === 'PRO') return 'Pro';
    if (plan === 'TEAM') return 'Team';
    return 'Pro/Team';
}

function refundOrDisputeOpsSummary(opsKind, resolvedType, subscriptionId, planTier) {
    const label = formatPlanLabel(planTier);
    if (opsKind === 'FULL_REFUND') {
        return `Full refund for ${label} user; cancel subscription ${subscriptionId} in Dodo.`;
    }
    if (opsKind === 'PARTIAL_REFUND') {
        return `Partial refund for ${label} user; ${label} access kept.`;
    }
    if (opsKind === 'REFUND_FAILED') {
        return `Refund failed for ${label} user; ${label} access kept.`;
    }
    if (opsKind === 'DISPUTE_OPENED') {
        return `Dispute update (${resolvedType}) for ${label} user; ${label} access revoked.`;
    }
    if (opsKind === 'DISPUTE_UNRECOGNIZED_PRODUCT') {
        return `Dispute resolved (${resolvedType}) for subscription ${subscriptionId}, but its product is not a configured Pro or Team plan; account was not restored.`;
    }
    return `Dispute closed (${resolvedType}) for ${label} user; ${label} access stays revoked.`;
}

/**
 * Idempotently processes a verified Dodo Payments webhook payload, updating OrganizationBilling
 * or individual Team plans and dispatching zero-PII operator notifications.
 */
export async function processDodoWebhookEvent({
    eventId,
    eventType,
    payload = {},
    db = prisma,
    fetchImpl = fetch,
    env = process.env,
    now = new Date()
} = {}) {
    const resolvedEventId = String(eventId || payload?.event_id || payload?.id || '').trim();
    const resolvedType = String(eventType || payload?.type || payload?.event_type || 'unknown').trim();
    const normalizedType = resolvedType.toLowerCase();
    const data = payload?.data || payload || {};
    const metadata = data?.metadata || payload?.metadata || {};

    if (!resolvedEventId) {
        const err = new Error('Webhook event ID is required');
        err.statusCode = 400;
        throw err;
    }

    // Read external Dodo state outside the DB transaction so any fetch failure throws before
    // recording the webhook event, returning non-2xx so Dodo retries.
    let paymentId = null;
    let subscriptionId = null;
    let verifiedSubscription = null;
    let subscriptionReadFailed = false;
    let verifiedSubscriptionStatus;

    const isRefundOrDispute = isRefundOrDisputeEvent(normalizedType);
    if (isRefundOrDispute) {
        paymentId = String(data.payment_id || data.paymentId || '').trim() || null;
        if (paymentId) {
            const payment = await getDodoPayment(paymentId, { env, fetchImpl });
            subscriptionId = String(payment?.subscription_id || payment?.subscriptionId || '').trim() || null;
        }
        if (subscriptionId && (normalizedType === 'dispute.won' || normalizedType === 'dispute.cancelled')) {
            // Restoring access needs Dodo's word that the subscription is live: fail and retry.
            verifiedSubscription = await getDodoSubscription(subscriptionId, { env, fetchImpl });
        } else if (subscriptionId) {
            // Ending access must not wait on this read. It only adds Dodo's period end to the
            // revoked mark (a renewal whose webhook is late); without it the stored end is used.
            try {
                verifiedSubscription = await getDodoSubscription(subscriptionId, { env, fetchImpl });
            } catch (error) {
                subscriptionReadFailed = true;
                logger.warn({ msg: 'dodo subscription read failed during refund or dispute', eventType: normalizedType, error: error?.message });
            }
        }
    } else if (
        ['subscription.active', 'subscription.renewed', 'subscription.plan_changed'].includes(normalizedType)
        && isIndividualTeamPayload(data, env)
    ) {
        const subId = String(data.subscription_id || data.subscriptionId || '').trim() || null;
        if (subId) {
            const subscription = await getDodoSubscription(subId, { env, fetchImpl });
            verifiedSubscription = subscription;
            verifiedSubscriptionStatus = String(subscription?.status || '').trim().toLowerCase() || null;
        } else {
            verifiedSubscriptionStatus = null;
        }
    }

    const outcome = await db.$transaction(async (tx) => {
        const existingEvent = await tx.billingWebhookEvent.findUnique({
            where: { externalEventId: resolvedEventId },
            select: { id: true, organizationId: true }
        });
        if (existingEvent) {
            return { deduplicated: true, organizationId: existingEvent.organizationId };
        }

        if (isRefundOrDispute) {
            await tx.billingWebhookEvent.create({
                data: {
                    provider: 'DODO',
                    externalEventId: resolvedEventId,
                    eventType: resolvedType,
                    organizationId: null
                }
            });
            const refundOrDispute = await applyUserRefundOrDisputeEvent(tx, {
                eventType: resolvedType,
                data,
                subscriptionId,
                subscription: verifiedSubscription,
                now,
                env
            });
            return { deduplicated: false, ignored: false, organizationId: null, refundOrDispute };
        }

        const targetOrg = await resolveTargetOrganization(tx, { metadata, data, eventType: resolvedType, env });
        await tx.billingWebhookEvent.create({
            data: {
                provider: 'DODO',
                externalEventId: resolvedEventId,
                eventType: resolvedType,
                organizationId: targetOrg?.id || null
            }
        });

        // A Pro or Team purchase that is not tied to an organization belongs to the buyer's own account.
        if (!targetOrg) {
            const userPlan = await applyUserPlanEvent(tx, {
                eventType: resolvedType,
                data,
                metadata,
                now,
                verifiedSubscriptionStatus,
                verifiedSubscription,
                env
            });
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
            select: { id: true, seatLimit: true, onboardingStatus: true, planTier: true }
        });

        // Seats are what was paid for (quantity on a per-seat product), never payer metadata.
        // A quantity of 1 (a flat price) keeps the seats ops set.
        const paidSeats = Number(data.quantity);
        const parsedSeats = Number.isFinite(paidSeats) && paidSeats > 1 ? paidSeats : Number(existingBilling?.seatLimit || 10);
        const seatLimit = Number.isFinite(parsedSeats) && parsedSeats > 0 ? Math.min(Math.round(parsedSeats), 10000) : 10;
        const namedTier = resolvePlanTierFromPayload(data);
        // Stored so later payments on this subscription, which name no product, can be checked.
        const orgProductId = payloadProductIds(data).find((id) => orgProductIds().includes(id)) || null;
        const planTier = namedTier || existingBilling?.planTier || 'ORGANIZATION';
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
                dodoProductId: orgProductId,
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
                ...(orgProductId ? { dodoProductId: orgProductId } : {}),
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

    if (outcome.refundOrDispute) {
        const rd = outcome.refundOrDispute;
        const baseFields = {
            eventId: resolvedEventId,
            eventType: resolvedType,
            ...(paymentId ? { paymentId } : {}),
            ...(subscriptionId ? { subscriptionId } : {}),
            ...(data.refund_id ? { refundId: String(data.refund_id) } : {}),
            ...(data.dispute_id ? { disputeId: String(data.dispute_id) } : {})
        };
        if (rd.matched) {
            await auditAccountAction(
                rd.userId,
                `USER_PLAN_${rd.action}${rd.ignored ? '_IGNORED' : ''}`,
                baseFields
            );
            if (rd.notifyOps) {
                // Without Dodo's period end, a renewal webhook that is late could still restore the
                // refunded period; cancelling the subscription in Dodo is what closes that.
                const periodNote = subscriptionReadFailed
                    ? ' Dodo could not be read for this subscription, so a renewal not yet seen here may still restore access until the subscription is cancelled.'
                    : '';
                await notifyPlatformOps({
                    eventType: `USER_PLAN_${rd.action}`,
                    summary: refundOrDisputeOpsSummary(rd.opsKind, resolvedType, subscriptionId, rd.affectedPlan) + periodNote,
                    fields: { ...baseFields, userId: rd.userId },
                    fetchImpl
                });
            }
        } else {
            await notifyPlatformOps({
                eventType: 'USER_PLAN_UNTRACKED_BILLING_EVENT',
                summary: `Received ${resolvedType} for payment ${paymentId || 'unknown'} (subscription ${subscriptionId || 'none'}), not tracked by any user account.`,
                fields: baseFields,
                fetchImpl
            });
        }
        return {
            processed: true,
            deduplicated: false,
            ignored: false,
            organizationId: null,
            userPlanMatched: rd.matched,
            ...(rd.matched && rd.plan ? { planTier: rd.plan } : {})
        };
    }

    if (outcome.userPlan) {
        const { matched, userId, action } = outcome.userPlan;
        const eventPlan = resolveIndividualPlanFromPayload(verifiedSubscription || data, env)
            || resolveIndividualPlanFromPayload(data, env);
        const planLabel = formatPlanLabel(eventPlan || outcome.userPlan.plan);
        if (outcome.userPlan.inactiveSubscription) {
            // A Pro or Team activation Dodo itself no longer reports as active: either a retry after
            // a cancel (harmless) or a payment Dodo had not finished settling. The event is recorded,
            // so Dodo will not retry it; without this notice a paying customer would get no plan
            // and nobody would know.
            await notifyPlatformOps({
                eventType: 'USER_PLAN_GRANT_SKIPPED',
                summary: `A ${planLabel} activation was skipped because Dodo reports the subscription as "${outcome.userPlan.subscriptionStatus || 'unknown'}". If the customer paid, check the subscription in Dodo and activate the account manually.`,
                fields: {
                    eventId: resolvedEventId,
                    eventType: resolvedType,
                    ...(outcome.userPlan.subscriptionId ? { subscriptionId: outcome.userPlan.subscriptionId } : {}),
                    ...(matched ? { userId } : {})
                },
                fetchImpl
            });
        }
        if (matched) {
            const changedNothing = outcome.userPlan.stale
                || outcome.userPlan.missingPeriod
                || outcome.userPlan.duplicateSubscription
                || outcome.userPlan.opsGrantConflict;
            await auditAccountAction(userId, `USER_PLAN_${action}${changedNothing ? '_IGNORED' : ''}`, { eventId: resolvedEventId, eventType: resolvedType });
            if (outcome.userPlan.duplicateSubscription) {
                // Two paid subscriptions on one account: one is likely a mistake to refund.
                // The second one's period was not added to the account.
                await notifyPlatformOps({
                    eventType: 'USER_PLAN_DUPLICATE_SUBSCRIPTION',
                    summary: `An account paid for a second ${planLabel} subscription while the tracked one is still active. Cancel and refund the duplicate (duplicateSubscriptionId) in Dodo; access follows only the tracked subscription.`,
                    fields: {
                        eventId: resolvedEventId,
                        eventType: resolvedType,
                        userId,
                        trackedSubscriptionId: outcome.userPlan.trackedSubscriptionId,
                        duplicateSubscriptionId: outcome.userPlan.subscriptionId
                    },
                    fetchImpl
                });
            }
            if (outcome.userPlan.revokedSubscriptionActive) {
                // Access was ended by a refund or dispute but the subscription is still live in
                // Dodo and keeps sending events. Access stays off; ops cancel it in Dodo.
                await notifyPlatformOps({
                    eventType: 'USER_PLAN_REVOKED_SUBSCRIPTION_ACTIVE',
                    summary: `A ${planLabel} subscription whose access was ended by a refund or dispute is still active in Dodo (${resolvedType}). Access was not restored. Cancel the subscription in Dodo.`,
                    fields: {
                        eventId: resolvedEventId,
                        eventType: resolvedType,
                        userId,
                        ...(outcome.userPlan.subscriptionId ? { subscriptionId: outcome.userPlan.subscriptionId } : {})
                    },
                    fetchImpl
                });
            }
            // Once per subscription (decided in the transaction from an audit row), whichever
            // event arrives first: an activation, or a renewal of a subscription that was already
            // on the account when ops granted the plan.
            if (outcome.userPlan.opsGrantConflict && outcome.userPlan.notifyOpsGrant) {
                // Ops grant (no end date) is never changed by a webhook; notify ops to settle by hand.
                const grantedLabel = formatPlanLabel(outcome.userPlan.plan);
                await notifyPlatformOps({
                    eventType: 'USER_PLAN_OPS_GRANT_SUBSCRIPTION',
                    summary: `An account with an ops-granted ${grantedLabel} plan received a ${planLabel} subscription (${resolvedType}). The account was left unchanged; check the subscription in Dodo and sort it out by hand.`,
                    fields: {
                        eventId: resolvedEventId,
                        eventType: resolvedType,
                        userId,
                        ...(outcome.userPlan.subscriptionId ? { subscriptionId: outcome.userPlan.subscriptionId } : {})
                    },
                    fetchImpl
                });
            }
            if (outcome.userPlan.missingPeriod) {
                // Dodo always sends next_billing_date; without it no plan length can be trusted.
                await notifyPlatformOps({
                    eventType: 'USER_PLAN_MISSING_PERIOD',
                    summary: `A ${planLabel} subscription event had no readable billing period, so ${planLabel} was not turned on. Check it in Dodo and activate the account manually.`,
                    fields: { eventId: resolvedEventId, eventType: resolvedType, userId },
                    fetchImpl
                });
            }
        } else if (action === 'GRANT' && !outcome.userPlan.stale) {
            // Paid but no account carries the checkout email. No customer details are sent to
            // ops, only the event id; they match it in the Dodo dashboard and use
            // PATCH /admin/users/plan to activate the right account.
            await notifyPlatformOps({
                eventType: 'USER_PLAN_UNMATCHED_PAYMENT',
                summary: `${planLabel} payment received but no account matches the checkout email. Activate it manually.`,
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
            planTier: outcome.userPlan.plan || eventPlan || 'PERSONAL'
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
