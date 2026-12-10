/**
 * Starts Pro or Team subscription checkout sessions, upgrades Pro to Team, changes extra Team
 * seats, and opens the Dodo customer portal.
 *
 * The backend creates Dodo checkout sessions instead of linking to static payment pages, so each
 * session carries the signed-in user's id (userPlanBilling.applyUserPlanEvent).
 *
 * Environment:
 *   DODO_PAYMENTS_API_KEY         dodo_live_... or dodo_test_... (secret)
 *   DODO_PAYMENTS_ENVIRONMENT     optional "live" | "test"; otherwise read from the key prefix
 *   DODO_PRODUCT_PRO_ID           monthly Pro product
 *   DODO_PRODUCT_PRO_ANNUAL_ID    annual Pro product
 *   DODO_PRODUCT_TEAM_ID          monthly Team product
 *   DODO_PRODUCT_TEAM_ANNUAL_ID   annual Team product
 *   DODO_ADDON_TEAM_SEAT_ID       monthly extra Team seat add-on
 *   DODO_ADDON_TEAM_SEAT_ANNUAL_ID  annual extra Team seat add-on
 *   FRONTEND_URL                  where Dodo sends the buyer back to
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { ErrorCodes } from '../../utils/errorCodes.js';
import { assertWithinOrderLimit, teamRecurringCents } from './orderLimit.js';
import {
    MAX_EXTRA_SEATS,
    TEAM_BASE_SEATS,
    countTeamSeatsUsed,
    isTeamActive,
    isTeamPlanActive
} from '../planService.js';
import {
    billingError,
    changeDodoSubscriptionPlan,
    createDodoCustomerPortalSession,
    dodoJsonRequest,
    frontendUrl,
    getDodoSubscription,
    isDodoApiConfigured,
    previewDodoSubscriptionPlanChange,
    resolveDodoApiBase
} from './dodoApi.js';

export { resolveDodoApiBase };
export const TEAM_BILLING_CYCLES = ['monthly', 'annual'];
export const CHECKOUT_PLAN_TIERS = ['pro', 'team'];

export function proProductFor(cycle, env = process.env) {
    const id = cycle === 'annual' ? env.DODO_PRODUCT_PRO_ANNUAL_ID : env.DODO_PRODUCT_PRO_ID;
    return String(id || '').trim() || null;
}

export function teamProductFor(cycle, env = process.env) {
    const id = cycle === 'annual' ? env.DODO_PRODUCT_TEAM_ANNUAL_ID : env.DODO_PRODUCT_TEAM_ID;
    return String(id || '').trim() || null;
}

export function productFor(plan, cycle, env = process.env) {
    return plan === 'pro' ? proProductFor(cycle, env) : teamProductFor(cycle, env);
}

export function teamSeatAddonFor(cycle, env = process.env) {
    const id = cycle === 'annual' ? env.DODO_ADDON_TEAM_SEAT_ANNUAL_ID : env.DODO_ADDON_TEAM_SEAT_ID;
    return String(id || '').trim() || null;
}

export function isTeamCheckoutConfigured(cycle = 'monthly', env = process.env) {
    return Boolean(isDodoApiConfigured(env) && teamProductFor(cycle, env));
}

export function isCheckoutConfigured(plan = 'team', cycle = 'monthly', env = process.env) {
    return Boolean(isDodoApiConfigured(env) && productFor(plan, cycle, env));
}

function parseExtraSeats(raw, { required = false } = {}) {
    if (raw === undefined || raw === null) {
        if (required) {
            throw billingError(`Choose between 0 and ${MAX_EXTRA_SEATS} extra seats.`, 400, ErrorCodes.VALIDATION_FAILED);
        }
        return 0;
    }
    if (typeof raw === 'boolean' || (typeof raw === 'string' && raw.trim() === '')) {
        throw billingError(`Extra seats must be a whole number from 0 to ${MAX_EXTRA_SEATS}.`, 400, ErrorCodes.VALIDATION_FAILED);
    }
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > MAX_EXTRA_SEATS) {
        throw billingError(`Extra seats must be a whole number from 0 to ${MAX_EXTRA_SEATS}.`, 400, ErrorCodes.VALIDATION_FAILED);
    }
    return n;
}

/**
 * Starts a checkout session for Pro or Team (with optional extra seat add-ons for Team).
 *
 * @param {string} userId
 * @param {{ plan?: 'pro'|'team', cycle: 'monthly'|'annual', extraSeats?: number, env?: object, db?: object, fetchImpl?: typeof fetch, now?: Date }} opts
 * @returns {Promise<{ checkoutUrl: string, sessionId: string | null }>}
 */
