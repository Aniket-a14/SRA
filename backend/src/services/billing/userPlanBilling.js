/**
 * Individual (per-user) Team subscription state, driven by Dodo Payments subscription, refund,
 * and dispute webhooks.
 *
 * Organization checkouts are handled by dodoWebhookService against OrganizationBilling. A buyer
 * who is not buying for an organization is matched to a user account here: first by the user id
 * the checkout session carries (metadata.userId), then by the subscription id stored on an
 * earlier event, then by the checkout email. Accounts scheduled for deletion never match.
 *
 * Only the product decides that a payload is Team: a static Dodo payment link lets the payer set
 * any metadata, so metadata never makes a payload Team and never sets the period length.
 *
 * What each event does to User.plan / planPeriodEnd:
 *   active, renewed      TEAM until the later of next_billing_date (required on every Dodo
 *                        subscription) and any end already on the account, provided the live
 *                        subscription read from Dodo is currently active. An event whose period
 *                        has already ended grants nothing (a late retry after expiry), and one
 *                        with no readable period grants nothing and is reported to ops.
 *   on hold              no change: the paid period simply runs out
 *   cancelled            scheduled (cancel_at_next_billing_date true): no change while a paid
 *                        period is still running, otherwise PERSONAL. Immediate (false, as when
 *                        ops cancel and refund): PERSONAL now.
 *   expired              no change while a paid period is still running, and stop tracking the
 *                        subscription; otherwise PERSONAL
 *   payment.*            ignored here: a payment carries no period, and the subscription event
 *                        sent with it does the work
 *   refund.succeeded     full refund (is_partial false): PERSONAL now, keep planSubscriptionId
 *                        so ops can cancel in Dodo. Partial refund: keep Team, notify ops.
 *   refund.failed        keep Team, notify ops.
 *   dispute.opened/challenged  PERSONAL now, keep planSubscriptionId, notify ops.
 *   dispute.won/cancelled      restore TEAM until next_billing_date only if the subscription read
 *                              from Dodo is active and next_billing_date is in the future.
 *   dispute.accepted/lost/expired  stay revoked, notify ops.
 *
 * An account that is TEAM with no end date was granted Team by ops. Webhook events never
 * give an open end date and never take such a grant away.
 *
 * The account tracks one subscription (planSubscriptionId). A paid event for another
 * subscription takes over tracking only when nothing tracked is still paid; otherwise it is a
 * duplicate purchase: the account is left as it is and ops are told both subscription ids.
 * Cancelled, expired, refund and dispute events act only on the tracked one.
 */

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
 * True only when the payload names a Team product. Metadata is ignored on purpose: the payer can
 * set it on a static payment link.
 */
export function isIndividualTeamPayload(data = {}, env = process.env) {
    const teamIds = [env.DODO_PRODUCT_TEAM_ID, env.DODO_PRODUCT_TEAM_ANNUAL_ID].map((id) => String(id || '').trim()).filter(Boolean);
    return payloadProductIds(data).some((id) => teamIds.includes(id));
}

