/**
 * Organization subscription state, refunds, and disputes driven by verified Dodo Payments webhooks.
 *
 * Security & correctness invariants:
 * - Organization activation requires a server-issued, single-use, unexpired token stored hashed in
 *   `OrganizationCheckoutToken` and matching `metadata.organizationId` + `metadata.checkoutToken`.
 *   Forged metadata on static links or email fallbacks never activate an organization.
 * - Seat limits, server region, and billing cycle are read solely from Dodo's authoritative
 *   subscription object (product and add-on quantities), never from metadata or request bodies.
 * - Per-subscription events are serialized with a PostgreSQL transaction-scoped advisory lock
 *   (`org-plan-sub:<subscriptionId>`) acquired before reading `OrganizationBilling`.
 * - Full refunds and opened/lost disputes revoke access immediately and record `planRevokedThrough`
 *   so late or retried events for the taken-back period never restore access.
 */
import logger from '../../config/logger.js';
import { hashCheckoutToken, orgSelfServeProductIds, resolveOrgSeatsFromAddons, resolveOrgServerRegionFromAddons } from './orgCheckoutService.js';
import { isIndividualTeamPayload, isRefundOrDisputeEvent, payloadProductIds } from './userPlanBilling.js';
import { ORG_INCLUDED_PEOPLE } from '../../config/orgPlan.js';

const SLA_HOURS = 48;
export const ORG_OPS_GRANT_NOTICE_ACTION = 'ORG_PLAN_OPS_GRANT_SUBSCRIPTION';

function configuredIds(...values) {
    return values.flatMap((v) => String(v || '').split(',')).map((id) => id.trim()).filter(Boolean);
}

/**
 * All product IDs allowed to drive organization billing.
 * Derived from the self-serve Organization base products (`DODO_PRODUCT_ORG_BASE_ID`,
 * `DODO_PRODUCT_ORG_BASE_ANNUAL_ID`), plus optional `DODO_PRODUCT_ENTERPRISE_ID` /
 * legacy `DODO_PRODUCT_ORG_IDS` if configured.
 */
export function orgProductIds(env = process.env) {
    return [
        ...new Set([
            ...orgSelfServeProductIds(env),
            ...configuredIds(env.DODO_PRODUCT_ENTERPRISE_ID, env.DODO_PRODUCT_ORG_IDS)
        ])
    ];
}

export function isOrgProductPayload(data = {}, env = process.env) {
    if (isIndividualTeamPayload(data, env)) return false;
    const allowed = orgProductIds(env);
    if (allowed.length === 0) return false;
    return payloadProductIds(data).some((id) => allowed.includes(id));
}

function resolvePlanTierFromProductIds(namedIds = [], env = process.env) {
    if (!namedIds || namedIds.length === 0) return null;
    const enterprise = configuredIds(env.DODO_PRODUCT_ENTERPRISE_ID);
    return namedIds.some((id) => enterprise.includes(id)) ? 'ENTERPRISE' : 'ORGANIZATION';
}

function parseDate(raw) {
    return raw && !Number.isNaN(Date.parse(raw)) ? new Date(raw) : null;
}

function latest(...dates) {
    return dates.filter(Boolean).reduce((a, b) => (a > b ? a : b), null);
}

function normalizeBillingCycle(productId, intervalRaw, env = process.env) {
    const cleanProduct = String(productId || '').trim();
    const annualId = String(env.DODO_PRODUCT_ORG_BASE_ANNUAL_ID || '').trim();
    const monthlyId = String(env.DODO_PRODUCT_ORG_BASE_ID || '').trim();
    if (cleanProduct && annualId && cleanProduct === annualId) return 'annual';
    if (cleanProduct && monthlyId && cleanProduct === monthlyId) return 'monthly';
    const interval = String(intervalRaw || '').trim().toLowerCase();
    if (interval === 'year' || interval === 'annual') return 'annual';
    if (interval === 'month' || interval === 'monthly') return 'monthly';
    return interval || undefined;
}

/**
 * Serializes webhook work for one organization subscription until the transaction ends.
 * Acquired before reading `OrganizationBilling` so concurrent deliveries (e.g. a full refund
 * racing a retried renewal) read the committed state in strict order.
 */
