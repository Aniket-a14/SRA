/**
 * Individual (per-user) Team subscription state, driven by Dodo Payments webhooks.
 *
 * Organization checkouts are handled by dodoWebhookService against OrganizationBilling. A buyer
 * who is not buying for an organization is matched to a user account here: first by the
 * subscription id stored on an earlier event, then by the checkout email.
 *
 * What each event does to User.plan / planPeriodEnd:
 *   active, renewed, payment succeeded  TEAM until the end of the paid period
 *   on hold, payment failed             no change: the paid period simply runs out
 *   cancelled                           no change while the paid period is still running,
 *                                       otherwise back to PERSONAL
 *   expired                             PERSONAL now
 */

const TEAM_PLAN_TIERS = new Set(['TEAM']);

/** True only when the payload names the Team product, never by default. */
export function isIndividualTeamPayload(data = {}, metadata = {}, env = process.env) {
    const rawTier = String(metadata.planTier || metadata.plan_tier || '').trim().toUpperCase();
    if (rawTier) return TEAM_PLAN_TIERS.has(rawTier);
    const productId = String(data.product_id || data.productId || '').trim();
    return Boolean(productId) && [env.DODO_PRODUCT_TEAM_ID, env.DODO_PRODUCT_TEAM_ANNUAL_ID]
        .filter(Boolean)
        .includes(productId);
}

function userTransition(eventType) {
    const type = String(eventType || '').trim().toLowerCase();
    if (type === 'subscription.active' || type === 'payment.succeeded' || type === 'subscription.renewed') return 'GRANT';
    if (type === 'subscription.cancelled') return 'CANCEL';
    if (type === 'subscription.expired') return 'EXPIRE';
    if (type === 'subscription.on_hold' || type === 'payment.failed') return 'HOLD';
    return null;
}

/**
 * @returns {Promise<null | { matched: boolean, userId?: string, plan?: string, action: string }>}
 *   null when the event is not about an individual Team subscription.
 */
export async function applyUserPlanEvent(tx, { eventType, data = {}, metadata = {}, now = new Date() }) {
    if (!isIndividualTeamPayload(data, metadata)) return null;
    const action = userTransition(eventType);
    if (!action) return null;

    const subscriptionId = String(data.subscription_id || data.subscriptionId || '').trim() || null;
    const email = String(data.customer?.email || metadata.email || '').trim().toLowerCase();

    let user = null;
    if (subscriptionId) {
        user = await tx.user.findUnique({
            where: { planSubscriptionId: subscriptionId },
            select: { id: true, plan: true, planPeriodEnd: true, planSubscriptionId: true }
        });
    }
    if (!user && email) {
        user = await tx.user.findUnique({
            where: { email },
            select: { id: true, plan: true, planPeriodEnd: true, planSubscriptionId: true, deletedAt: true }
        });
        if (user?.deletedAt) user = null;
    }
    if (!user) return { matched: false, action };

    const periodEndRaw = data.next_billing_date || data.current_period_end || null;
    const periodEnd = periodEndRaw && !Number.isNaN(Date.parse(periodEndRaw)) ? new Date(periodEndRaw) : null;
    const paidThrough = user.planPeriodEnd && user.planPeriodEnd > now ? user.planPeriodEnd : null;

    let update = null;
    if (action === 'GRANT') {
        update = { plan: 'TEAM', planPeriodEnd: periodEnd || paidThrough };
        // Another account already holds this subscription id (the buyer changed accounts):
        // keep the grant, leave the unique column alone.
        if (subscriptionId && (!user.planSubscriptionId || user.planSubscriptionId === subscriptionId)) {
            update.planSubscriptionId = subscriptionId;
        }
    } else if (action === 'CANCEL') {
        update = paidThrough ? null : { plan: 'PERSONAL', planPeriodEnd: null };
    } else if (action === 'EXPIRE') {
        update = { plan: 'PERSONAL', planPeriodEnd: null };
    }

    if (update) {
        await tx.user.update({ where: { id: user.id }, data: update });
    }
    return { matched: true, userId: user.id, plan: update?.plan || user.plan, action };
}