function userTransition(eventType) {
    const type = String(eventType || '').trim().toLowerCase();
    if (type === 'subscription.active' || type === 'subscription.renewed') return 'GRANT';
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

const USER_SELECT = { id: true, plan: true, planPeriodEnd: true, planSubscriptionId: true, deletedAt: true };

async function liveUser(tx, where) {
    const user = await tx.user.findUnique({ where, select: USER_SELECT });
    return user && !user.deletedAt ? user : null;
}

/**
 * @returns {Promise<null | { matched: boolean, userId?: string, plan?: string, action: string, stale?: boolean, missingPeriod?: boolean,
 *   duplicateSubscription?: boolean, subscriptionId?: string, trackedSubscriptionId?: string,
 *   inactiveSubscription?: boolean, subscriptionStatus?: string | null }>}
 *   null when the event is not about an individual Team subscription.
 */
export async function applyUserPlanEvent(tx, { eventType, data = {}, metadata = {}, now = new Date(), verifiedSubscriptionStatus } = {}) {
    if (!isIndividualTeamPayload(data)) return null;
    const action = userTransition(eventType);
    if (!action) return null;

    const subscriptionId = String(data.subscription_id || data.subscriptionId || '').trim() || null;
    const email = String(data.customer?.email || metadata.email || '').trim().toLowerCase();
    const metadataUserId = String(metadata.userId || metadata.user_id || '').trim();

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

    const periodEnd = parseDate(data.next_billing_date || data.current_period_end || null);
    const paidThrough = user.planPeriodEnd && user.planPeriodEnd > now ? user.planPeriodEnd : null;

    let update = null;
    const openEnded = user.plan === 'TEAM' && !user.planPeriodEnd;

    if (action === 'GRANT') {
        if (verifiedSubscriptionStatus !== undefined && String(verifiedSubscriptionStatus || '').trim().toLowerCase() !== 'active') {
            // Out-of-order guard: Dodo does not guarantee delivery order, so a retried
            // subscription.active/renewed after an immediate cancel must not re-grant Team.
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
        if (subscriptionId && user.planSubscriptionId && user.planSubscriptionId !== subscriptionId && (paidThrough || openEnded)) {
            // The tracked subscription is still paid (or ops granted Team): this is a second one. Change nothing. Its
            // period is not added to the account either: cancel and expiry events for an
            // untracked subscription are ignored, so a refunded duplicate could never take that
            // time back. Ops are told both ids and settle it by hand.
            return {
                matched: true, userId: user.id, plan: user.plan, action,
                duplicateSubscription: true, subscriptionId, trackedSubscriptionId: user.planSubscriptionId
            };
        }
        const planPeriodEnd = openEnded ? null : latest(periodEnd, paidThrough);
        update = { plan: 'TEAM', planPeriodEnd };
        if (subscriptionId && user.planSubscriptionId !== subscriptionId) {
            // planSubscriptionId is unique. If another account holds this subscription (an
            // earlier event was matched to it by email), the checkout's account wins, and the
            // old holder loses the Team this subscription was paying for. One payment never
            // funds two accounts; Team granted by ops (no end date) is left alone.
            const holder = await tx.user.findUnique({ where: { planSubscriptionId: subscriptionId }, select: { id: true, plan: true, planPeriodEnd: true } });
            if (holder && holder.id !== user.id) {
                const holderOpsGrant = holder.plan === 'TEAM' && !holder.planPeriodEnd;
                await tx.user.update({
                    where: { id: holder.id },
                    data: holderOpsGrant ? { planSubscriptionId: null } : { planSubscriptionId: null, plan: 'PERSONAL', planPeriodEnd: null }
                });
            }
            update.planSubscriptionId = subscriptionId;
        }
    } else if (action === 'CANCEL' || action === 'EXPIRE') {
        // Only the subscription this account tracks can end its plan.
        if (!subscriptionId || subscriptionId !== user.planSubscriptionId) {
            return { matched: true, userId: user.id, plan: user.plan, action, stale: true };
        }
        // Dodo: a cancellation not scheduled for the period end revokes access now.
        const immediateCancel = action === 'CANCEL' && data.cancel_at_next_billing_date === false;
        if ((!paidThrough || immediateCancel) && !openEnded) {
            update = { plan: 'PERSONAL', planPeriodEnd: null };
            if (action === 'EXPIRE') update.planSubscriptionId = null;
        } else if (action === 'EXPIRE') {
            // Paid time is left, or ops granted Team without an end: keep Team, and stop tracking
            // the dead subscription so a live one can take over at its next event.
            update = { planSubscriptionId: null };
        }
    }

    if (update) {
        await tx.user.update({ where: { id: user.id }, data: update });
    }
    return { matched: true, userId: user.id, plan: update?.plan || user.plan, action };
}

/**
 * Applies a Dodo refund or dispute webhook to the user tracking `subscriptionId`.
 * Never touches ops grants (TEAM with null planPeriodEnd) or organizations.
 */
export async function applyUserRefundOrDisputeEvent(
    tx,
    { eventType, data = {}, subscriptionId = null, subscription = null, now = new Date() } = {}
) {
    const type = String(eventType || '').trim().toLowerCase();
    if (!isRefundOrDisputeEvent(type)) return null;

    const cleanSubId = String(subscriptionId || '').trim() || null;
    const user = cleanSubId ? await liveUser(tx, { planSubscriptionId: cleanSubId }) : null;
    if (!user) {
        return { matched: false, subscriptionId: cleanSubId, eventType: type };
    }

    const openEnded = user.plan === 'TEAM' && !user.planPeriodEnd;

    const revokeNow = async () => {
        if (openEnded) return user.plan;
        if (user.plan !== 'PERSONAL' || user.planPeriodEnd !== null) {
            // Keep planSubscriptionId so ops can cancel it in Dodo and later events still match.
            await tx.user.update({
                where: { id: user.id },
                data: { plan: 'PERSONAL', planPeriodEnd: null }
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
                action: 'DISPUTE_RESTORED',
                ignored: true,
                notifyOps: false,
                subscriptionId: cleanSubId
            };
        }
        const subActive = String(subscription?.status || '').trim().toLowerCase() === 'active';
        const periodEnd = parseDate(subscription?.next_billing_date || null);
        if (subActive && periodEnd && periodEnd > now) {
            const paidThrough = user.planPeriodEnd && user.planPeriodEnd > now ? user.planPeriodEnd : null;
            const planPeriodEnd = latest(periodEnd, paidThrough);
            await tx.user.update({
                where: { id: user.id },
                data: { plan: 'TEAM', planPeriodEnd }
            });
            return {
                matched: true,
                userId: user.id,
                plan: 'TEAM',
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
        action: 'DISPUTE_CLOSED',
        ignored: openEnded,
        notifyOps: true,
        opsKind: 'DISPUTE_CLOSED',
        subscriptionId: cleanSubId,
        openEnded
    };
}