export async function lockOrgSubscription(tx, subscriptionId) {
    if (!subscriptionId || typeof tx?.$queryRaw !== 'function') return;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`org-plan-sub:${subscriptionId}`}, 0))::text AS locked`;
}

/**
 * Serializes activations and plan changes for one organization across different subscriptions.
 * The per-subscription lock cannot stop two paid subscriptions for the same organization from
 * reading "nothing tracked yet" together and overwriting each other. Always taken after the
 * subscription lock, never before it, so two events cannot wait on each other.
 */
export async function lockOrgBilling(tx, organizationId) {
    if (!organizationId || typeof tx?.$queryRaw !== 'function') return;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`org-plan-org:${organizationId}`}, 0))::text AS locked`;
}

export function mapOrgEventTransition(eventType) {
    const normalized = String(eventType || '').trim().toLowerCase();
    if (normalized === 'subscription.active' || normalized === 'payment.succeeded') {
        return { status: 'ACTIVE', auditAction: 'ORG_BILLING_ACTIVATED', eventCategory: 'ACTIVATED' };
    }
    if (normalized === 'subscription.renewed') {
        return { status: 'ACTIVE', auditAction: 'ORG_BILLING_RENEWED', eventCategory: 'RENEWED' };
    }
    if (normalized === 'subscription.plan_changed') {
        return { status: 'ACTIVE', auditAction: 'ORG_BILLING_PLAN_CHANGED', eventCategory: 'PLAN_CHANGED' };
    }
    if (normalized === 'subscription.on_hold' || normalized === 'payment.failed') {
        return { status: 'PAST_DUE', auditAction: 'ORG_BILLING_PAYMENT_FAILED', eventCategory: 'PAYMENT_FAILED' };
    }
    if (normalized === 'subscription.cancelled' || normalized === 'subscription.expired') {
        return { status: 'CANCELED', auditAction: 'ORG_BILLING_CANCELED', eventCategory: 'CANCELED' };
    }
    return null;
}

/**
 * Resolves the target organization for a webhook event without trusting static-link metadata.
 * - Existing subscriptions match by `OrganizationBilling.dodoSubscriptionId` (only when `dodoProductId`
 *   is a valid organization product).
 * - New activations require a valid, unused, unexpired `OrganizationCheckoutToken` created by the
 *   server for that exact organization, and atomically mark it used.
 */
export async function resolveTargetOrganization(
    tx,
    { metadata = {}, data = {}, authoritative = null, eventType = '', verifiedSubscriptionStatus, now = new Date(), env = process.env } = {}
) {
    const source = authoritative && typeof authoritative === 'object' ? authoritative : data;
    if (isIndividualTeamPayload(source, env) || isIndividualTeamPayload(data, env)) {
        return null;
    }

    const allowed = orgProductIds(env);
    if (allowed.length === 0) return null;

    const subId = String(data.subscription_id || data.subscriptionId || source.subscription_id || '').trim() || null;
    if (subId) {
        await lockOrgSubscription(tx, subId);
        const billing = await tx.organizationBilling.findUnique({
            where: { dodoSubscriptionId: subId },
            select: { dodoProductId: true, organization: { select: { id: true, slug: true } } }
        });
        if (billing?.organization && allowed.includes(String(billing.dodoProductId || ''))) {
            return { organization: billing.organization, activationSource: 'subscription' };
        }
    }

    // New activations only happen on subscription.active or a subscription-backed payment.succeeded.
    const normalizedType = String(eventType || '').trim().toLowerCase();
    const canActivate = normalizedType === 'subscription.active'
        || (normalizedType === 'payment.succeeded' && Boolean(subId));
    if (!canActivate) return null;

    const namedIds = [...new Set([...payloadProductIds(source), ...payloadProductIds(data)])];
    if (!namedIds.some((id) => allowed.includes(id))) return null;

    // From here the buyer has paid for an organization product. Any refusal is reported to ops
    // on subscription.active (payment.succeeded for the same purchase stays quiet, so one purchase
    // gives one notice): activating by hand or refunding is a person's call, never a silent drop.
    const unmatched = (reason, organizationId = null) => (
        normalizedType === 'subscription.active'
            ? { organization: null, unmatchedActivation: { reason, subscriptionId: subId, organizationId } }
            : null
    );

    // Do not burn the single-use checkout token if Dodo reports the subscription is not active.
    if (verifiedSubscriptionStatus !== undefined && String(verifiedSubscriptionStatus || '').trim().toLowerCase() !== 'active') {
        return unmatched('SUBSCRIPTION_NOT_ACTIVE');
    }

    const orgId = String(metadata.organizationId || metadata.organization_id || '').trim();
    const rawToken = String(metadata.checkoutToken || metadata.checkout_token || '').trim();
    if (!orgId || !rawToken) return unmatched('NO_CHECKOUT_TOKEN');

    const org = await tx.organization.findUnique({
        where: { id: orgId },
        select: { id: true, slug: true }
    });
    if (!org) return unmatched('ORGANIZATION_NOT_FOUND');
    await lockOrgBilling(tx, org.id);

    if (typeof tx.organizationCheckoutToken?.findUnique !== 'function') return null;
    const tokenHash = hashCheckoutToken(rawToken);
    const tokenRow = await tx.organizationCheckoutToken.findUnique({
        where: { tokenHash },
        select: { id: true, organizationId: true, usedAt: true, expiresAt: true }
    });
    if (!tokenRow || tokenRow.organizationId !== org.id) return unmatched('TOKEN_NOT_FOUND', org.id);
    if (tokenRow.usedAt) return unmatched('TOKEN_ALREADY_USED', org.id);
    if (new Date(tokenRow.expiresAt) <= now) return unmatched('TOKEN_EXPIRED', org.id);

    const claimed = await tx.organizationCheckoutToken.updateMany({
        where: {
            id: tokenRow.id,
            organizationId: org.id,
            usedAt: null,
            expiresAt: { gt: now }
        },
        data: {
            usedAt: now,
            ...(subId ? { usedBySubscriptionId: subId } : {})
        }
    });
    if (!claimed || claimed.count === 0) {
        return unmatched('TOKEN_ALREADY_USED', org.id);
    }

    return { organization: org, activationSource: 'token' };
}

