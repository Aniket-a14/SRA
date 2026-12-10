/**
 * Individual (per-user) Pro and Team subscription state, driven by Dodo Payments subscription,
 * refund, and dispute webhooks.
 *
 * Organization checkouts are handled by dodoWebhookService against OrganizationBilling. A buyer
 * who is not buying for an organization is matched to a user account here: first by the user id
 * the checkout session carries (metadata.userId), then by the subscription id stored on an
 * earlier event, then by the checkout email. Accounts scheduled for deletion never match.
 *
 * Only the product decides that a payload is Pro or Team: a static Dodo payment link lets the
 * payer set any metadata, so metadata never decides the plan, period length, or extra seats.
 * Extra seats come solely from the subscription's add-on quantity for the Team seat add-on ids.
 *
 * What each event does to User.plan / planPeriodEnd / teamExtraSeats:
 *   active, renewed,     PRO or TEAM until the later of next_billing_date (required on every Dodo
 *   plan_changed         subscription) and any end already on the account, provided the live
 *                        subscription read from Dodo is currently active. For TEAM, teamExtraSeats
 *                        is set from the subscription's seat add-on quantity (0 for PRO).
 *   on hold              no change: the paid period simply runs out
 *   cancelled            scheduled (cancel_at_next_billing_date true): no change while a paid
 *                        period is still running, otherwise PERSONAL (teamExtraSeats: 0). Immediate
 *                        (false, as when ops cancel and refund): PERSONAL now.
 *   expired              no change while a paid period is still running, and stop tracking the
 *                        subscription; otherwise PERSONAL (teamExtraSeats: 0)
 *   payment.*            ignored here: a payment carries no period, and the subscription event
 *                        sent with it does the work
 *   refund.succeeded     full refund (is_partial false): PERSONAL now (teamExtraSeats: 0), keep
 *                        planSubscriptionId so ops can cancel in Dodo. Partial refund: keep plan.
 *   refund.failed        keep plan, notify ops.
 *   dispute.opened/challenged  PERSONAL now (teamExtraSeats: 0), keep planSubscriptionId, notify ops.
 *   dispute.won/cancelled      restore PRO or TEAM (and teamExtraSeats from add-ons) until
 *                              next_billing_date only if the subscription read from Dodo is active
 *                              and next_billing_date is in the future.
 *   dispute.accepted/lost/expired  stay revoked, notify ops.
 *
 * An account that is PRO or TEAM with no end date was granted by ops. Webhook events never give an
 * open end date and never take such a grant away.
 *
 * The account tracks one subscription (planSubscriptionId). A paid event for another
 * subscription takes over tracking only when nothing tracked is still paid; otherwise it is a
 * duplicate purchase: the account is left as it is and ops are told both subscription ids.
 * Cancelled, expired, refund and dispute events act only on the tracked one.
 */

import logger from '../../config/logger.js';
import { MAX_EXTRA_SEATS, isTeamActive as isPaidPlanActive } from '../planService.js';

const warnedOverlappingProductIds = new Set();

const REFUND_DISPUTE_EVENT_TYPES = new Set([
    'refund.succeeded',
    'refund.failed',
    'dispute.opened',
    'dispute.challenged',
    'dispute.won',
    'dispute.cancelled',
    'dispute.accepted',
    'dispute.lost',
    'dispute.expired'
]);

export function isRefundOrDisputeEvent(eventType) {
    return REFUND_DISPUTE_EVENT_TYPES.has(String(eventType || '').trim().toLowerCase());
}

/** Every product id a payload names: subscriptions carry product_id, payments a product_cart. */
export function payloadProductIds(data = {}) {
    const ids = [data.product_id, data.productId];
    const cart = Array.isArray(data.product_cart) ? data.product_cart : Array.isArray(data.productCart) ? data.productCart : [];
    for (const item of cart) ids.push(item?.product_id, item?.productId);
    return ids.map((id) => String(id || '').trim()).filter(Boolean);
}

