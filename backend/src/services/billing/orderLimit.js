/**
 * A cap on what one online checkout may cost.
 *
 * Dodo refuses any checkout whose total is over a per-business limit (about $3,000 on our live
 * account) with a vague "product unavailable" error. Until that limit is raised, the app refuses
 * such orders itself, early, with a message that says what to do. Applies to Team and Organization.
 *
 * Set BILLING_MAX_ORDER_CENTS to the limit in cents (300000 = $3,000). Unset or 0 means no cap, so
 * removing the variable switches this off once Dodo raises the limit.
 */
import { ErrorCodes } from '../../utils/errorCodes.js';
import { billingError } from './dodoApi.js';

/** Team list prices in cents: the base plan and one extra person, per billing cycle. */
const TEAM_PRICES = Object.freeze({
    monthly: { base: 4900, person: 1000 },
    annual: { base: 46800, person: 9600 }
});

export function orderLimitCents(env = process.env) {
    const n = Number(env.BILLING_MAX_ORDER_CENTS);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

/** What a Team plan with this many extra people costs per billing period, in cents. */
export function teamRecurringCents(cycle, extraSeats = 0) {
    const prices = TEAM_PRICES[cycle] || TEAM_PRICES.monthly;
    return prices.base + prices.person * Math.max(0, Number(extraSeats) || 0);
}

/** Refuses with 422 when `totalCents` is over the cap. */
export function assertWithinOrderLimit(totalCents, env = process.env) {
    const limit = orderLimitCents(env);
    if (limit === null || totalCents <= limit) return;
    const dollars = `$${(limit / 100).toLocaleString('en-US')}`;
    // Its own code, so a page can offer "Request a quote" for this refusal and not for others.
    throw billingError(
        `Online checkout is limited to ${dollars} per order for now, and this plan is over it. Choose monthly billing or fewer people, or request a quote and we will set it up for you.`,
        422,
        ErrorCodes.BILLING_ORDER_OVER_LIMIT
    );
}