/**
 * Applies a verified non-refund/dispute webhook event to `OrganizationBilling`.
 */
export async function applyOrgPlanEvent(
    tx,
    {
        targetOrg,
        activationSource = 'subscription',
        eventType,
        data = {},
        verifiedSubscription = null,
        verifiedSubscriptionStatus,
        now = new Date(),
        env = process.env
    } = {}
) {
    const transition = mapOrgEventTransition(eventType);
    if (!transition || !targetOrg) return null;

    const authoritative = verifiedSubscription && typeof verifiedSubscription === 'object' ? verifiedSubscription : data;
    const subId = String(data.subscription_id || data.subscriptionId || authoritative.subscription_id || '').trim() || null;
    if (subId) await lockOrgSubscription(tx, subId);
    await lockOrgBilling(tx, targetOrg.id);

    const existingBilling = await tx.organizationBilling.findUnique({
        where: { organizationId: targetOrg.id },
        select: {
            id: true,
            status: true,
            seatLimit: true,
            billingCycle: true,
            dedicatedServerRegion: true,
            onboardingStatus: true,
            planTier: true,
            dodoSubscriptionId: true,
            dodoProductId: true,
            currentPeriodEnd: true,
            planRevokedThrough: true,
            activatedAt: true,
            estimatedReadyAt: true
        }
    });

    const normalizedType = String(eventType || '').trim().toLowerCase();
    const isGrantLike = ['ACTIVATED', 'RENEWED', 'PLAN_CHANGED'].includes(transition.eventCategory);

    if (existingBilling?.status === 'MANUAL') {
        let notifyOpsGrant = false;
        if (isGrantLike && subId && typeof tx.auditLog?.findFirst === 'function') {
            const earlier = await tx.auditLog.findFirst({
                where: { organizationId: targetOrg.id, action: ORG_OPS_GRANT_NOTICE_ACTION, resourceId: subId },
                select: { id: true }
            });
            notifyOpsGrant = !earlier;
            if (notifyOpsGrant && typeof tx.auditLog?.create === 'function') {
                await tx.auditLog.create({
                    data: {
                        organizationId: targetOrg.id,
                        action: ORG_OPS_GRANT_NOTICE_ACTION,
                        resource: 'subscription',
                        resourceId: subId,
                        metadata: { eventType: String(eventType || '') }
                    }
                });
            }
        }
        return {
            ignored: false,
            unchanged: true,
            opsGrantConflict: true,
            notifyOpsGrant,
            subscriptionId: subId,
            organizationId: targetOrg.id,
            orgSlug: targetOrg.slug,
            transition,
            billing: existingBilling
        };
    }

    if (isGrantLike) {
        if (verifiedSubscriptionStatus !== undefined && String(verifiedSubscriptionStatus || '').trim().toLowerCase() !== 'active') {
            return {
                ignored: false,
                unchanged: true,
                inactiveSubscription: true,
                subscriptionStatus: verifiedSubscriptionStatus || null,
                subscriptionId: subId,
                organizationId: targetOrg.id,
                orgSlug: targetOrg.slug,
                transition,
                billing: existingBilling
            };
        }

        const periodEnd = parseDate(
            authoritative.next_billing_date
            || authoritative.current_period_end
            || data.next_billing_date
            || data.current_period_end
            || null
        );

        if (normalizedType === 'subscription.plan_changed') {
            const tracksThisSub = Boolean(subId && existingBilling?.dodoSubscriptionId === subId);
            const livePaid = existingBilling?.status === 'ACTIVE' || existingBilling?.status === 'PAST_DUE';
            if (!tracksThisSub || !livePaid) {
                return {
                    ignored: false,
                    unchanged: true,
                    stale: true,
                    ...(tracksThisSub && existingBilling?.planRevokedThrough ? { revokedSubscriptionActive: true, subscriptionId: subId } : {}),
                    organizationId: targetOrg.id,
                    orgSlug: targetOrg.slug,
                    transition,
                    billing: existingBilling
                };
            }
        }

        if (subId && existingBilling?.dodoSubscriptionId === subId && existingBilling?.planRevokedThrough) {
            const revokedThrough = new Date(existingBilling.planRevokedThrough);
            if (!periodEnd || periodEnd <= revokedThrough) {
                return {
                    ignored: false,
                    unchanged: true,
                    stale: true,
                    revokedSubscriptionActive: true,
                    subscriptionId: subId,
                    organizationId: targetOrg.id,
                    orgSlug: targetOrg.slug,
                    transition,
                    billing: existingBilling
                };
            }
        }

        const trackedPaid = Boolean(
            existingBilling?.dodoSubscriptionId
            && ['ACTIVE', 'PAST_DUE'].includes(existingBilling.status)
            && (!existingBilling.currentPeriodEnd || new Date(existingBilling.currentPeriodEnd) > now)
        );
        if (subId && existingBilling?.dodoSubscriptionId && existingBilling.dodoSubscriptionId !== subId && trackedPaid) {
            return {
                ignored: false,
                unchanged: true,
                duplicateSubscription: true,
                subscriptionId: subId,
                trackedSubscriptionId: existingBilling.dodoSubscriptionId,
                organizationId: targetOrg.id,
                orgSlug: targetOrg.slug,
                transition,
                billing: existingBilling
            };
        }

        // A different subscription still on file that is no longer paid (cancelled, or revoked by a
        // refund) is replaced by this one. It may still be live in Dodo and keep renewing, so ops
        // are told which one to cancel.
        const replacedSubscriptionId = subId
            && existingBilling?.dodoSubscriptionId
            && existingBilling.dodoSubscriptionId !== subId
            && transition.eventCategory === 'ACTIVATED'
            ? existingBilling.dodoSubscriptionId
            : null;

        const allowed = orgProductIds(env);
        const authoritativeProducts = payloadProductIds(authoritative);
        const dataProducts = payloadProductIds(data);
        const namedProducts = authoritativeProducts.length > 0 ? authoritativeProducts : dataProducts;
        const orgProductId = namedProducts.find((id) => allowed.includes(id)) || null;
        const resolvedProductId = orgProductId || existingBilling?.dodoProductId || null;

        const selfServeIds = orgSelfServeProductIds(env);
        const isSelfServeProduct = Boolean(resolvedProductId && selfServeIds.includes(resolvedProductId));

        const addonsSource = Array.isArray(authoritative.addons)
            ? authoritative.addons
            : Array.isArray(data.addons)
                ? data.addons
                : null;

        const addonSeats = addonsSource ? resolveOrgSeatsFromAddons(addonsSource, env) : null;
        let seatLimit;
        let addonsUnreadable = false;
        if (addonSeats !== null) {
            seatLimit = addonSeats;
        } else if (isSelfServeProduct) {
            // No add-ons array at all means Dodo's subscription read did not include them: keep the
            // seats we had and tell ops, rather than guess at what was bought.
            addonsUnreadable = !addonsSource;
            seatLimit = addonsSource ? 1 : Number(existingBilling?.seatLimit || 1);
        } else {
            const rawQty = authoritative.quantity !== undefined ? authoritative.quantity : data.quantity;
            const paidSeats = Number(rawQty);
            const parsedSeats = Number.isFinite(paidSeats) && paidSeats > 1
                ? paidSeats
                : Number(existingBilling?.seatLimit || ORG_INCLUDED_PEOPLE);
            seatLimit = Number.isFinite(parsedSeats) && parsedSeats > 0
                ? Math.min(Math.round(parsedSeats), 10000)
                : ORG_INCLUDED_PEOPLE;
        }

        const serverRegionFromAddons = addonsSource
            ? resolveOrgServerRegionFromAddons(addonsSource, env)
            : undefined;
        const dedicatedServerRegion = serverRegionFromAddons !== undefined
            ? serverRegionFromAddons
            : (existingBilling?.dedicatedServerRegion ?? null);

        const namedTier = resolvePlanTierFromProductIds(namedProducts, env);
        const planTier = namedTier || existingBilling?.planTier || 'ORGANIZATION';
        const cycle = normalizeBillingCycle(
            resolvedProductId,
            authoritative.payment_frequency_interval || data.payment_frequency_interval,
            env
        ) || existingBilling?.billingCycle || null;

        const customerId = authoritative.customer?.customer_id
            || authoritative.customer_id
            || data.customer?.customer_id
            || data.customer_id
            || null;

        const prevRegion = existingBilling?.dedicatedServerRegion || null;
        let nextOnboardingStatus = existingBilling?.onboardingStatus || 'NEEDS_SETUP';
        let nextEstimatedReadyAt = existingBilling?.estimatedReadyAt || null;
        let nextActivatedAt = existingBilling?.activatedAt || null;
        let serverProvisioningNotice = null;

        // A first activation is a purchase through a checkout token, or a first-ever grant with no
        // subscription on file yet. A plan that already has its subscription (past due and paying
        // again, or a cancelled one renewing) is a recovery: it changes the status and nothing else,
        // so a server that exists is not provisioned twice and onboarding is not rewound.
        const isInitialActivation = activationSource === 'token'
            || (transition.eventCategory === 'ACTIVATED'
                && existingBilling?.status !== 'ACTIVE'
                && !existingBilling?.dodoSubscriptionId);

        // An organization ops suspended stays suspended until ops lift it.
        if (isInitialActivation && existingBilling?.onboardingStatus !== 'SUSPENDED') {
            if (dedicatedServerRegion) {
                nextOnboardingStatus = 'IN_PROGRESS';
                nextEstimatedReadyAt = new Date(now.getTime() + SLA_HOURS * 60 * 60 * 1000);
                serverProvisioningNotice = { action: 'PROVISION', region: dedicatedServerRegion };
            } else {
                nextOnboardingStatus = 'ACTIVE';
                nextActivatedAt = existingBilling?.activatedAt || now;
            }
        } else if (transition.eventCategory === 'PLAN_CHANGED') {
            if (dedicatedServerRegion && dedicatedServerRegion !== prevRegion) {
                nextOnboardingStatus = 'IN_PROGRESS';
                nextEstimatedReadyAt = new Date(now.getTime() + SLA_HOURS * 60 * 60 * 1000);
                // Change-plan cannot carry the one-time setup product, so ops bill it.
                serverProvisioningNotice = {
                    action: 'PROVISION',
                    region: dedicatedServerRegion,
                    setupBilledSeparately: true,
                    ...(prevRegion ? { previousRegion: prevRegion } : {})
                };
            } else if (!dedicatedServerRegion && prevRegion) {
                serverProvisioningNotice = { action: 'REMOVED', previousRegion: prevRegion };
                if (existingBilling?.onboardingStatus === 'IN_PROGRESS') {
                    nextOnboardingStatus = 'ACTIVE';
                    nextActivatedAt = existingBilling?.activatedAt || now;
                }
            }
        }

        const billing = await tx.organizationBilling.upsert({
            where: { organizationId: targetOrg.id },
            create: {
                organizationId: targetOrg.id,
                planTier,
                status: transition.status,
                billingCycle: cycle,
                seatLimit,
                dedicatedServerRegion,
                dodoCustomerId: customerId ? String(customerId) : null,
                dodoSubscriptionId: subId,
                dodoProductId: orgProductId,
                currentPeriodEnd: periodEnd,
                planRevokedThrough: null,
                onboardingStatus: nextOnboardingStatus,
                estimatedReadyAt: nextEstimatedReadyAt,
                activatedAt: nextActivatedAt
            },
            update: {
                planTier,
                status: transition.status,
                ...(cycle ? { billingCycle: cycle } : {}),
                seatLimit,
                dedicatedServerRegion,
                planRevokedThrough: null,
                ...(customerId ? { dodoCustomerId: String(customerId) } : {}),
                ...(subId ? { dodoSubscriptionId: subId } : {}),
                ...(orgProductId ? { dodoProductId: orgProductId } : {}),
                ...(periodEnd ? { currentPeriodEnd: periodEnd } : {}),
                onboardingStatus: nextOnboardingStatus,
                ...(nextEstimatedReadyAt ? { estimatedReadyAt: nextEstimatedReadyAt } : {}),
                ...(nextActivatedAt ? { activatedAt: nextActivatedAt } : {})
            }
        });

        return {
            ignored: false,
            organizationId: targetOrg.id,
            orgSlug: targetOrg.slug,
            transition,
            billing,
            serverProvisioningNotice,
            ...(replacedSubscriptionId ? { replacedSubscriptionId } : {}),
            ...(addonsUnreadable ? { addonsUnreadable: true } : {})
        };
    }

    // PAST_DUE / CANCELED transitions
    if (subId && existingBilling?.dodoSubscriptionId && existingBilling.dodoSubscriptionId !== subId) {
        return {
            ignored: false,
            unchanged: true,
            stale: true,
            organizationId: targetOrg.id,
            orgSlug: targetOrg.slug,
            transition,
            billing: existingBilling
        };
    }

    const periodEndRaw = data.next_billing_date || data.current_period_end || null;
    const currentPeriodEnd = parseDate(periodEndRaw);
    const billing = await tx.organizationBilling.upsert({
        where: { organizationId: targetOrg.id },
        create: {
            organizationId: targetOrg.id,
            planTier: existingBilling?.planTier || 'ORGANIZATION',
            status: transition.status,
            billingCycle: existingBilling?.billingCycle || null,
            seatLimit: existingBilling?.seatLimit ?? ORG_INCLUDED_PEOPLE,
            dedicatedServerRegion: existingBilling?.dedicatedServerRegion ?? null,
            dodoCustomerId: data.customer?.customer_id || data.customer_id || null,
            dodoSubscriptionId: subId,
            dodoProductId: existingBilling?.dodoProductId || null,
            currentPeriodEnd: currentPeriodEnd || null,
            onboardingStatus: existingBilling?.onboardingStatus || 'NEEDS_SETUP'
        },
        update: {
            status: transition.status,
            ...(data.customer?.customer_id || data.customer_id
                ? { dodoCustomerId: String(data.customer?.customer_id || data.customer_id) }
                : {}),
            ...(subId ? { dodoSubscriptionId: subId } : {}),
            ...(currentPeriodEnd ? { currentPeriodEnd } : {})
        }
    });

    return {
        ignored: false,
        organizationId: targetOrg.id,
        orgSlug: targetOrg.slug,
        transition,
        billing
    };
}