/**
 * Resolves `'PRO'` or `'TEAM'` from Dodo product IDs only (never metadata).
 * Returns `null` when the payload does not name an individual Pro or Team product.
 * Checks Pro IDs before Team IDs so an ID mistakenly configured in both env vars resolves to Pro.
 */
export function resolveIndividualPlanFromPayload(data = {}, env = process.env) {
    const proIds = [env.DODO_PRODUCT_PRO_ID, env.DODO_PRODUCT_PRO_ANNUAL_ID]
        .map((id) => String(id || '').trim())
        .filter(Boolean);
    const teamIds = [env.DODO_PRODUCT_TEAM_ID, env.DODO_PRODUCT_TEAM_ANNUAL_ID]
        .map((id) => String(id || '').trim())
        .filter(Boolean);
    const overlap = [...new Set(teamIds.filter((id) => proIds.includes(id)))];
    if (overlap.length > 0) {
        const key = overlap.slice().sort().join(',');
        if (!warnedOverlappingProductIds.has(key)) {
            warnedOverlappingProductIds.add(key);
            logger.warn({ msg: 'dodo product id configured as both pro and team; resolving to pro', overlapCount: overlap.length });
        }
    }
    const named = payloadProductIds(data);
    if (named.some((id) => proIds.includes(id))) return 'PRO';
    if (named.some((id) => teamIds.includes(id))) return 'TEAM';
    return null;
}

/**
 * True only when the payload names an individual Pro or Team product. Metadata is ignored on
 * purpose: the payer can set it on a static payment link.
 */
export function isIndividualTeamPayload(data = {}, env = process.env) {
    return resolveIndividualPlanFromPayload(data, env) !== null;
}

/**
 * Reads extra Team seats from Dodo's `addons` array (`{ addon_id, quantity }` per
 * `Addon Cart Response Item` in Dodo subscription responses). Never reads metadata.
 */
export function resolveTeamExtraSeatsFromAddons(addons, env = process.env) {
    const addonIds = [env.DODO_ADDON_TEAM_SEAT_ID, env.DODO_ADDON_TEAM_SEAT_ANNUAL_ID]
        .map((id) => String(id || '').trim())
        .filter(Boolean);
    if (addonIds.length === 0 || !Array.isArray(addons)) return 0;

    let total = 0;
    for (const item of addons) {
        const id = String(item?.addon_id || item?.addonId || '').trim();
        if (!id || !addonIds.includes(id)) continue;
        const qty = Number(item?.quantity);
        if (Number.isFinite(qty) && qty > 0) {
            total += Math.min(Math.floor(qty), MAX_EXTRA_SEATS);
        }
    }
    return Math.min(total, MAX_EXTRA_SEATS);
}

function userTransition(eventType) {
    const type = String(eventType || '').trim().toLowerCase();
    // Dodo docs (references/subscriptions.md#subscription-webhooks): subscription.plan_changed fires
    // for plan upgrades/downgrades, add-on changes, and cancel_at_next_billing_date toggles.
    if (type === 'subscription.active' || type === 'subscription.renewed' || type === 'subscription.plan_changed') return 'GRANT';
    if (type === 'subscription.cancelled') return 'CANCEL';
    if (type === 'subscription.expired') return 'EXPIRE';
    if (type === 'subscription.on_hold') return 'HOLD';
    return null;
}

function latest(...dates) {
    return dates.filter(Boolean).reduce((a, b) => (a > b ? a : b), null);
}

function parseDate(raw) {
    return raw && !Number.isNaN(Date.parse(raw)) ? new Date(raw) : null;
}

function isOpsGrant(user) {
    return (user?.plan === 'TEAM' || user?.plan === 'PRO') && !user?.planPeriodEnd;
}

const USER_SELECT = { id: true, plan: true, planPeriodEnd: true, planSubscriptionId: true, teamExtraSeats: true, planRevokedThrough: true, deletedAt: true };

