/**
 * Starts a Team subscription checkout or customer billing portal session with Dodo Payments.
 *
 * The backend creates a Dodo checkout session instead of linking to a static payment page, so the
 * session carries the signed-in user's id. The webhook then finds the buyer by that id
 * (userPlanBilling.applyUserPlanEvent) even when they pay with a different email.
 *
 * Environment:
 *   DODO_PAYMENTS_API_KEY        dodo_live_... or dodo_test_... (secret)
 *   DODO_PAYMENTS_ENVIRONMENT    optional "live" | "test"; otherwise read from the key prefix
 *   DODO_PRODUCT_TEAM_ID         monthly Team product
 *   DODO_PRODUCT_TEAM_ANNUAL_ID  annual Team product
 *   FRONTEND_URL                 where Dodo sends the buyer back to
 *
 * Team is a per-user plan: one checkout covers the signed-in buyer, so the quantity is always 1.
 */
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { ErrorCodes } from '../../utils/errorCodes.js';
import { isTeamActive } from '../planService.js';
import {
    billingError,
    createDodoCustomerPortalSession,
    dodoJsonRequest,
    frontendUrl,
    getDodoSubscription,
    isDodoApiConfigured,
    resolveDodoApiBase
} from './dodoApi.js';

export { resolveDodoApiBase };
export const TEAM_BILLING_CYCLES = ['monthly', 'annual'];

export function teamProductFor(cycle, env = process.env) {
    const id = cycle === 'annual' ? env.DODO_PRODUCT_TEAM_ANNUAL_ID : env.DODO_PRODUCT_TEAM_ID;
    return String(id || '').trim() || null;
}

export function isTeamCheckoutConfigured(cycle = 'monthly', env = process.env) {
    return Boolean(isDodoApiConfigured(env) && teamProductFor(cycle, env));
}

/**
 * @param {string} userId
 * @param {{ cycle: 'monthly'|'annual', env?: object, db?: object, fetchImpl?: typeof fetch, now?: Date }} opts
 * @returns {Promise<{ checkoutUrl: string, sessionId: string }>}
 */
export async function createTeamCheckout(userId, { cycle, env = process.env, db = prisma, fetchImpl = fetch, now = new Date() } = {}) {
    if (!TEAM_BILLING_CYCLES.includes(cycle)) {
        throw billingError('Choose monthly or annual billing.', 400, ErrorCodes.VALIDATION_FAILED);
    }
    if (!isTeamCheckoutConfigured(cycle, env)) {
        throw billingError('Team checkout is not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    const user = await db.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, name: true, plan: true, planPeriodEnd: true, deletedAt: true }
    });
    if (!user || user.deletedAt) {
        // The session outlived its account: same answer as an expired sign-in.
        throw billingError('Please sign in again.', 401, ErrorCodes.UNAUTHORIZED);
    }
    // Paying twice for the same plan is never what the buyer meant, and Team granted by ops
    // (no end date) must not be sold again.
    if (isTeamActive(user, now)) {
        throw billingError('You are already on the Team plan.', 409, ErrorCodes.BILLING_ALREADY_ACTIVE);
    }

    const base = frontendUrl(env);
    const body = {
        product_cart: [{ product_id: teamProductFor(cycle, env), quantity: 1 }],
        customer: { email: user.email, ...(user.name ? { name: user.name } : {}) },
        // No query string of our own: Dodo appends ?subscription_id=…&status=… to this URL.
        return_url: `${base}/settings/upgrade/done`,
        cancel_url: `${base}/pricing`,
        // Dodo accepts string, number or boolean values only.
        metadata: { userId: user.id, planTier: 'TEAM', billingCycle: cycle }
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
        logger.error({ msg: 'dodo checkout missing url', cycle });
        throw billingError('Checkout is unavailable right now.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }

    logger.info({ msg: 'dodo checkout created', cycle, userId: user.id });
    return { checkoutUrl: payload.checkout_url, sessionId: payload.session_id || null };
}

/**
 * Opens a Dodo customer portal session for the signed-in user's tracked Team subscription.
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
        throw billingError('No Team subscription is linked to this account.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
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