/**
 * Applies a Dodo refund or dispute webhook to an Organization tracking `subscriptionId`.
 * Mirrors `applyUserRefundOrDisputeEvent` in userPlanBilling.js:
 * - Full refund (`is_partial === false`) or opened/challenged/accepted/lost/expired dispute ends
 *   paid access (`CANCELED`) and sets `planRevokedThrough`, keeping `dodoSubscriptionId` so ops
 *   can cancel in Dodo and late/retried webhooks for that period never restore access.
 * - Partial refund or failed refund keeps access and notifies ops.
 * - Won or cancelled dispute restores `ACTIVE` only if Dodo reports the subscription `active`
 *   with a future `next_billing_date` and an organization product ID.
 * - Never touches `MANUAL` (ops-granted) billing.
 */
export async function applyOrgRefundOrDisputeEvent(
    tx,
    { eventType, data = {}, subscriptionId = null, subscription = null, now = new Date(), env = process.env } = {}
) {
    const type = String(eventType || '').trim().toLowerCase();
    if (!isRefundOrDisputeEvent(type)) return null;

    const cleanSubId = String(subscriptionId || '').trim() || null;
    if (cleanSubId) await lockOrgSubscription(tx, cleanSubId);
    const billing = cleanSubId
        ? await tx.organizationBilling.findUnique({
            where: { dodoSubscriptionId: cleanSubId },
            include: { organization: { select: { id: true, slug: true } } }
        })
        : null;
    if (!billing) {
        return { matched: false, subscriptionId: cleanSubId, eventType: type };
    }

    const isManual = billing.status === 'MANUAL';
    const orgSlug = billing.organization?.slug || null;

    const revokeNow = async () => {
        if (isManual) return billing.status;
        const revokedThrough = latest(
            billing.planRevokedThrough ? new Date(billing.planRevokedThrough) : null,
            billing.currentPeriodEnd ? new Date(billing.currentPeriodEnd) : null,
            parseDate(subscription?.next_billing_date || null),
            now
        );
        await tx.organizationBilling.update({
            where: { id: billing.id },
            data: {
                status: 'CANCELED',
                currentPeriodEnd: null,
                planRevokedThrough: revokedThrough
            }
        });
        return 'CANCELED';
    };

    if (type === 'refund.succeeded') {
        if (data.is_partial === false) {
            const status = await revokeNow();
            return {
                matched: true,
                organizationId: billing.organizationId,
                orgSlug,
                planTier: billing.planTier,
                status,
                action: 'REFUND_REVOKED',
                ignored: isManual,
                notifyOps: true,
                opsKind: 'FULL_REFUND',
                subscriptionId: cleanSubId
            };
        }
        return {
            matched: true,
            organizationId: billing.organizationId,
            orgSlug,
            planTier: billing.planTier,
            status: billing.status,
            action: 'PARTIAL_REFUND',
            ignored: false,
            notifyOps: true,
            opsKind: 'PARTIAL_REFUND',
            subscriptionId: cleanSubId
        };
    }

    if (type === 'refund.failed') {
        return {
            matched: true,
            organizationId: billing.organizationId,
            orgSlug,
            planTier: billing.planTier,
            status: billing.status,
            action: 'REFUND_FAILED',
            ignored: false,
            notifyOps: true,
            opsKind: 'REFUND_FAILED',
            subscriptionId: cleanSubId
        };
    }

    if (type === 'dispute.opened' || type === 'dispute.challenged') {
        const status = await revokeNow();
        return {
            matched: true,
            organizationId: billing.organizationId,
            orgSlug,
            planTier: billing.planTier,
            status,
            action: 'DISPUTE_REVOKED',
            ignored: isManual,
            notifyOps: true,
            opsKind: 'DISPUTE_OPENED',
            subscriptionId: cleanSubId
        };
    }

    if (type === 'dispute.won' || type === 'dispute.cancelled') {
        if (isManual) {
            return {
                matched: true,
                organizationId: billing.organizationId,
                orgSlug,
                planTier: billing.planTier,
                status: billing.status,
                action: 'DISPUTE_RESTORED',
                ignored: true,
                notifyOps: false,
                subscriptionId: cleanSubId
            };
        }
        const subActive = String(subscription?.status || '').trim().toLowerCase() === 'active';
        const periodEnd = parseDate(subscription?.next_billing_date || null);
        if (subActive && periodEnd && periodEnd > now) {
            const allowed = orgProductIds(env);
            const subProductIds = payloadProductIds(subscription);
            const matchedProductId = subProductIds.find((id) => allowed.includes(id)) || null;
            if (!matchedProductId) {
                return {
                    matched: true,
                    organizationId: billing.organizationId,
                    orgSlug,
                    planTier: billing.planTier,
                    status: billing.status,
                    action: 'DISPUTE_RESTORED',
                    ignored: true,
                    notifyOps: true,
                    opsKind: 'DISPUTE_UNRECOGNIZED_PRODUCT',
                    subscriptionId: cleanSubId
                };
            }
            const paidThrough = billing.currentPeriodEnd && billing.currentPeriodEnd > now ? billing.currentPeriodEnd : null;
            const currentPeriodEnd = latest(periodEnd, paidThrough);
            const addonSeats = Array.isArray(subscription?.addons)
                ? resolveOrgSeatsFromAddons(subscription.addons, env)
                : null;
            const seatLimit = addonSeats !== null
                ? addonSeats
                : (Number(subscription?.quantity) > 1 ? Math.min(Math.round(Number(subscription.quantity)), 10000) : billing.seatLimit);
            const serverRegion = Array.isArray(subscription?.addons)
                ? resolveOrgServerRegionFromAddons(subscription.addons, env)
                : billing.dedicatedServerRegion;
            const planTier = resolvePlanTierFromProductIds(subProductIds, env) || billing.planTier || 'ORGANIZATION';

            await tx.organizationBilling.update({
                where: { id: billing.id },
                data: {
                    status: 'ACTIVE',
                    planTier,
                    seatLimit,
                    dedicatedServerRegion: serverRegion,
                    dodoProductId: matchedProductId,
                    currentPeriodEnd,
                    planRevokedThrough: null
                }
            });
            return {
                matched: true,
                organizationId: billing.organizationId,
                orgSlug,
                planTier,
                status: 'ACTIVE',
                action: 'DISPUTE_RESTORED',
                ignored: false,
                notifyOps: false,
                subscriptionId: cleanSubId
            };
        }
        return {
            matched: true,
            organizationId: billing.organizationId,
            orgSlug,
            planTier: billing.planTier,
            status: billing.status,
            action: 'DISPUTE_RESTORED',
            ignored: true,
            notifyOps: false,
            subscriptionId: cleanSubId
        };
    }

    // dispute.accepted, dispute.lost, dispute.expired
    const status = await revokeNow();
    return {
        matched: true,
        organizationId: billing.organizationId,
        orgSlug,
        planTier: billing.planTier,
        status,
        action: 'DISPUTE_CLOSED',
        ignored: isManual,
        notifyOps: true,
        opsKind: 'DISPUTE_CLOSED',
        subscriptionId: cleanSubId
    };
}