async function liveUser(tx, where) {
    const user = await tx.user.findUnique({ where, select: USER_SELECT });
    return user && !user.deletedAt ? user : null;
}

/**
 * Serializes webhook work for one subscription until the transaction ends. Without it, two events
 * for one subscription processed at once (a full refund and a retried renewal) could both read the
 * old account row, and the later commit would undo the earlier one. Taken before any read, so
 * under READ COMMITTED the second transaction waits and then reads what the first committed.
 * Every event that can change a paid plan carries the subscription id (refunds and disputes
 * resolve it from the payment).
 */
async function lockSubscription(tx, subscriptionId) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`user-plan-sub:${subscriptionId}`}, 0))::text AS locked`;
}

export const OPS_GRANT_NOTICE_ACTION = 'USER_PLAN_OPS_GRANT_SUBSCRIPTION';

/**
 * @returns {Promise<null | { matched: boolean, userId?: string, plan?: string, extraSeats?: number, action: string, stale?: boolean, missingPeriod?: boolean,
 *   duplicateSubscription?: boolean, subscriptionId?: string, trackedSubscriptionId?: string,
 *   inactiveSubscription?: boolean, subscriptionStatus?: string | null }>}
 *   null when the event is not about an individual Pro or Team subscription.
 */
export async function applyUserPlanEvent(
    tx,
    { eventType, data = {}, metadata = {}, now = new Date(), verifiedSubscriptionStatus, verifiedSubscription, env = process.env } = {}
) {
    const authoritative = verifiedSubscription && typeof verifiedSubscription === 'object' ? verifiedSubscription : data;
    const resolvedPlan = resolveIndividualPlanFromPayload(authoritative, env) || resolveIndividualPlanFromPayload(data, env);
    if (!resolvedPlan) return null;
    const action = userTransition(eventType);
    if (!action) return null;

    const subscriptionId = String(data.subscription_id || data.subscriptionId || authoritative.subscription_id || '').trim() || null;
    const email = String(data.customer?.email || authoritative.customer?.email || metadata.email || '').trim().toLowerCase();
    const metadataUserId = String(metadata.userId || metadata.user_id || '').trim();

    if (subscriptionId) await lockSubscription(tx, subscriptionId);
    let user = null;
    if (metadataUserId) user = await liveUser(tx, { id: metadataUserId });
    if (!user && subscriptionId) user = await liveUser(tx, { planSubscriptionId: subscriptionId });
    if (!user && email) user = await liveUser(tx, { email });
    if (!user) {
        const inactiveGrant = action === 'GRANT' && verifiedSubscriptionStatus !== undefined
            && String(verifiedSubscriptionStatus || '').trim().toLowerCase() !== 'active';
        return {
            matched: false, action,
            ...(inactiveGrant ? { stale: true, inactiveSubscription: true, subscriptionId, subscriptionStatus: verifiedSubscriptionStatus || null } : {})
        };
    }

    const periodEnd = parseDate(
        authoritative.next_billing_date
        || authoritative.current_period_end
        || data.next_billing_date
        || data.current_period_end
        || null
    );
    const paidThrough = user.planPeriodEnd && user.planPeriodEnd > now ? user.planPeriodEnd : null;

    let update = null;
    const openEnded = isOpsGrant(user);
    const addonsSource = Array.isArray(authoritative.addons) ? authoritative.addons : data.addons;
    const extraSeats = resolvedPlan === 'TEAM' ? resolveTeamExtraSeatsFromAddons(addonsSource, env) : 0;

    if (action === 'GRANT') {
        if (verifiedSubscriptionStatus !== undefined && String(verifiedSubscriptionStatus || '').trim().toLowerCase() !== 'active') {
            // Out-of-order guard: Dodo does not guarantee delivery order, so a retried
            // subscription event after an immediate cancel must not re-grant access.
            return {
                matched: true, userId: user.id, plan: user.plan, action, stale: true,
                inactiveSubscription: true, subscriptionId, subscriptionStatus: verifiedSubscriptionStatus || null
            };
        }
        if (!periodEnd) {
            // Dodo always sends next_billing_date, so this is a payload we do not understand.
            // Grant nothing rather than guess a length; ops are told and can grant by hand.
            return { matched: true, userId: user.id, plan: user.plan, action, missingPeriod: true };
        }
        if (periodEnd <= now) {
            // The period this event pays for is already over: a delivery retried after the
            // subscription ended. It must not bring the plan back or take over tracking.
            return { matched: true, userId: user.id, plan: user.plan, action, stale: true };
        }
        const tracksThisSubscription = Boolean(subscriptionId && user.planSubscriptionId === subscriptionId);
        if (String(eventType || '').trim().toLowerCase() === 'subscription.plan_changed') {
            // Dodo fires plan_changed for upgrades, add-on changes and for toggling
            // cancel-at-period-end (references/subscriptions.md). None of those is a payment, so it
            // may only adjust an account that already holds a live paid plan on this same
            // subscription. It never turns Personal (for example after a refund or dispute) into
            // a paid plan.
            const livePaid = Boolean(user.planPeriodEnd) && isPaidPlanActive(user, now);
            if (!tracksThisSubscription || !livePaid) {
                return {
                    matched: true, userId: user.id, plan: user.plan, action, stale: true,
                    // Only an account a refund or dispute ended; a plan that simply lapsed is not.
                    ...(tracksThisSubscription && !openEnded && user.planRevokedThrough ? { revokedSubscriptionActive: true, subscriptionId } : {})
                };
            }
        }
        if (tracksThisSubscription && user.planRevokedThrough && periodEnd <= new Date(user.planRevokedThrough)) {
            // A refund or dispute took this period back. A retried or late event for the same
            // period must not restore it; only a later paid period (a genuine renewal) can.
            return { matched: true, userId: user.id, plan: user.plan, action, stale: true, revokedSubscriptionActive: true, subscriptionId };
        }
        if (subscriptionId && user.planSubscriptionId && user.planSubscriptionId !== subscriptionId && (paidThrough || openEnded)) {
            // The tracked subscription is still paid (or ops granted the plan): this is a second
            // one. Change nothing; ops are told both ids and settle it by hand.
            return {
                matched: true, userId: user.id, plan: user.plan, action,
                duplicateSubscription: true, subscriptionId, trackedSubscriptionId: user.planSubscriptionId
            };
        }
        if (openEnded) {
            // An ops grant (plan set, no end date) is never changed by a webhook.
            // Leave the account untouched and tell ops so they can reconcile in Dodo by hand,
            // once per subscription: the audit row written here is what "once" checks, and the row
            // subscription lock above keeps two events for it from both writing it.
            let notifyOpsGrant = true;
            if (subscriptionId) {
                const earlier = await tx.auditLog.findFirst({
                    where: { userId: user.id, action: OPS_GRANT_NOTICE_ACTION, resourceId: subscriptionId },
                    select: { id: true }
                });
                notifyOpsGrant = !earlier;
                if (notifyOpsGrant) {
                    await tx.auditLog.create({
                        data: {
                            userId: user.id,
                            action: OPS_GRANT_NOTICE_ACTION,
                            resource: 'subscription',
                            resourceId: subscriptionId,
                            metadata: { eventType: String(eventType || '') }
                        }
                    });
                }
            }
            return {
                notifyOpsGrant,
                matched: true,
                userId: user.id,
                plan: user.plan,
                extraSeats: user.teamExtraSeats,
                action,
                opsGrantConflict: true,
                ...(subscriptionId ? { subscriptionId } : {})
            };
        }
        const planPeriodEnd = latest(periodEnd, paidThrough);
        update = { plan: resolvedPlan, planPeriodEnd, teamExtraSeats: extraSeats, planRevokedThrough: null };
        if (subscriptionId && user.planSubscriptionId !== subscriptionId) {
            // planSubscriptionId is unique. If another account holds this subscription (an
            // earlier event was matched to it by email), the checkout's account wins, and the
            // old holder loses the plan this subscription was paying for. One payment never
            // funds two accounts; plans granted by ops (no end date) are left alone.
            const holder = await tx.user.findUnique({ where: { planSubscriptionId: subscriptionId }, select: { id: true, plan: true, planPeriodEnd: true } });
            if (holder && holder.id !== user.id) {
                const holderOpsGrant = isOpsGrant(holder);
                await tx.user.update({
                    where: { id: holder.id },
                    data: holderOpsGrant
                        ? { planSubscriptionId: null }
                        : { planSubscriptionId: null, plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0 }
                });
            }
            update.planSubscriptionId = subscriptionId;
        }
        if (Object.keys(update).length === 0) update = null;
    } else if (action === 'CANCEL' || action === 'EXPIRE') {
        // Only the subscription this account tracks can end its plan.
        if (!subscriptionId || subscriptionId !== user.planSubscriptionId) {
            return { matched: true, userId: user.id, plan: user.plan, action, stale: true };
        }
        // Dodo: a cancellation not scheduled for the period end revokes access now.
        const immediateCancel = action === 'CANCEL' && data.cancel_at_next_billing_date === false;
        if ((!paidThrough || immediateCancel) && !openEnded) {
            update = { plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0 };
            if (action === 'EXPIRE') update.planSubscriptionId = null;
        } else if (action === 'EXPIRE') {
            // Paid time is left, or ops granted the plan without an end: keep it, and stop
            // tracking the dead subscription so a live one can take over at its next event.
            update = { planSubscriptionId: null };
        }
    }

    if (update) {
        await tx.user.update({ where: { id: user.id }, data: update });
    }
    return {
        matched: true,
        userId: user.id,
        plan: update?.plan || user.plan,
        extraSeats: update?.teamExtraSeats !== undefined ? update.teamExtraSeats : user.teamExtraSeats,
        action
    };
}

/**
 * Applies a Dodo refund or dispute webhook to the user tracking `subscriptionId`.
 * Never touches ops grants (PRO or TEAM with null planPeriodEnd) or organizations.
 */
export async function applyUserRefundOrDisputeEvent(
    tx,
    { eventType, data = {}, subscriptionId = null, subscription = null, now = new Date(), env = process.env } = {}
) {
    const type = String(eventType || '').trim().toLowerCase();
    if (!isRefundOrDisputeEvent(type)) return null;

    const cleanSubId = String(subscriptionId || '').trim() || null;
    if (cleanSubId) await lockSubscription(tx, cleanSubId);
    const user = cleanSubId ? await liveUser(tx, { planSubscriptionId: cleanSubId }) : null;
    if (!user) {
        return { matched: false, subscriptionId: cleanSubId, eventType: type };
    }

    const openEnded = isOpsGrant(user);
    const affectedPlan = user.plan === 'PRO' || user.plan === 'TEAM' ? user.plan : null;

    const revokeNow = async () => {
        if (openEnded) return user.plan;
        if (user.plan !== 'PERSONAL' || user.planPeriodEnd !== null || Number(user.teamExtraSeats || 0) !== 0) {
            // Keep planSubscriptionId so ops can cancel it in Dodo and later events still match.
            // planRevokedThrough remembers the period taken back, so no webhook for it can
            // restore access while the subscription is still active in Dodo.
            await tx.user.update({
                where: { id: user.id },
                data: {
                    plan: 'PERSONAL',
                    planPeriodEnd: null,
                    teamExtraSeats: 0,
                    // Dodo's own period end too: a renewal whose webhook has not arrived yet may
                    // be the payment being refunded, and its late webhook must not restore it.
                    planRevokedThrough: latest(
                        user.planRevokedThrough ? new Date(user.planRevokedThrough) : null,
                        user.planPeriodEnd ? new Date(user.planPeriodEnd) : null,
                        parseDate(subscription?.next_billing_date || null),
                        now
                    )
                }
            });
        }
        return 'PERSONAL';
    };

    if (type === 'refund.succeeded') {
        if (data.is_partial === false) {
            const plan = await revokeNow();
            return {
                matched: true,
                userId: user.id,
                plan,
                affectedPlan,
                action: 'REFUND_REVOKED',
                ignored: openEnded,
                notifyOps: true,
                opsKind: 'FULL_REFUND',
                subscriptionId: cleanSubId,
                openEnded
            };
        }
        return {
            matched: true,
            userId: user.id,
            plan: user.plan,
            affectedPlan,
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
            userId: user.id,
            plan: user.plan,
            affectedPlan,
            action: 'REFUND_FAILED',
            ignored: false,
            notifyOps: true,
            opsKind: 'REFUND_FAILED',
            subscriptionId: cleanSubId
        };
    }

    if (type === 'dispute.opened' || type === 'dispute.challenged') {
        const plan = await revokeNow();
        return {
            matched: true,
            userId: user.id,
            plan,
            affectedPlan,
            action: 'DISPUTE_REVOKED',
            ignored: openEnded,
            notifyOps: true,
            opsKind: 'DISPUTE_OPENED',
            subscriptionId: cleanSubId,
            openEnded
        };
    }

    if (type === 'dispute.won' || type === 'dispute.cancelled') {
        if (openEnded) {
            return {
                matched: true,
                userId: user.id,
                plan: user.plan,
                affectedPlan,
                action: 'DISPUTE_RESTORED',
                ignored: true,
                notifyOps: false,
                subscriptionId: cleanSubId
            };
        }
        const subActive = String(subscription?.status || '').trim().toLowerCase() === 'active';
        const periodEnd = parseDate(subscription?.next_billing_date || null);
        if (subActive && periodEnd && periodEnd > now) {
            const restoredPlan = resolveIndividualPlanFromPayload(subscription, env);
            if (!restoredPlan) {
                return {
                    matched: true,
                    userId: user.id,
                    plan: user.plan,
                    affectedPlan,
                    action: 'DISPUTE_RESTORED',
                    ignored: true,
                    notifyOps: true,
                    opsKind: 'DISPUTE_UNRECOGNIZED_PRODUCT',
                    subscriptionId: cleanSubId
                };
            }
            const paidThrough = user.planPeriodEnd && user.planPeriodEnd > now ? user.planPeriodEnd : null;
            const planPeriodEnd = latest(periodEnd, paidThrough);
            const restoredSeats = restoredPlan === 'TEAM' ? resolveTeamExtraSeatsFromAddons(subscription?.addons, env) : 0;
            await tx.user.update({
                where: { id: user.id },
                data: { plan: restoredPlan, planPeriodEnd, teamExtraSeats: restoredSeats, planRevokedThrough: null }
            });
            return {
                matched: true,
                userId: user.id,
                plan: restoredPlan,
                affectedPlan: restoredPlan,
                action: 'DISPUTE_RESTORED',
                ignored: false,
                notifyOps: false,
                subscriptionId: cleanSubId
            };
        }
        return {
            matched: true,
            userId: user.id,
            plan: user.plan,
            affectedPlan,
            action: 'DISPUTE_RESTORED',
            ignored: true,
            notifyOps: false,
            subscriptionId: cleanSubId
        };
    }

    // dispute.accepted, dispute.lost, dispute.expired
    const plan = await revokeNow();
    return {
        matched: true,
        userId: user.id,
        plan,
        affectedPlan,
        action: 'DISPUTE_CLOSED',
        ignored: openEnded,
        notifyOps: true,
        opsKind: 'DISPUTE_CLOSED',
        subscriptionId: cleanSubId,
        openEnded
    };
}
