import logger from '../../config/logger.js';
import { ErrorCodes } from '../../utils/errorCodes.js';

const LIVE_API = 'https://live.dodopayments.com';
const TEST_API = 'https://test.dodopayments.com';
const REQUEST_TIMEOUT_MS = 15_000;

export function billingError(message, statusCode, code) {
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

export function isDodoApiConfigured(env = process.env) {
    return Boolean(String(env.DODO_PAYMENTS_API_KEY || '').trim());
}

export function frontendUrl(env = process.env) {
    return String(env.FRONTEND_URL || 'http://localhost:3001').trim().replace(/\/$/, '');
}

/**
 * Calls the Dodo Payments REST API with Bearer auth and a bounded timeout.
 * Never logs the API key, response body, or customer details.
 */
export async function dodoJsonRequest(
    path,
    {
        method = 'GET',
        body,
        env = process.env,
        fetchImpl = fetch,
        errorMessage = 'Billing provider request failed.',
        context = 'dodo request'
    } = {}
) {
    const apiKey = String(env.DODO_PAYMENTS_API_KEY || '').trim();
    if (!apiKey) {
        throw billingError('Billing is not configured.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    let response;
    try {
        response = await fetchImpl(`${resolveDodoApiBase(env)}${path}`, {
            method,
            headers: {
                Authorization: `Bearer ${apiKey}`,
                ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch (error) {
        logger.error({ msg: `${context} failed`, reason: error?.name || 'network' });
        throw billingError(errorMessage, 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }

    let payload;
    try {
        payload = await response.json();
    } catch {
        payload = null;
    }
    if (!response.ok || !payload || typeof payload !== 'object') {
        // Status only: the response body can echo customer details.
        logger.error({ msg: `${context} rejected`, status: response.status });
        throw billingError(errorMessage, 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }

    return payload;
}

/** Reads a payment from Dodo (`GET /payments/{payment_id}`). */
export async function getDodoPayment(paymentId, opts = {}) {
    const cleanId = String(paymentId || '').trim();
    if (!cleanId) {
        throw billingError('Payment id is required.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }
    return dodoJsonRequest(`/payments/${encodeURIComponent(cleanId)}`, {
        method: 'GET',
        context: 'dodo payment lookup',
        errorMessage: 'Failed to read payment from billing provider.',
        ...opts
    });
}

/** Reads a subscription from Dodo (`GET /subscriptions/{subscription_id}`). */
export async function getDodoSubscription(subscriptionId, opts = {}) {
    const cleanId = String(subscriptionId || '').trim();
    if (!cleanId) {
        throw billingError('Subscription id is required.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }
    return dodoJsonRequest(`/subscriptions/${encodeURIComponent(cleanId)}`, {
        method: 'GET',
        context: 'dodo subscription lookup',
        errorMessage: 'Failed to read subscription from billing provider.',
        ...opts
    });
}

/**
 * Changes plan or add-on quantities on an existing subscription via
 * `POST /subscriptions/{subscription_id}/change-plan`
 * (see Dodo docs: references/subscriptions.md#plan-changes and
 * developer-resources/subscription-upgrade-downgrade).
 * Note: `addons` replaces the entire add-on list; `{}` is returned on off-session settlement.
 */
export async function changeDodoSubscriptionPlan(subscriptionId, body, { errorMessage = 'Could not update your subscription.', ...opts } = {}) {
    const cleanId = String(subscriptionId || '').trim();
    if (!cleanId) {
        throw billingError('Subscription id is required.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }
    return dodoJsonRequest(`/subscriptions/${encodeURIComponent(cleanId)}/change-plan`, {
        method: 'POST',
        body,
        context: 'dodo subscription change-plan',
        errorMessage,
        ...opts
    });
}

/**
 * Previews a subscription plan change via
 * `POST /subscriptions/{subscription_id}/change-plan/preview`
 * (see Dodo docs: api-reference/subscriptions/preview-change-plan).
 */
export async function previewDodoSubscriptionPlanChange(subscriptionId, body, { errorMessage = 'Could not preview your plan change.', ...opts } = {}) {
    const cleanId = String(subscriptionId || '').trim();
    if (!cleanId) {
        throw billingError('Subscription id is required.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }
    return dodoJsonRequest(`/subscriptions/${encodeURIComponent(cleanId)}/change-plan/preview`, {
        method: 'POST',
        body,
        context: 'dodo subscription change-plan preview',
        errorMessage,
        ...opts
    });
}

/**
 * Previews a checkout session via `POST /checkouts/preview`
 * (see Dodo docs: api-reference/checkout-sessions/preview.md) to compute taxes and totals.
 */
export async function previewDodoCheckoutSession(body, { errorMessage = 'Could not preview checkout totals right now.', ...opts } = {}) {
    return dodoJsonRequest('/checkouts/preview', {
        method: 'POST',
        body,
        context: 'dodo checkout preview',
        errorMessage,
        ...opts
    });
}

/**
 * Creates a Customer Portal session (`POST /customers/{customer_id}/customer-portal/session`)
 * with `return_url` passed as a query parameter per Dodo's REST API.
 */
export async function createDodoCustomerPortalSession(customerId, { returnUrl, ...opts } = {}) {
    const cleanCustomerId = String(customerId || '').trim();
    if (!cleanCustomerId) {
        throw billingError('Billing portal is unavailable right now.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }
    const query = new URLSearchParams();
    if (returnUrl) query.set('return_url', returnUrl);
    const qs = query.toString();
    const path = `/customers/${encodeURIComponent(cleanCustomerId)}/customer-portal/session${qs ? `?${qs}` : ''}`;

    const payload = await dodoJsonRequest(path, {
        method: 'POST',
        context: 'dodo customer portal request',
        errorMessage: 'Billing portal is unavailable right now.',
        ...opts
    });

    if (typeof payload.link !== 'string' || !payload.link.trim()) {
        logger.error({ msg: 'dodo customer portal missing link' });
        throw billingError('Billing portal is unavailable right now.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }
    return { url: payload.link };
}