const UNMATCHED_ACTIVATION_REASONS = Object.freeze({
    NO_CHECKOUT_TOKEN: 'it did not come from an SRA checkout',
    ORGANIZATION_NOT_FOUND: 'the organization it names no longer exists',
    TOKEN_NOT_FOUND: 'its checkout link was not issued for that organization',
    TOKEN_ALREADY_USED: 'its checkout link was already used by another subscription',
    TOKEN_EXPIRED: 'its checkout link had expired',
    SUBSCRIPTION_NOT_ACTIVE: 'Dodo did not report the subscription as active when we checked (it may still activate on the next payment event; if the organization is not active within an hour, activate it by hand)'
});

export function orgUnmatchedActivationSummary(unmatched = {}) {
    const why = UNMATCHED_ACTIVATION_REASONS[unmatched.reason] || 'it could not be matched';
    const sub = unmatched.subscriptionId ? `subscription ${unmatched.subscriptionId}` : 'subscription';
    return `A paid Organization ${sub} was not activated because ${why}. Activate the organization by hand or refund it in Dodo.`;
}

export function orgRefundOrDisputeOpsSummary(opsKind, resolvedType, subscriptionId, orgSlug) {
    const target = orgSlug || 'organization';
    if (opsKind === 'FULL_REFUND') {
        return `Full refund for Organization ${target}; cancel subscription ${subscriptionId} in Dodo.`;
    }
    if (opsKind === 'PARTIAL_REFUND') {
        return `Partial refund for Organization ${target}; access kept.`;
    }
    if (opsKind === 'REFUND_FAILED') {
        return `Refund failed for Organization ${target}; access kept.`;
    }
    if (opsKind === 'DISPUTE_OPENED') {
        return `Dispute update (${resolvedType}) for Organization ${target}; access revoked.`;
    }
    if (opsKind === 'DISPUTE_UNRECOGNIZED_PRODUCT') {
        return `Dispute resolved (${resolvedType}) for Organization ${target} subscription ${subscriptionId}, but its product is not a configured Organization plan; access was not restored.`;
    }
    return `Dispute closed (${resolvedType}) for Organization ${target}; access stays revoked.`;
}

logger.debug?.({ msg: 'orgPlanBilling module loaded' });
