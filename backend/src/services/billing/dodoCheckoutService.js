/**
 * Starts a Team subscription checkout with Dodo Payments.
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

const LIVE_API = 'https://live.dodopayments.com';
const TEST_API = 'https://test.dodopayments.com';
const REQUEST_TIMEOUT_MS = 15_000;
export const TEAM_BILLING_CYCLES = ['monthly', 'annual'];

function billingError(message, statusCode, code) {
    const err = new Error(message);
    err.statusCode = statusCode;
    err.code = code;
    // Lets the error middleware pass the BILL_* code and this message through at 5xx too.
    err.exposeToClient = true;
    return err;
}

/** Live unless told otherwise or the key is a test key, so a missing setting never sends live buyers to test. */
export function resolveDodoApiBase(env = process.env) {
    const explicit = String(env.DODO_PAYMENTS_ENVIRONMENT || '').trim().toLowerCase();
    if (explicit === 'test') return TEST_API;
    if (explicit === 'live') return LIVE_API;
    return String(env.DODO_PAYMENTS_API_KEY || '').trim().startsWith('dodo_test_') ? TEST_API : LIVE_API;
}

export function teamProductFor(cycle, env = process.env) {
    const id = cycle === 'annual' ? env.DODO_PRODUCT_TEAM_ANNUAL_ID : env.DODO_PRODUCT_TEAM_ID;
    return String(id || '').trim() || null;
}

export function isTeamCheckoutConfigured(cycle = 'monthly', env = process.env) {
    return Boolean(String(env.DODO_PAYMENTS_API_KEY || '').trim() && teamProductFor(cycle, env));
}

function frontendUrl(env) {
    return String(env.FRONTEND_URL || 'http://localhost:3001').trim().replace(/\/$/, '');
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

    let response;
    try {
        response = await fetchImpl(`${resolveDodoApiBase(env)}/checkouts`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${String(env.DODO_PAYMENTS_API_KEY).trim()}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch (error) {
        logger.error({ msg: 'dodo checkout request failed', cycle, reason: error?.name || 'network' });
        throw billingError('Checkout is unavailable right now.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }

    let payload;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }
    if (!response.ok || !payload?.checkout_url) {
        // Status only: the response body can echo customer details.
        logger.error({ msg: 'dodo checkout rejected', cycle, status: response.status });
        throw billingError('Checkout is unavailable right now.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }

    logger.info({ msg: 'dodo checkout created', cycle, userId: user.id });
    return { checkoutUrl: payload.checkout_url, sessionId: payload.session_id || null };
}
