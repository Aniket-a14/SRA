/**
 * Self-serve Organization checkout, Dodo checkout preview (subtotal & tax), post-purchase
 * seat/server plan changes (preview + confirm), and Organization billing portal sessions.
 *
 * Checkout sessions are always created server-side with a single-use, time-limited token stored
 * hashed on `OrganizationCheckoutToken`, so static payment links or forged metadata cannot
 * activate an organization via webhook.
 */
import crypto from 'node:crypto';
import prisma from '../../config/prisma.js';
import logger from '../../config/logger.js';
import { ErrorCodes } from '../../utils/errorCodes.js';
import { assertOrgAccess } from '../../utils/ownership.js';
import {
    billingError,
    changeDodoSubscriptionPlan,
    createDodoCustomerPortalSession,
    dodoJsonRequest,
    frontendUrl,
    getDodoSubscription,
    isDodoApiConfigured,
    previewDodoCheckoutSession,
    previewDodoSubscriptionPlanChange
} from './dodoApi.js';
import {
    buildOrgInvoice,
    normalizeOrgRegion,
    ORG_SERVER_SETUP_CENTS,
    parseOrgSeats,
    extraOrgPeople,
    ORG_INCLUDED_PEOPLE
} from './orgPricing.js';
import { assertWithinOrderLimit } from './orderLimit.js';

const CHECKOUT_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
// Checkouts one organization may start in an hour. Each one stores a row, so this bounds the table
// as well as stopping a runaway client; a person comparing prices never gets near it.
const MAX_CHECKOUTS_PER_HOUR = 10;
// One checkout link is open per organization at a time. Starting the same plan again hands back the
// same link, so paying twice for one purchase is not something the buttons can lead to.
const OPEN_CHECKOUT_WINDOW_MS = 30 * 60 * 1000;
// A checkout that has been reserved but has no address yet (Dodo is still making it) blocks others
// only briefly, so a crash in between cannot lock an organization out for half an hour.
const RESERVATION_WINDOW_MS = 2 * 60 * 1000;
const OPS_MANAGED_ORG_MESSAGE = "This organization's plan was set up by our team, so it cannot be changed here. Contact support to change it.";

const SERVER_ADDON_ENV_KEYS = Object.freeze({
    US: { monthly: 'DODO_ADDON_ORG_SERVER_US_ID', annual: 'DODO_ADDON_ORG_SERVER_US_ANNUAL_ID' },
    INDIA: { monthly: 'DODO_ADDON_ORG_SERVER_IN_ID', annual: 'DODO_ADDON_ORG_SERVER_IN_ANNUAL_ID' },
    EU: { monthly: 'DODO_ADDON_ORG_SERVER_EU_ID', annual: 'DODO_ADDON_ORG_SERVER_EU_ANNUAL_ID' },
    APAC: { monthly: 'DODO_ADDON_ORG_SERVER_APAC_ID', annual: 'DODO_ADDON_ORG_SERVER_APAC_ANNUAL_ID' }
});

/**
 * The same organization lock the activation webhook takes (orgPlanBilling.lockOrgBilling), so starting
 * a checkout and activating a plan never interleave. Held only until the transaction ends.
 */
