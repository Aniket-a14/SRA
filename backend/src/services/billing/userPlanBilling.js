/**
 * Individual (per-user) Team subscription state, driven by Dodo Payments subscription webhooks.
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
 *                        subscription) and any end already on the account. An event whose period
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
 *
 * An account that is TEAM with no end date was granted Team by ops. Subscription events never
 * give an open end date and never take such a grant away.
 *
 * The account tracks one subscription (planSubscriptionId). A paid event for another
 * subscription takes over tracking only when nothing tracked is still paid; otherwise it is a
 * duplicate purchase: the account is left as it is and ops are told both subscription ids.
 * Cancelled and expired act only on the tracked one.
 */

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

const USER_SELECT = { id: true, plan: true, planPeriodEnd: true, planSubscriptionId: true, deletedAt: true };

async function liveUser(tx, where) {
    const user = await tx.user.findUnique({ where, select: USER_SELECT });
    return user && !user.deletedAt ? user : null;
}

/**
 * @returns {Promise<null | { matched: boolean, userId?: string, plan?: string, action: string, stale?: boolean, missingPeriod?: boolean,
 *   duplicateSubscription?: boolean, subscriptionId?: string, trackedSubscriptionId?: string }>}
 *   null when the event is not about an individual Team subscription.
 */
export async function applyUserPlanEvent(tx, { eventType, data = {}, metadata = {}, now = new Date() }) {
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
    if (!user) return { matched: false, action };

    const periodEndRaw = data.next_billing_date || data.current_period_end || null;
    const periodEnd = periodEndRaw && !Number.isNaN(Date.parse(periodEndRaw)) ? new Date(periodEndRaw) : null;
    const paidThrough = user.planPeriodEnd && user.planPeriodEnd > now ? user.planPeriodEnd : null;

    let update = null;
    const openEnded = user.plan === 'TEAM' && !user.planPeriodEnd;

    if (action === 'GRANT') {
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
