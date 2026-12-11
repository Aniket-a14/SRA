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
    resolveIndividualPlanFromPayload
} from './userPlanBilling.js';
import {
    applyOrgPlanEvent,
    applyOrgRefundOrDisputeEvent,
    isOrgProductPayload,
    orgRefundOrDisputeOpsSummary,
    orgUnmatchedActivationSummary,
    resolveTargetOrganization
} from './orgPlanBilling.js';
import { ORG_INCLUDED_PEOPLE } from '../../config/orgPlan.js';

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
    } else if (!isIndividualTeamPayload(data, env)) {
        const subId = String(data.subscription_id || data.subscriptionId || '').trim() || null;
        const hasCheckoutToken = Boolean(metadata?.checkoutToken || metadata?.checkout_token);
        // payment.succeeded is verified for a purchase (token) and for a tracked subscription, so a
        // late payment event cannot turn a cancelled organization plan back on.
        const shouldReadOrgSub = Boolean(
            subId && (
                ['subscription.active', 'subscription.renewed', 'subscription.plan_changed', 'payment.succeeded'].includes(normalizedType)
            )
        );
        if (shouldReadOrgSub) {
            const linkedOrg = typeof db.organizationBilling?.findUnique === 'function'
                ? await db.organizationBilling.findUnique({
                    where: { dodoSubscriptionId: subId },
                    select: { id: true }
                })
                : null;
            const newOrgCandidate = isOrgProductPayload(data, env) && hasCheckoutToken;
            if (linkedOrg || newOrgCandidate) {
                const subscription = await getDodoSubscription(subId, { env, fetchImpl });
                verifiedSubscription = subscription;
                verifiedSubscriptionStatus = String(subscription?.status || '').trim().toLowerCase() || null;
            }
        }
    }

    let outcome;
    try {
        outcome = await runWebhookTransaction();
    } catch (error) {
        // Two deliveries of one event can both pass the read below before either writes. The loser
        // fails on the event's unique id and rolls back whole; its work is already done by the winner.
        if (error?.code === 'P2002' && typeof db.billingWebhookEvent?.findUnique === 'function') {
            const already = await db.billingWebhookEvent.findUnique({
                where: { externalEventId: resolvedEventId },
                select: { id: true, organizationId: true }
            });
            if (already) {
                return { processed: true, deduplicated: true, ignored: false, organizationId: already.organizationId };
            }
        }
        throw error;
    }

    async function runWebhookTransaction() {
        return db.$transaction(async (tx) => {
        const existingEvent = await tx.billingWebhookEvent.findUnique({
            where: { externalEventId: resolvedEventId },
            select: { id: true, organizationId: true }
        });
        if (existingEvent) {
            return { deduplicated: true, organizationId: existingEvent.organizationId };
        }

        if (isRefundOrDispute) {
            const refundOrDispute = await applyUserRefundOrDisputeEvent(tx, {
                eventType: resolvedType,
                data,
                subscriptionId,
                subscription: verifiedSubscription,
                now,
                env
            });
            const orgRefundOrDispute = refundOrDispute?.matched
                ? null
                : await applyOrgRefundOrDisputeEvent(tx, {
                    eventType: resolvedType,
                    data,
                    subscriptionId,
                    subscription: verifiedSubscription,
                    now,
                    env
                });
            await tx.billingWebhookEvent.create({
                data: {
                    provider: 'DODO',
                    externalEventId: resolvedEventId,
                    eventType: resolvedType,
                    organizationId: orgRefundOrDispute?.matched ? orgRefundOrDispute.organizationId : null
                }
            });
            return {
                deduplicated: false,
                ignored: false,
                organizationId: orgRefundOrDispute?.matched ? orgRefundOrDispute.organizationId : null,
                ...(refundOrDispute?.matched || !orgRefundOrDispute?.matched ? { refundOrDispute } : {}),
                ...(orgRefundOrDispute?.matched ? { orgRefundOrDispute } : {})
            };
        }

        const resolvedTarget = await resolveTargetOrganization(tx, {
            metadata,
            data,
            authoritative: verifiedSubscription,
            eventType: resolvedType,
            verifiedSubscriptionStatus,
            now,
            env
        });
        const targetOrg = resolvedTarget?.organization || null;
        await tx.billingWebhookEvent.create({
            data: {
                provider: 'DODO',
                externalEventId: resolvedEventId,
                eventType: resolvedType,
                organizationId: targetOrg?.id || null
            }
        });

        if (resolvedTarget?.unmatchedActivation) {
            return { deduplicated: false, ignored: true, organizationId: null, orgSlug: null, unmatchedOrgActivation: resolvedTarget.unmatchedActivation };
        }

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
            return {
                deduplicated: false,
                ignored: true,
                organizationId: null,
                orgSlug: null
            };
        }

        const orgOutcome = await applyOrgPlanEvent(tx, {
            targetOrg,
            activationSource: resolvedTarget.activationSource,
            eventType: resolvedType,
            data,
            verifiedSubscription,
            verifiedSubscriptionStatus,
            now,
            env
        });
        if (!orgOutcome) {
            return {
                deduplicated: false,
                ignored: true,
                organizationId: targetOrg.id,
                orgSlug: targetOrg.slug
            };
        }

        return {
            deduplicated: false,
            ignored: Boolean(orgOutcome.ignored),
            organizationId: orgOutcome.organizationId,
            orgSlug: orgOutcome.orgSlug,
            orgOutcome
        };
    });
    }

    if (outcome.unmatchedOrgActivation) {
        const unmatched = outcome.unmatchedOrgActivation;
        logger.warn({ msg: 'paid organization subscription not activated', reason: unmatched.reason, eventType: resolvedType });
        await notifyPlatformOps({
            eventType: 'ORG_PLAN_ACTIVATION_UNMATCHED',
            summary: orgUnmatchedActivationSummary(unmatched),
            fields: {
                eventId: resolvedEventId,
                eventType: resolvedType,
                reason: unmatched.reason,
                ...(unmatched.subscriptionId ? { subscriptionId: unmatched.subscriptionId } : {}),
                ...(unmatched.organizationId ? { organizationId: unmatched.organizationId } : {})
            },
            fetchImpl
        });
    }

    if (outcome.deduplicated || outcome.ignored) {
        return {
            processed: true,
            deduplicated: Boolean(outcome.deduplicated),
            ignored: Boolean(outcome.ignored),
            organizationId: outcome.organizationId
        };
    }

    if (outcome.orgRefundOrDispute) {
        const rd = outcome.orgRefundOrDispute;
        const baseFields = {
            eventId: resolvedEventId,
            eventType: resolvedType,
            orgSlug: rd.orgSlug,
            ...(paymentId ? { paymentId } : {}),
            ...(subscriptionId ? { subscriptionId } : {}),
            ...(data.refund_id ? { refundId: String(data.refund_id) } : {}),
            ...(data.dispute_id ? { disputeId: String(data.dispute_id) } : {})
        };
        await auditOrgAction(
            null,
            rd.organizationId,
            `ORG_PLAN_${rd.action}${rd.ignored ? '_IGNORED' : ''}`,
            baseFields
        );
        if (rd.notifyOps) {
            const periodNote = subscriptionReadFailed
                ? ' Dodo could not be read for this subscription, so a renewal not yet seen here may still restore access until the subscription is cancelled.'
                : '';
            await notifyPlatformOps({
                eventType: `ORG_PLAN_${rd.action}`,
                summary: orgRefundOrDisputeOpsSummary(rd.opsKind, resolvedType, subscriptionId, rd.orgSlug) + periodNote,
                fields: { ...baseFields, organizationId: rd.organizationId },
                fetchImpl
            });
        }
        return {
            processed: true,
            deduplicated: false,
            ignored: false,
            organizationId: rd.organizationId,
            billingStatus: rd.status,
            planTier: rd.planTier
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

    const orgRes = outcome.orgOutcome;
    const auditAction = orgRes.unchanged
        ? `${orgRes.transition.auditAction}_IGNORED`
        : orgRes.transition.auditAction;
    await auditOrgAction(null, orgRes.organizationId, auditAction, {
        eventId: resolvedEventId,
        eventType: resolvedType,
        planTier: orgRes.billing?.planTier || 'ORGANIZATION',
        status: orgRes.billing?.status || orgRes.transition.status,
        seatLimit: orgRes.billing?.seatLimit ?? ORG_INCLUDED_PEOPLE,
        ...(orgRes.billing?.dedicatedServerRegion ? { dedicatedServerRegion: orgRes.billing.dedicatedServerRegion } : {})
    });

    if (orgRes.replacedSubscriptionId) {
        await notifyPlatformOps({
            eventType: 'ORG_PLAN_REPLACED_SUBSCRIPTION',
            summary: `Organization ${orgRes.orgSlug} was activated by a new subscription while an earlier one (${orgRes.replacedSubscriptionId}) was still on file. Check that earlier subscription in Dodo and cancel it if it is still live, so it does not keep renewing.`,
            fields: {
                eventId: resolvedEventId,
                eventType: resolvedType,
                orgSlug: orgRes.orgSlug,
                replacedSubscriptionId: orgRes.replacedSubscriptionId,
                ...(subscriptionId ? { subscriptionId } : {})
            },
            fetchImpl
        });
    }
    if (orgRes.addonsUnreadable) {
        await notifyPlatformOps({
            eventType: 'ORG_PLAN_ADDONS_UNREADABLE',
            summary: `Organization ${orgRes.orgSlug} was activated but Dodo's subscription did not list its add-ons, so seats (${orgRes.billing?.seatLimit}) and server were kept as they were. Check what was bought in Dodo and set them by hand.`,
            fields: { eventId: resolvedEventId, eventType: resolvedType, orgSlug: orgRes.orgSlug, ...(subscriptionId ? { subscriptionId } : {}) },
            fetchImpl
        });
    }

    if (orgRes.inactiveSubscription) {
        await notifyPlatformOps({
            eventType: 'ORG_PLAN_GRANT_SKIPPED',
            summary: `An Organization activation for ${orgRes.orgSlug} was skipped because Dodo reports the subscription as "${orgRes.subscriptionStatus || 'unknown'}".`,
            fields: {
                eventId: resolvedEventId,
                eventType: resolvedType,
                orgSlug: orgRes.orgSlug,
                ...(orgRes.subscriptionId ? { subscriptionId: orgRes.subscriptionId } : {})
            },
            fetchImpl
        });
    } else if (orgRes.duplicateSubscription) {
        await notifyPlatformOps({
            eventType: 'ORG_PLAN_DUPLICATE_SUBSCRIPTION',
            summary: `Organization ${orgRes.orgSlug} paid for a second subscription while the tracked one is still active. Cancel and refund the duplicate in Dodo.`,
            fields: {
                eventId: resolvedEventId,
                eventType: resolvedType,
                orgSlug: orgRes.orgSlug,
                trackedSubscriptionId: orgRes.trackedSubscriptionId,
                duplicateSubscriptionId: orgRes.subscriptionId
            },
            fetchImpl
        });
    } else if (orgRes.revokedSubscriptionActive) {
        await notifyPlatformOps({
            eventType: 'ORG_PLAN_REVOKED_SUBSCRIPTION_ACTIVE',
            summary: `An Organization subscription for ${orgRes.orgSlug} whose access was ended by a refund or dispute is still active in Dodo (${resolvedType}). Access was not restored. Cancel the subscription in Dodo.`,
            fields: {
                eventId: resolvedEventId,
                eventType: resolvedType,
                orgSlug: orgRes.orgSlug,
                ...(orgRes.subscriptionId ? { subscriptionId: orgRes.subscriptionId } : {})
            },
            fetchImpl
        });
    } else if (orgRes.opsGrantConflict && orgRes.notifyOpsGrant) {
        await notifyPlatformOps({
            eventType: 'ORG_PLAN_OPS_GRANT_SUBSCRIPTION',
            summary: `Organization ${orgRes.orgSlug} has manual ops-managed billing and received a Dodo subscription (${resolvedType}). Billing was left unchanged; reconcile in Dodo.`,
            fields: {
                eventId: resolvedEventId,
                eventType: resolvedType,
                orgSlug: orgRes.orgSlug,
                ...(orgRes.subscriptionId ? { subscriptionId: orgRes.subscriptionId } : {})
            },
            fetchImpl
        });
    } else if (!orgRes.unchanged) {
        await notifyPlatformOps({
            eventType: orgRes.transition.auditAction,
            summary:
                orgRes.transition.eventCategory === 'PAYMENT_FAILED'
                    ? `Payment failed / PAST_DUE for ${orgRes.orgSlug}`
                    : orgRes.transition.eventCategory === 'CANCELED'
                        ? `Subscription canceled for ${orgRes.orgSlug}`
                        : `Billing ${orgRes.billing.status} for ${orgRes.orgSlug} (${orgRes.billing.planTier}, ${orgRes.billing.seatLimit} seats${orgRes.billing.dedicatedServerRegion ? `, dedicated server ${orgRes.billing.dedicatedServerRegion}` : ''})`,
            fields: {
                orgSlug: orgRes.orgSlug,
                planTier: orgRes.billing.planTier,
                billingStatus: orgRes.billing.status,
                seatLimit: orgRes.billing.seatLimit,
                onboardingStatus: orgRes.billing.onboardingStatus,
                ...(orgRes.billing.dedicatedServerRegion ? { serverRegion: orgRes.billing.dedicatedServerRegion } : {})
            },
            fetchImpl
        });

        if (orgRes.serverProvisioningNotice?.action === 'PROVISION') {
            await notifyPlatformOps({
                eventType: 'ORG_DEDICATED_SERVER_PROVISIONING_REQUIRED',
                summary: `Provision dedicated embedding server in ${orgRes.serverProvisioningNotice.region} for ${orgRes.orgSlug} (48h SLA).${orgRes.serverProvisioningNotice.setupBilledSeparately ? ' The server was added after purchase: bill the $149 setup separately.' : ''}`,
                fields: {
                    orgSlug: orgRes.orgSlug,
                    organizationId: orgRes.organizationId,
                    region: orgRes.serverProvisioningNotice.region,
                    ...(orgRes.serverProvisioningNotice.setupBilledSeparately ? { setupBilledSeparately: true } : {}),
                    ...(orgRes.serverProvisioningNotice.previousRegion ? { previousRegion: orgRes.serverProvisioningNotice.previousRegion } : {}),
                    seatLimit: orgRes.billing.seatLimit,
                    ...(orgRes.billing.estimatedReadyAt ? { estimatedReadyAt: new Date(orgRes.billing.estimatedReadyAt).toISOString() } : {})
                },
                fetchImpl
            });
        } else if (orgRes.serverProvisioningNotice?.action === 'REMOVED') {
            await notifyPlatformOps({
                eventType: 'ORG_DEDICATED_SERVER_REMOVED',
                summary: `Dedicated embedding server (${orgRes.serverProvisioningNotice.previousRegion}) removed from plan for ${orgRes.orgSlug}.`,
                fields: {
                    orgSlug: orgRes.orgSlug,
                    organizationId: orgRes.organizationId,
                    previousRegion: orgRes.serverProvisioningNotice.previousRegion
                },
                fetchImpl
            });
        }
    }

    return {
        processed: true,
        deduplicated: false,
        ignored: false,
        organizationId: orgRes.organizationId,
        billingStatus: orgRes.billing?.status || orgRes.transition.status,
        planTier: orgRes.billing?.planTier || 'ORGANIZATION'
    };
}