async function lockOrganization(tx, organizationId) {
    if (typeof tx?.$queryRaw !== 'function') return;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`org-plan-org:${organizationId}`}, 0))::text AS locked`;
}

async function runInTransaction(db, fn) {
    return typeof db.$transaction === 'function' ? db.$transaction(fn) : fn(db);
}

/** What a checkout is for, so the same choices can reuse an open link. */
export function checkoutConfigKey(invoice) {
    return `${invoice.cycle}:${invoice.people}:${invoice.serverRegion || 'none'}`;
}

export function hashCheckoutToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

export function orgBaseProductFor(cycle, env = process.env) {
    const id = cycle === 'annual' ? env.DODO_PRODUCT_ORG_BASE_ANNUAL_ID : env.DODO_PRODUCT_ORG_BASE_ID;
    return String(id || '').trim() || null;
}

export function orgSeatAddonFor(cycle, env = process.env) {
    const id = cycle === 'annual' ? env.DODO_ADDON_ORG_SEAT_ANNUAL_ID : env.DODO_ADDON_ORG_SEAT_ID;
    return String(id || '').trim() || null;
}

export function orgServerAddonFor(region, cycle, env = process.env) {
    const normalized = normalizeOrgRegion(region);
    if (!normalized) return null;
    const key = SERVER_ADDON_ENV_KEYS[normalized]?.[cycle === 'annual' ? 'annual' : 'monthly'];
    const id = key ? env[key] : '';
    return String(id || '').trim() || null;
}

export function orgSetupProductFor(env = process.env) {
    return String(env.DODO_PRODUCT_ORG_SETUP_ID || '').trim() || null;
}

/** Derives all configured self-serve Organization base product IDs (replacing static DODO_PRODUCT_ORG_IDS). */
export function orgSelfServeProductIds(env = process.env) {
    return [env.DODO_PRODUCT_ORG_BASE_ID, env.DODO_PRODUCT_ORG_BASE_ANNUAL_ID]
        .map((id) => String(id || '').trim())
        .filter(Boolean);
}

/** Reverse-looks up the server region from a Dodo subscription's add-on array. */
export function resolveOrgServerRegionFromAddons(addons, env = process.env) {
    if (!Array.isArray(addons)) return null;
    for (const item of addons) {
        const addonId = String(item?.addon_id || item?.addonId || '').trim();
        if (!addonId) continue;
        const qty = Number(item?.quantity);
        if (Number.isFinite(qty) && qty <= 0) continue;
        for (const [region, keys] of Object.entries(SERVER_ADDON_ENV_KEYS)) {
            const monthlyId = String(env[keys.monthly] || '').trim();
            const annualId = String(env[keys.annual] || '').trim();
            if (addonId === monthlyId || addonId === annualId) {
                return region;
            }
        }
    }
    return null;
}

/**
 * Reads how many people the plan covers from Dodo's add-on array: the people the base plan
 * includes plus the extra-people add-on. An array with no extra-people add-on is a plan with just the
 * included people. Null only when the add-ons were not listed at all (not an array) or seat add-ons
 * are not configured, so a caller keeps what it had instead of guessing.
 */
export function resolveOrgSeatsFromAddons(addons, env = process.env) {
    const seatIds = [env.DODO_ADDON_ORG_SEAT_ID, env.DODO_ADDON_ORG_SEAT_ANNUAL_ID]
        .map((id) => String(id || '').trim())
        .filter(Boolean);
    if (seatIds.length === 0 || !Array.isArray(addons)) return null;

    let extra = 0;
    for (const item of addons) {
        const addonId = String(item?.addon_id || item?.addonId || '').trim();
        if (!addonId || !seatIds.includes(addonId)) continue;
        const qty = Number(item?.quantity);
        if (Number.isFinite(qty) && qty > 0) {
            extra += Math.floor(qty);
        }
    }
    return Math.min(ORG_INCLUDED_PEOPLE + extra, 10000);
}

export function isOrgCheckoutConfigured({ cycle = 'monthly', serverRegion = null } = {}, env = process.env) {
    if (!isDodoApiConfigured(env)) return false;
    if (!orgBaseProductFor(cycle, env)) return false;
    if (!orgSeatAddonFor(cycle, env)) return false;
    if (serverRegion) {
        if (!orgServerAddonFor(serverRegion, cycle, env)) return false;
        if (!orgSetupProductFor(env)) return false;
    }
    return true;
}

function buildOrgProductCart({ cycle, people, serverRegion }, env = process.env) {
    if (!isDodoApiConfigured(env)) {
        throw billingError('Organization checkout is not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }
    const baseProductId = orgBaseProductFor(cycle, env);
    const seatAddonId = orgSeatAddonFor(cycle, env);
    if (!baseProductId || !seatAddonId) {
        throw billingError('Organization checkout is not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    // Only people beyond the ones the base plan includes are an add-on, and an add-on of 0 is not allowed.
    const extraPeople = extraOrgPeople(people);
    const addons = extraPeople > 0 ? [{ addon_id: seatAddonId, quantity: extraPeople }] : [];
    const cart = [];

    if (serverRegion) {
        const serverAddonId = orgServerAddonFor(serverRegion, cycle, env);
        const setupProductId = orgSetupProductFor(env);
        if (!serverAddonId || !setupProductId) {
            throw billingError('Dedicated server billing is not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
        }
        addons.push({ addon_id: serverAddonId, quantity: 1 });
        cart.push({ product_id: baseProductId, quantity: 1, addons });
        // One subscription product plus one-time products in one session is documented ("You can
        // combine a subscription product with one-time products in the same checkout session. This
        // enables setup fees", docs.dodopayments.com/developer-resources/subscription-integration-guide).
        // Only carts of two or more subscription products refuse one-time products (422).
        cart.push({ product_id: setupProductId, quantity: 1 });
    } else {
        cart.push({ product_id: baseProductId, quantity: 1, ...(addons.length ? { addons } : {}) });
    }

    return cart;
}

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

function normalizeCountryCode(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === '') return null;
    const clean = String(raw).trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(clean)) {
        throw billingError('Billing country must be a two-letter ISO country code.', 400, ErrorCodes.VALIDATION_FAILED);
    }
    return clean;
}

/**
 * Computes the itemized Organization invoice and calls Dodo's Checkout Session Preview API
 * (`POST /checkouts/preview`, api-reference/checkout-sessions/preview.md) so the buyer sees
 * tax and totals before starting checkout.
 */
/**
 * Seats already spoken for: members plus invitations still open, the same count the invite
 * endpoint enforces, so a plan chosen here never leaves invited people unable to join.
 */
async function countSeatsInUse(db, organizationId) {
    // Read-only Auditors are free viewers, so only the people who hold a seat are counted.
    const people = { organizationId, role: { not: 'AUDITOR' } };
    const members = await db.organizationMember.count({ where: people });
    const invites = typeof db.organizationInvite?.count === 'function'
        ? await db.organizationInvite.count({
            where: { ...people, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }
        })
        : 0;
    return { members, invites, total: members + invites };
}

function seatsInUseMessage({ members, invites, total }, people, verb) {
    const remove = total - people;
    const seats = `${people} ${people === 1 ? 'seat' : 'seats'}`;
    if (invites > 0) {
        return `You have ${members} ${members === 1 ? 'member' : 'members'} and ${invites} open ${invites === 1 ? 'invitation' : 'invitations'} in this organization. Remove people or cancel invitations to free ${remove} ${remove === 1 ? 'seat' : 'seats'} before ${verb} ${seats}.`;
    }
    return `You have ${members} ${members === 1 ? 'member' : 'members'} in this organization. Remove ${remove} ${remove === 1 ? 'person' : 'people'} before ${verb} ${seats}.`;
}

/**
 * Dodo prices the cart from its own products, the page shows prices from ours. If the two ever
 * drift (a product or add-on edited in the dashboard), refuse rather than show one price and charge
 * another. Compared on the pre-tax subtotal Dodo reports for the cart.
 */
function assertDodoSubtotalMatches(payload, invoice) {
    const dodoSubtotal = payload?.current_breakup?.subtotal;
    if (typeof dodoSubtotal !== 'number' || dodoSubtotal === invoice.subtotalCents) return;
    logger.error({
        msg: 'dodo org checkout subtotal differs from invoice',
        dodoSubtotalCents: dodoSubtotal,
        invoiceSubtotalCents: invoice.subtotalCents,
        cycle: invoice.cycle,
        people: invoice.people,
        serverRegion: invoice.serverRegion
    });
    const err = billingError(
        'We could not confirm this price with our payment provider, so checkout is paused. Please try again later or contact support.',
        502,
        ErrorCodes.BILLING_PROVIDER_ERROR
    );
    err.priceMismatch = true;
    throw err;
}

/**
 * The refusals a new organization checkout must give, shared by preview and checkout so the
 * buyer is never shown a price for a purchase the checkout would then refuse.
 */
async function assertOrgCanStartCheckout(db, organization, invoice) {
    const billing = await db.organizationBilling.findUnique({
        where: { organizationId: organization.id },
        select: { status: true, dodoSubscriptionId: true }
    });
    if (billing?.status === 'MANUAL') {
        throw billingError(OPS_MANAGED_ORG_MESSAGE, 409, ErrorCodes.BILLING_ALREADY_ACTIVE);
    }
    if (billing?.status === 'ACTIVE') {
        throw billingError(
            'This organization already has an active plan. Update seats or your server in organization settings.',
            409,
            ErrorCodes.BILLING_ALREADY_ACTIVE
        );
    }
    if (billing?.status === 'PAST_DUE' && billing.dodoSubscriptionId) {
        throw billingError(
            'This organization already has a subscription. Open billing management to update your payment method.',
            409,
            ErrorCodes.BILLING_ALREADY_ACTIVE
        );
    }

    const inUse = await countSeatsInUse(db, organization.id);
    if (invoice.people < inUse.total) {
        throw billingError(seatsInUseMessage(inUse, invoice.people, 'choosing'), 409, ErrorCodes.VALIDATION_FAILED);
    }
}

export async function previewOrgCheckout(
    userId,
    orgIdOrSlug,
    { cycle, people, serverRegion = null, billingCountry = null, env = process.env, db = prisma, fetchImpl = fetch } = {}
) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'OWNER', db);
    const invoice = buildOrgInvoice({ cycle, people, serverRegion });
    assertWithinOrderLimit(invoice.subtotalCents, env);
    const country = normalizeCountryCode(billingCountry);
    const productCart = buildOrgProductCart(invoice, env);
    await assertOrgCanStartCheckout(db, organization, invoice);

    const payload = await previewDodoCheckoutSession(
        {
            product_cart: productCart,
            ...(country ? { billing_address: { country } } : {})
        },
        {
            env,
            fetchImpl,
            errorMessage: 'Could not preview checkout totals right now.'
        }
    );

    assertDodoSubtotalMatches(payload, invoice);
    const breakup = payload?.current_breakup || null;
    const taxPreview = breakup
        ? {
            subtotalCents: typeof breakup.subtotal === 'number' ? breakup.subtotal : invoice.subtotalCents,
            discountCents: typeof breakup.discount === 'number' ? breakup.discount : 0,
            taxCents: typeof breakup.tax === 'number' ? breakup.tax : null,
            totalCents: typeof breakup.total_amount === 'number' ? breakup.total_amount : null,
            currency: typeof payload?.currency === 'string' && payload.currency.trim() ? payload.currency.trim() : 'USD',
            // Only a country the buyer supplied. Dodo fills in its own guess ("US") when none is sent, and
            // tax computed for a guess must not be shown as the tax they will pay.
            billingCountry: country,
            nextBillingDate: typeof payload?.next_billing_date === 'string' ? payload.next_billing_date : null
        }
        : null;

    return { invoice, taxPreview };
}

/**
 * Starts a Dodo hosted checkout session for an organization. Only the organization OWNER can buy.
 * Stores a hashed single-use token for the organization before calling Dodo and embeds the raw token
 * in `metadata` so webhooks never accept forged static-link metadata.
 */
export async function createOrgCheckout(
    userId,
    orgIdOrSlug,
    { cycle, people, serverRegion = null, env = process.env, db = prisma, fetchImpl = fetch, now = new Date() } = {}
) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'OWNER', db);
    const invoice = buildOrgInvoice({ cycle, people, serverRegion });
    assertWithinOrderLimit(invoice.subtotalCents, env);
    const productCart = buildOrgProductCart(invoice, env);

    const user = await db.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, name: true, deletedAt: true }
    });
    if (!user || user.deletedAt) {
        throw billingError('Please sign in again.', 401, ErrorCodes.UNAUTHORIZED);
    }

    await assertOrgCanStartCheckout(db, organization, invoice);

    // Expired, unused links are dead weight.
    await db.organizationCheckoutToken.deleteMany?.({
        where: { organizationId: organization.id, usedAt: null, expiresAt: { lt: now } }
    }).catch(() => {});

    // Check Dodo's price for this exact cart before the buyer can pay it. An outage of the preview
    // endpoint does not block buying; a price that differs from the invoice does.
    try {
        const priced = await previewDodoCheckoutSession(
            { product_cart: productCart },
            { env, fetchImpl, errorMessage: 'Could not check the checkout price right now.' }
        );
        assertDodoSubtotalMatches(priced, invoice);
    } catch (err) {
        if (err?.priceMismatch) throw err;
        logger.warn({ msg: 'dodo org checkout price check unavailable', organizationId: organization.id, error: err?.message });
    }

    // Look for an open checkout and reserve this one in a single step under the organization lock, so
    // two requests at once (two tabs, a double click) cannot both start a checkout. The reservation is
    // a token row with no address yet; the address is added once Dodo has made the session.
    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashCheckoutToken(rawToken);
    const configKey = checkoutConfigKey(invoice);
    const reserved = await runInTransaction(db, async (tx) => {
        await lockOrganization(tx, organization.id);
        const open = typeof tx.organizationCheckoutToken.findFirst === 'function'
            ? await tx.organizationCheckoutToken.findFirst({
                where: {
                    organizationId: organization.id,
                    usedAt: null,
                    createdAt: { gt: new Date(now.getTime() - OPEN_CHECKOUT_WINDOW_MS) },
                    // Either a finished link, or one still being made (it only blocks for a short while).
                    OR: [
                        { checkoutUrl: { not: null } },
                        { createdAt: { gt: new Date(now.getTime() - RESERVATION_WINDOW_MS) } }
                    ]
                },
                orderBy: { createdAt: 'desc' },
                select: { checkoutUrl: true, configKey: true, dodoSessionId: true, createdAt: true, createdByUserId: true }
            })
            : null;
        if (open) {
            if (!open.checkoutUrl) {
                throw billingError(
                    'A checkout is already being opened for this organization. Wait a moment and try again.',
                    409,
                    ErrorCodes.BILLING_CHECKOUT_OPEN
                );
            }
            // Only the person who started it gets the same link back: it carries their email.
            if (open.configKey === configKey && open.createdByUserId === user.id) {
                return { reuse: { checkoutUrl: open.checkoutUrl, sessionId: open.dodoSessionId || null } };
            }
            const minutesLeft = Math.max(1, Math.ceil((open.createdAt.getTime() + OPEN_CHECKOUT_WINDOW_MS - now.getTime()) / 60000));
            throw billingError(
                `A checkout${open.createdByUserId === user.id ? ' for a different plan' : ' started by another owner'} is already open for this organization. Finish it, or try again in about ${minutesLeft} minute${minutesLeft === 1 ? '' : 's'}.`,
                409,
                ErrorCodes.BILLING_CHECKOUT_OPEN
            );
        }
        // Each one stores a row, so this bounds the table as well as stopping a runaway client.
        const recent = typeof tx.organizationCheckoutToken.count === 'function'
            ? await tx.organizationCheckoutToken.count({
                where: { organizationId: organization.id, createdAt: { gt: new Date(now.getTime() - 60 * 60 * 1000) } }
            })
            : 0;
        if (recent >= MAX_CHECKOUTS_PER_HOUR) {
            throw billingError(
                'Too many checkouts were started for this organization in the last hour. Finish one of them, or wait a little before starting another.',
                429,
                ErrorCodes.RATE_LIMIT_EXCEEDED
            );
        }
        const row = await tx.organizationCheckoutToken.create({
            data: {
                organizationId: organization.id,
                createdByUserId: user.id,
                tokenHash,
                configKey,
                expiresAt: new Date(now.getTime() + CHECKOUT_TOKEN_TTL_MS)
            },
            select: { id: true }
        });
        return { tokenId: row.id };
    });
    if (reserved.reuse) return { ...reserved.reuse, invoice, reused: true };
    const tokenRecord = { id: reserved.tokenId };

    const base = frontendUrl(env);
    const body = {
        product_cart: productCart,
        customer: { email: user.email, ...(user.name ? { name: user.name } : {}) },
        return_url: `${base}/org/${encodeURIComponent(organization.slug)}/settings/billing/done`,
        cancel_url: `${base}/org/${encodeURIComponent(organization.slug)}/settings`,
        metadata: {
            organizationId: organization.id,
            checkoutToken: rawToken
        }
    };

    let payload;
    try {
        payload = await dodoJsonRequest('/checkouts', {
            method: 'POST',
            body,
            env,
            fetchImpl,
            errorMessage: 'Checkout is unavailable right now.',
            context: 'dodo org checkout'
        });
        if (!payload?.checkout_url) {
            logger.error({ msg: 'dodo org checkout missing url', organizationId: organization.id, cycle: invoice.cycle });
            throw billingError('Checkout is unavailable right now.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
        }
    } catch (err) {
        await db.organizationCheckoutToken.deleteMany?.({ where: { id: tokenRecord.id, usedAt: null } }).catch(() => {});
        throw err;
    }

    if (payload.session_id && typeof db.organizationCheckoutToken.update === 'function') {
        await db.organizationCheckoutToken.update({
            where: { id: tokenRecord.id },
            data: { dodoSessionId: String(payload.session_id) }
        }).catch(() => {});
    }
    await db.organizationCheckoutToken.update?.({
        where: { id: tokenRecord.id },
        data: { checkoutUrl: String(payload.checkout_url) }
    })?.catch?.((err) => {
        logger.warn({ msg: 'could not remember the open org checkout', organizationId: organization.id, error: err?.message });
    });

    logger.info({ msg: 'dodo org checkout created', organizationId: organization.id, cycle: invoice.cycle, people: invoice.people, hasServer: Boolean(invoice.serverRegion) });
    return {
        checkoutUrl: payload.checkout_url,
        sessionId: payload.session_id || null,
        invoice
    };
}

async function prepareOrgPlanChange(
    userId,
    orgIdOrSlug,
    { people, serverRegion, env = process.env, db = prisma, fetchImpl = fetch } = {}
) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'OWNER', db);
    const resolvedPeople = parseOrgSeats(people);
    const requestedServerRegion = serverRegion === undefined ? undefined : normalizeOrgRegion(serverRegion);

    if (!isDodoApiConfigured(env)) {
        throw billingError('Organization plan changes are not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    const billing = await db.organizationBilling.findUnique({
        where: { organizationId: organization.id },
        select: { status: true, dodoSubscriptionId: true, dodoProductId: true, seatLimit: true, dedicatedServerRegion: true }
    });
    if (billing?.status === 'MANUAL') {
        throw billingError(OPS_MANAGED_ORG_MESSAGE, 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }
    if (billing?.status !== 'ACTIVE' || !billing?.dodoSubscriptionId) {
        throw billingError('An active organization subscription is required to change seats or servers.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }

    const inUse = await countSeatsInUse(db, organization.id);
    if (resolvedPeople < inUse.total) {
        throw billingError(seatsInUseMessage(inUse, resolvedPeople, 'lowering to'), 409, ErrorCodes.VALIDATION_FAILED);
    }

    const subscription = await getDodoSubscription(billing.dodoSubscriptionId, {
        env,
        fetchImpl,
        errorMessage: 'Could not read your organization subscription right now.'
    });
    if (String(subscription?.status || '').trim().toLowerCase() !== 'active') {
        throw billingError('Your organization subscription must be active to change seats or servers.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }

    const productId = String(subscription?.product_id || '').trim();
    const monthlyBaseId = orgBaseProductFor('monthly', env);
    const annualBaseId = orgBaseProductFor('annual', env);
    let cycle = null;
    if (productId && productId === annualBaseId) cycle = 'annual';
    else if (productId && productId === monthlyBaseId) cycle = 'monthly';
    if (!cycle) {
        throw billingError('Your current subscription does not support self-serve plan changes.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }

    const seatAddonId = orgSeatAddonFor(cycle, env);
    if (!seatAddonId) {
        throw billingError('Organization seat updates are not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    // What the subscription holds now, from Dodo, not from the stored copy a webhook may not have
    // updated yet: a request for exactly that would charge nothing and change nothing.
    const currentAddons = Array.isArray(subscription?.addons) ? subscription.addons : [];
    const currentPeople = resolveOrgSeatsFromAddons(currentAddons, env);
    const currentServerRegion = resolveOrgServerRegionFromAddons(currentAddons, env);
    // Not named: keep what the plan has. A client that only changes people must not remove the server.
    const resolvedServerRegion = requestedServerRegion === undefined ? currentServerRegion : requestedServerRegion;
    if (currentPeople === resolvedPeople && currentServerRegion === resolvedServerRegion) {
        throw billingError('Your plan already has these people and this server. Change one of them first.', 409, ErrorCodes.VALIDATION_FAILED);
    }

    // Past the online limit only when the plan is getting bigger: shrinking a plan that is already
    // over it (set up by hand) must stay possible.
    const nextRecurring = buildOrgInvoice({ cycle, people: resolvedPeople, serverRegion: resolvedServerRegion }).recurringSubtotalCents;
    const currentRecurring = buildOrgInvoice({ cycle, people: currentPeople || ORG_INCLUDED_PEOPLE, serverRegion: currentServerRegion }).recurringSubtotalCents;
    if (nextRecurring > currentRecurring) assertWithinOrderLimit(nextRecurring, env);

    // A server added or moved to another region needs the one-time setup. Dodo's change-plan only
    // takes recurring add-ons and no one-time product, so the setup is billed separately by our
    // team; the webhook's provisioning notice tells ops to bill it.
    const setupFee = resolvedServerRegion && resolvedServerRegion !== currentServerRegion
        ? { amountCents: ORG_SERVER_SETUP_CENTS, currency: 'USD', billedSeparately: true }
        : null;

    // The full add-on list replaces the old one in Dodo and an empty list removes them all, so
    // people back within the included ones send no extra-people add-on at all.
    const extraPeople = extraOrgPeople(resolvedPeople);
    const addons = extraPeople > 0 ? [{ addon_id: seatAddonId, quantity: extraPeople }] : [];
    if (resolvedServerRegion) {
        const serverAddonId = orgServerAddonFor(resolvedServerRegion, cycle, env);
        if (!serverAddonId) {
            throw billingError('Dedicated server billing is not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
        }
        addons.push({ addon_id: serverAddonId, quantity: 1 });
    }

    const changeBody = {
        product_id: productId,
        quantity: 1,
        proration_billing_mode: 'prorated_immediately_keep_cycle',
        effective_at: 'immediately',
        on_payment_failure: 'prevent_change',
        addons
    };

    return {
        organization,
        billing,
        subscription,
        cycle,
        people: resolvedPeople,
        serverRegion: resolvedServerRegion,
        setupFee,
        changeBody
    };
}

/**
 * Previews an organization seat and/or dedicated server change via Dodo's Change Plan Preview API.
 */
export async function previewOrgPlanChange(
    userId,
    orgIdOrSlug,
    { people, serverRegion, env = process.env, db = prisma, fetchImpl = fetch } = {}
) {
    const { billing, subscription, cycle, people: resolvedPeople, serverRegion: resolvedRegion, setupFee, changeBody } =
        await prepareOrgPlanChange(userId, orgIdOrSlug, { people, serverRegion, env, db, fetchImpl });

    const payload = await previewDodoSubscriptionPlanChange(billing.dodoSubscriptionId, changeBody, {
        env,
        fetchImpl,
        errorMessage: 'Could not preview your plan change right now.'
    });

    return {
        cycle,
        people: resolvedPeople,
        seatLimit: resolvedPeople,
        serverRegion: resolvedRegion,
        immediateCharge: immediateChargeFrom(payload),
        setupFee,
        nextBillingDate: payload?.new_plan?.next_billing_date || subscription?.next_billing_date || null
    };
}

/**
 * Applies a confirmed seat and/or dedicated server change via Dodo's Change Plan API.
 * Never mutates OrganizationBilling directly: the verified `subscription.plan_changed` webhook
 * updates seats, server region, and provisioning state once Dodo settles the change.
 */
export async function changeOrgPlan(
    userId,
    orgIdOrSlug,
    { people, serverRegion, env = process.env, db = prisma, fetchImpl = fetch } = {}
) {
    const { organization, billing, cycle, people: resolvedPeople, serverRegion: resolvedRegion, setupFee, changeBody } =
        await prepareOrgPlanChange(userId, orgIdOrSlug, { people, serverRegion, env, db, fetchImpl });

    const payload = await changeDodoSubscriptionPlan(billing.dodoSubscriptionId, changeBody, {
        env,
        fetchImpl,
        errorMessage: 'Could not update your organization plan right now.'
    });

    const paymentLink = typeof payload?.payment_link === 'string' && payload.payment_link.trim()
        ? payload.payment_link.trim()
        : null;

    logger.info({
        msg: 'dodo org plan change requested',
        organizationId: organization.id,
        cycle,
        people: resolvedPeople,
        hasServer: Boolean(resolvedRegion)
    });

    return {
        cycle,
        people: resolvedPeople,
        seatLimit: resolvedPeople,
        serverRegion: resolvedRegion,
        setupFee,
        paymentLink
    };
}

/**
 * Opens a Dodo customer portal session for the organization's tracked subscription.
 * Only the organization OWNER can open it.
 */
export async function createOrgBillingPortal(
    userId,
    orgIdOrSlug,
    { env = process.env, db = prisma, fetchImpl = fetch } = {}
) {
    const { organization } = await assertOrgAccess(orgIdOrSlug, userId, 'OWNER', db);
    if (!isDodoApiConfigured(env)) {
        throw billingError('Billing management is not available yet.', 503, ErrorCodes.BILLING_NOT_CONFIGURED);
    }

    const billing = await db.organizationBilling.findUnique({
        where: { organizationId: organization.id },
        select: { dodoSubscriptionId: true }
    });
    if (!billing?.dodoSubscriptionId) {
        throw billingError('No subscription is linked to this organization.', 409, ErrorCodes.BILLING_NO_SUBSCRIPTION);
    }

    const subscription = await getDodoSubscription(billing.dodoSubscriptionId, {
        env,
        fetchImpl,
        errorMessage: 'Billing management is unavailable right now.'
    });
    const customerId = String(subscription?.customer?.customer_id || '').trim();
    if (!customerId) {
        logger.error({ msg: 'dodo org subscription missing customer id', organizationId: organization.id });
        throw billingError('Billing management is unavailable right now.', 502, ErrorCodes.BILLING_PROVIDER_ERROR);
    }

    const { url } = await createDodoCustomerPortalSession(customerId, {
        returnUrl: `${frontendUrl(env)}/org/${encodeURIComponent(organization.slug)}/settings`,
        env,
        fetchImpl,
        errorMessage: 'Billing management is unavailable right now.'
    });

    logger.info({ msg: 'dodo org billing portal created', organizationId: organization.id });
    return { url };
}