export async function createTeamCheckout(
    userId,
    { plan = 'team', cycle, extraSeats = 0, env = process.env, db = prisma, fetchImpl = fetch, now = new Date() } = {}
) {
    const resolvedPlan = plan === undefined ? 'team' : plan;
    if (!CHECKOUT_PLAN_TIERS.includes(resolvedPlan)) {
        throw billingError('Choose the Pro or Team plan.', 400, ErrorCodes.VALIDATION_FAILED);
    }
    if (!TEAM_BILLING_CYCLES.includes(cycle)) {
        throw billingError('Choose monthly or annual billing.', 400, ErrorCodes.VALIDATION_FAILED);
    }
    const seats = parseExtraSeats(extraSeats);
    if (resolvedPlan === 'pro' && seats > 0) {
        throw billingError('Extra seats are only available on the Team plan.', 400, ErrorCodes.VALIDATION_FAILED);
    }
    if (!isCheckoutConfigured(resolvedPlan, cycle, env)) {
        const label = resolvedPlan === 'pro' ? 'Pro' : 'Team';
        throw billingError(`${label} checkout is not available yet.`, 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }
    if (resolvedPlan === 'team') assertWithinOrderLimit(teamRecurringCents(cycle, seats), env);
    const addonId = resolvedPlan === 'team' && seats > 0 ? teamSeatAddonFor(cycle, env) : null;
    if (resolvedPlan === 'team' && seats > 0 && !addonId) {
        throw billingError('Extra team seats are not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    const user = await db.user.findUnique({
        where: { id: userId },
        select: {
            id: true,
            email: true,
            name: true,
            plan: true,
            planPeriodEnd: true,
            planSubscriptionId: true,
            hasPersonalWorkspace: true,
            deletedAt: true
        }
    });
    if (!user || user.deletedAt) {
        // The session outlived its account: same answer as an expired sign-in.
        throw billingError('Please sign in again.', 401, ErrorCodes.UNAUTHORIZED);
    }
    if (user.hasPersonalWorkspace === false) {
        throw billingError('Organization accounts are billed through their organization.', 403, ErrorCodes.FORBIDDEN);
    }
    if (isTeamPlanActive(user, now)) {
        throw billingError('You are already on the Team plan.', 409, ErrorCodes.BILLING_ALREADY_ACTIVE);
    }
    if (isTeamActive(user, now)) {
        if (resolvedPlan === 'pro') {
            throw billingError('You are already on the Pro plan.', 409, ErrorCodes.BILLING_ALREADY_ACTIVE);
        }
        if (user.planSubscriptionId) {
            throw billingError('Upgrade your active Pro subscription to Team instead.', 409, ErrorCodes.BILLING_ALREADY_ACTIVE);
        }
        if (!user.planPeriodEnd) {
            throw billingError('Your Pro plan is managed by support. Contact support to switch to Team.', 409, ErrorCodes.BILLING_ALREADY_ACTIVE);
        }
    }

    const base = frontendUrl(env);
    // Dodo docs (references/checkout.md#checkout-session-options): product_cart[].addons
    // attaches recurring seat add-ons on the same subscription at checkout.
    const cartItem = {
        product_id: productFor(resolvedPlan, cycle, env),
        quantity: 1,
        ...(addonId ? { addons: [{ addon_id: addonId, quantity: seats }] } : {})
    };
    const body = {
        product_cart: [cartItem],
        customer: { email: user.email, ...(user.name ? { name: user.name } : {}) },
        // No query string of our own: Dodo appends ?subscription_id=...&status=... to this URL.
        // The plan goes in the path so Settings can name what was bought.
        return_url: `${base}/settings/upgrade/done/${resolvedPlan}`,
        cancel_url: `${base}/pricing`,
        // Dodo accepts string, number or boolean values only.
        metadata: { userId: user.id, planTier: resolvedPlan === 'pro' ? 'PRO' : 'TEAM', billingCycle: cycle }
    };

    const payload = await dodoJsonRequest('/checkouts', {
        method: 'POST',
        body,
        env,
        fetchImpl,
        errorMessage: 'Checkout is unavailable right now.',
        context: 'dodo checkout'
    });
    if (!payload?.checkout_url) {
        logger.error({ msg: 'dodo checkout missing url', plan: resolvedPlan, cycle });
        throw billingError('Checkout is unavailable right now.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }

    logger.info({ msg: 'dodo checkout created', plan: resolvedPlan, cycle, userId: user.id });
    return { checkoutUrl: payload.checkout_url, sessionId: payload.session_id || null };
}

const OPS_GRANT_MESSAGE = 'Your plan was set up by our team, so it cannot be changed here. Contact support to change it.';

/**
 * Reads the amount due now from a Change Plan Preview response
 * (api-reference/subscriptions/preview-change-plan: immediate_charge.summary). Returns null when
 * Dodo did not say, so the page can show an honest fallback instead of a made-up number.
 */
function immediateChargeFrom(payload) {
    const summary = payload?.immediate_charge?.summary || null;
    const amount = typeof summary?.total_amount === 'number'
        ? summary.total_amount
        : typeof summary?.settlement_amount === 'number'
            ? summary.settlement_amount
            : null;
    if (amount === null) return null;
    const currency = typeof summary?.currency === 'string' && summary.currency.trim()
        ? summary.currency.trim()
        : typeof summary?.settlement_currency === 'string' && summary.settlement_currency.trim()
            ? summary.settlement_currency.trim()
            : 'USD';
    return {
        amount,
        currency,
        tax: typeof summary?.tax === 'number' ? summary.tax : null,
        customerCredits: typeof summary?.customer_credits === 'number' ? summary.customer_credits : 0
    };
}

async function prepareProToTeamChange(
    userId,
    { extraSeats = 0, env = process.env, db = prisma, fetchImpl = fetch, now = new Date() } = {}
) {
    const seats = parseExtraSeats(extraSeats);
    if (!isDodoApiConfigured(env)) {
        throw billingError('Team upgrade is not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    const user = await db.user.findUnique({
        where: { id: userId },
        select: { id: true, plan: true, planPeriodEnd: true, planSubscriptionId: true, hasPersonalWorkspace: true, deletedAt: true }
    });
    if (!user || user.deletedAt) {
        throw billingError('Please sign in again.', 401, ErrorCodes.UNAUTHORIZED);
    }
    if (user.hasPersonalWorkspace === false) {
        throw billingError('Organization accounts are billed through their organization.', 403, ErrorCodes.FORBIDDEN);
    }
    if (isTeamPlanActive(user, now)) {
        throw billingError('You are already on the Team plan.', 409, ErrorCodes.BILLING_ALREADY_ACTIVE);
    }
    if (user.plan !== 'PRO' || !isTeamActive(user, now)) {
        throw billingError('An active Pro plan is required to upgrade to Team.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }
    if (!user.planPeriodEnd) {
        // Ops grant: no end date, and webhooks never change it, so a Dodo charge would buy nothing.
        throw billingError(OPS_GRANT_MESSAGE, 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }
    if (!user.planSubscriptionId) {
        throw billingError('No Pro subscription is linked to this account.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }

    const subscription = await getDodoSubscription(user.planSubscriptionId, {
        env,
        fetchImpl,
        errorMessage: 'Could not read your subscription right now.'
    });
    if (String(subscription?.status || '').trim().toLowerCase() !== 'active') {
        throw billingError('Your Pro subscription must be active to upgrade to Team.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }

    const productId = String(subscription?.product_id || '').trim();
    const monthlyProId = proProductFor('monthly', env);
    const annualProId = proProductFor('annual', env);
    let cycle = null;
    if (productId && productId === annualProId) cycle = 'annual';
    else if (productId && productId === monthlyProId) cycle = 'monthly';
    if (!cycle) {
        throw billingError('Your current subscription is not an eligible Pro plan.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }

    assertWithinOrderLimit(teamRecurringCents(cycle, seats), env);
    const teamProductId = teamProductFor(cycle, env);
    if (!teamProductId) {
        throw billingError('Team upgrade is not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }
    const addonId = seats > 0 ? teamSeatAddonFor(cycle, env) : null;
    if (seats > 0 && !addonId) {
        throw billingError('Extra team seats are not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    // Dodo docs (developer-resources/subscription-upgrade-downgrade#prorated_immediately_keep_cycle):
    // charges the prorated price difference for the rest of the current cycle while keeping next_billing_date.
    const changeBody = {
        product_id: teamProductId,
        quantity: 1,
        proration_billing_mode: 'prorated_immediately_keep_cycle',
        effective_at: 'immediately',
        on_payment_failure: 'prevent_change',
        addons: addonId ? [{ addon_id: addonId, quantity: seats }] : []
    };

    return { user, subscription, cycle, seats, changeBody };
}

/**
 * Previews a Pro-to-Team upgrade via Dodo's Change Plan Preview API
 * (`POST /subscriptions/{id}/change-plan/preview`, api-reference/subscriptions/preview-change-plan).
 * Billing cycle always follows the existing Pro subscription; any client-sent cycle is ignored.
 *
 * @param {string} userId
 * @param {{ extraSeats?: number, env?: object, db?: object, fetchImpl?: typeof fetch, now?: Date }} opts
 */
export async function previewProToTeamUpgrade(
    userId,
    { extraSeats = 0, env = process.env, db = prisma, fetchImpl = fetch, now = new Date() } = {}
) {
    const { user, subscription, cycle, seats, changeBody } = await prepareProToTeamChange(userId, {
        extraSeats, env, db, fetchImpl, now
    });

    const payload = await previewDodoSubscriptionPlanChange(user.planSubscriptionId, changeBody, {
        env,
        fetchImpl,
        errorMessage: 'Could not preview your upgrade right now.'
    });

    return {
        cycle,
        extraSeats: seats,
        seatLimit: TEAM_BASE_SEATS + seats,
        immediateCharge: immediateChargeFrom(payload),
        nextBillingDate: payload?.new_plan?.next_billing_date || subscription?.next_billing_date || null
    };
}

/**
 * Upgrades an active Pro subscriber to Team via Dodo's Change Plan API
 * (`POST /subscriptions/{id}/change-plan`). Reads the subscription from Dodo first so the Team
 * product and add-on always match the subscriber's existing billing cycle (any client-sent cycle is
 * ignored), and uses `prorated_immediately_keep_cycle` with `effective_at: 'immediately'`.
 *
 * @param {string} userId
 * @param {{ extraSeats?: number, env?: object, db?: object, fetchImpl?: typeof fetch, now?: Date }} opts
 */
export async function upgradeProToTeam(
    userId,
    { extraSeats = 0, env = process.env, db = prisma, fetchImpl = fetch, now = new Date() } = {}
) {
    const { user, cycle, seats, changeBody } = await prepareProToTeamChange(userId, {
        extraSeats, env, db, fetchImpl, now
    });

    const payload = await changeDodoSubscriptionPlan(user.planSubscriptionId, changeBody, {
        env,
        fetchImpl,
        errorMessage: 'Could not upgrade to Team right now.'
    });

    const paymentLink = typeof payload?.payment_link === 'string' && payload.payment_link.trim()
        ? payload.payment_link.trim()
        : null;

    logger.info({ msg: 'dodo pro to team upgrade requested', cycle, userId: user.id });
    return {
        upgraded: !paymentLink,
        cycle,
        extraSeats: seats,
        paymentLink
    };
}

async function prepareTeamSeatChange(
    userId,
    { extraSeats, env = process.env, db = prisma, fetchImpl = fetch, now = new Date() } = {}
) {
    const seats = parseExtraSeats(extraSeats, { required: true });
    if (!isDodoApiConfigured(env)) {
        throw billingError('Seat management is not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    const user = await db.user.findUnique({
        where: { id: userId },
        select: { id: true, plan: true, planPeriodEnd: true, planSubscriptionId: true, teamExtraSeats: true, deletedAt: true }
    });
    if (!user || user.deletedAt) {
        throw billingError('Please sign in again.', 401, ErrorCodes.UNAUTHORIZED);
    }
    if (!isTeamPlanActive(user, now)) {
        throw billingError('An active Team plan is required to change seats.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }
    if (!user.planPeriodEnd) {
        throw billingError(OPS_GRANT_MESSAGE, 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }
    if (!user.planSubscriptionId) {
        throw billingError('No Team subscription is linked to this account.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }

    const seatsUsed = await countTeamSeatsUsed(user.id, { db });
    const newLimit = TEAM_BASE_SEATS + seats;
    if (newLimit < seatsUsed) {
        const removeCount = seatsUsed - newLimit;
        throw billingError(
            `You are using ${seatsUsed} seats. Remove ${removeCount} ${removeCount === 1 ? 'person' : 'people'} from your teams before lowering to ${newLimit} seats.`,
            409,
            ErrorCodes.VALIDATION_FAILED
        );
    }

    const subscription = await getDodoSubscription(user.planSubscriptionId, {
        env,
        fetchImpl,
        errorMessage: 'Could not read your subscription right now.'
    });
    if (String(subscription?.status || '').trim().toLowerCase() !== 'active') {
        throw billingError('Your subscription must be active to change seats.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }

    const productId = String(subscription?.product_id || '').trim();
    const monthlyTeamId = teamProductFor('monthly', env);
    const annualTeamId = teamProductFor('annual', env);
    let cycle = null;
    if (productId && productId === annualTeamId) cycle = 'annual';
    else if (productId && productId === monthlyTeamId) cycle = 'monthly';
    if (!cycle) {
        throw billingError('Your current subscription does not support Team seat changes.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }

    // Only growing is refused: a plan already over the cap (set up by hand) can still shrink.
    if (seats > Number(user.teamExtraSeats || 0)) assertWithinOrderLimit(teamRecurringCents(cycle, seats), env);

    const addonId = seats > 0 ? teamSeatAddonFor(cycle, env) : null;
    if (seats > 0 && !addonId) {
        throw billingError('Extra team seats are not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    // Dodo docs (developer-resources/subscription-upgrade-downgrade#prorated_immediately_keep_cycle):
    // the billing date stays the same and only the prorated seat difference is charged or credited.
    // features/subscription#changing-plans-with-add-ons: addons replaces the list, so [] removes
    // any existing add-ons when extraSeats is 0.
    const changeBody = {
        product_id: productId,
        quantity: 1,
        proration_billing_mode: 'prorated_immediately_keep_cycle',
        effective_at: 'immediately',
        on_payment_failure: 'prevent_change',
        addons: addonId ? [{ addon_id: addonId, quantity: seats }] : []
    };

    return { user, subscription, cycle, seats, seatLimit: newLimit, changeBody };
}

/**
 * Previews an extra-seat change via Dodo's Change Plan Preview API so the page can show what is
 * due today before anything is charged. Runs every check the real change runs.
 *
 * @param {string} userId
 * @param {{ extraSeats: number, env?: object, db?: object, fetchImpl?: typeof fetch, now?: Date }} opts
 */
export async function previewTeamExtraSeats(
    userId,
    { extraSeats, env = process.env, db = prisma, fetchImpl = fetch, now = new Date() } = {}
) {
    const { user, subscription, cycle, seats, seatLimit, changeBody } = await prepareTeamSeatChange(userId, {
        extraSeats, env, db, fetchImpl, now
    });

    const payload = await previewDodoSubscriptionPlanChange(user.planSubscriptionId, changeBody, {
        env,
        fetchImpl,
        errorMessage: 'Could not preview your seat change right now.'
    });

    return {
        cycle,
        extraSeats: seats,
        seatLimit,
        immediateCharge: immediateChargeFrom(payload),
        nextBillingDate: payload?.new_plan?.next_billing_date || subscription?.next_billing_date || null
    };
}

/**
 * Changes the extra-seat add-on quantity on an active Team subscription via
 * `POST /subscriptions/{id}/change-plan`. Refuses lowering below the number of seats currently
 * used across the buyer's non-org teams, and refuses ops-granted plans.
 *
 * @param {string} userId
 * @param {{ extraSeats: number, env?: object, db?: object, fetchImpl?: typeof fetch, now?: Date }} opts
 */
export async function changeTeamExtraSeats(
    userId,
    { extraSeats, env = process.env, db = prisma, fetchImpl = fetch, now = new Date() } = {}
) {
    const { user, seats, seatLimit, changeBody } = await prepareTeamSeatChange(userId, {
        extraSeats, env, db, fetchImpl, now
    });

    const payload = await changeDodoSubscriptionPlan(user.planSubscriptionId, changeBody, {
        env,
        fetchImpl,
        errorMessage: 'Could not update Team seats right now.'
    });

    logger.info({ msg: 'dodo team seats change requested', extraSeats: seats, userId: user.id });
    return {
        extraSeats: seats,
        seatLimit,
        paymentLink: typeof payload?.payment_link === 'string' && payload.payment_link.trim() ? payload.payment_link : null
    };
}

/**
 * Opens a Dodo customer portal session for the signed-in user's tracked subscription.
 * The subscription is read from Dodo to look up its customer id; the portal link is returned
 * directly and never logged.
 *
 * @param {string} userId
 * @param {{ env?: object, db?: object, fetchImpl?: typeof fetch }} opts
 * @returns {Promise<{ url: string }>}
 */
export async function createBillingPortal(userId, { env = process.env, db = prisma, fetchImpl = fetch } = {}) {
    if (!isDodoApiConfigured(env)) {
        throw billingError('Billing portal is not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    const user = await db.user.findUnique({
        where: { id: userId },
        select: { id: true, planSubscriptionId: true, deletedAt: true }
    });
    if (!user || user.deletedAt) {
        throw billingError('Please sign in again.', 401, ErrorCodes.UNAUTHORIZED);
    }
    if (!user.planSubscriptionId) {
        throw billingError('No subscription is linked to this account.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }

    const subscription = await getDodoSubscription(user.planSubscriptionId, {
        env,
        fetchImpl,
        errorMessage: 'Billing portal is unavailable right now.'
    });
    const customerId = String(subscription?.customer?.customer_id || '').trim();
    if (!customerId) {
        logger.error({ msg: 'dodo subscription missing customer id', userId: user.id });
        throw billingError('Billing portal is unavailable right now.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }

    const { url } = await createDodoCustomerPortalSession(customerId, {
        returnUrl: `${frontendUrl(env)}/settings`,
        env,
        fetchImpl,
        errorMessage: 'Billing portal is unavailable right now.'
    });

    logger.info({ msg: 'dodo billing portal created', userId: user.id });
    return { url };
}
