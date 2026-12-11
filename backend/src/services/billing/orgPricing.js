import { ErrorCodes } from '../../utils/errorCodes.js';
import { billingError } from './dodoApi.js';
import { ORG_INCLUDED_PEOPLE } from '../../config/orgPlan.js';

export const ORG_BILLING_CYCLES = Object.freeze(['monthly', 'annual']);
export const ORG_SERVER_REGIONS = Object.freeze(['US', 'INDIA', 'EU', 'APAC']);
export const ORG_DATA_REGIONS = Object.freeze(['US', 'INDIA', 'EU', 'APAC']);
/** People the base plan already covers. Only people beyond this are charged for. */
export { ORG_INCLUDED_PEOPLE };
/** The base plan always covers them, so fewer would pay the same and still get the included seats. */
export const MIN_ORG_SEATS = ORG_INCLUDED_PEOPLE;
export const MAX_ORG_SEATS = 10000;

/** People who are charged for on top of the base plan. */
export const extraOrgPeople = (people) => Math.max(0, Number(people) - ORG_INCLUDED_PEOPLE);

export const ORG_BASE_PRICE_CENTS = Object.freeze({
    monthly: 7900,
    annual: 79000
});

export const ORG_SEAT_PRICE_CENTS = Object.freeze({
    monthly: 1200,
    annual: 12000
});

export const ORG_SERVER_REGION_META = Object.freeze({
    US: { label: 'US', monthlyCents: 29900, annualCents: 299000 },
    INDIA: { label: 'India', monthlyCents: 30900, annualCents: 309000 },
    EU: { label: 'EU', monthlyCents: 32900, annualCents: 329000 },
    APAC: { label: 'Asia-Pacific', monthlyCents: 33900, annualCents: 339000 }
});

export const ORG_SERVER_SETUP_CENTS = 14900;

export const ORG_COMING_SOON_ITEMS = Object.freeze([
    { id: 'sso', label: 'SSO / SAML', priceCents: 0, status: 'Coming soon', selectable: false },
    { id: 'ip_allowlist', label: 'IP allowlist', priceCents: 0, status: 'Coming soon', selectable: false },
    { id: 'custom_index', label: 'Custom index (Qdrant or Pinecone)', priceCents: 0, status: 'Coming soon', selectable: false }
]);

export function normalizeOrgRegion(raw, { required = false } = {}) {
    if (raw === undefined || raw === null || String(raw).trim() === '') {
        if (required) {
            throw billingError('Choose a valid region.', 400, ErrorCodes.VALIDATION_FAILED);
        }
        return null;
    }
    const upper = String(raw).trim().toUpperCase();
    const mapped = upper === 'IN' ? 'INDIA' : upper === 'ASIA-PACIFIC' || upper === 'ASIA_PACIFIC' ? 'APAC' : upper;
    if (!ORG_SERVER_REGIONS.includes(mapped)) {
        throw billingError('Choose US, India, EU, or Asia-Pacific.', 400, ErrorCodes.VALIDATION_FAILED);
    }
    return mapped;
}

export function parseOrgSeats(raw) {
    if (raw === undefined || raw === null || typeof raw === 'boolean' || (typeof raw === 'string' && raw.trim() === '')) {
        throw billingError(`Choose between ${MIN_ORG_SEATS} and ${MAX_ORG_SEATS} people.`, 400, ErrorCodes.VALIDATION_FAILED);
    }
    const n = Number(raw);
    if (!Number.isInteger(n) || n < MIN_ORG_SEATS || n > MAX_ORG_SEATS) {
        throw billingError(`People must be a whole number from ${MIN_ORG_SEATS} to ${MAX_ORG_SEATS}.`, 400, ErrorCodes.VALIDATION_FAILED);
    }
    return n;
}

export function parseOrgCycle(cycle) {
    if (!ORG_BILLING_CYCLES.includes(cycle)) {
        throw billingError('Choose monthly or annual billing.', 400, ErrorCodes.VALIDATION_FAILED);
    }
    return cycle;
}

/**
 * Pure itemized invoice builder for the Organization plan.
 * Annual billing grants 2 months free (10x monthly) on all recurring items.
 * Data region is a label only (never changes price). Server setup ($149 once) applies only when a
 * dedicated embedding server is chosen.
 */
export function buildOrgInvoice({ cycle, people, serverRegion = null } = {}) {
    const resolvedCycle = parseOrgCycle(cycle);
    const resolvedPeople = parseOrgSeats(people);
    const resolvedServerRegion = normalizeOrgRegion(serverRegion);

    const baseUnitCents = ORG_BASE_PRICE_CENTS[resolvedCycle];
    const seatUnitCents = ORG_SEAT_PRICE_CENTS[resolvedCycle];
    const extraPeople = extraOrgPeople(resolvedPeople);
    const seatsTotalCents = extraPeople * seatUnitCents;

    const items = [
        {
            id: 'base',
            label: `Organization base plan (includes ${ORG_INCLUDED_PEOPLE} people)`,
            quantity: 1,
            unitAmountCents: baseUnitCents,
            amountCents: baseUnitCents,
            cadence: resolvedCycle
        },
        {
            id: 'seats',
            label: extraPeople > 0
                ? `Extra people (${extraPeople} beyond the ${ORG_INCLUDED_PEOPLE} included)`
                : `People (${resolvedPeople} of ${ORG_INCLUDED_PEOPLE} included)`,
            quantity: extraPeople,
            unitAmountCents: seatUnitCents,
            amountCents: seatsTotalCents,
            cadence: resolvedCycle
        }
    ];

    let serverCents = 0;
    let setupCents = 0;
    if (resolvedServerRegion) {
        const meta = ORG_SERVER_REGION_META[resolvedServerRegion];
        serverCents = resolvedCycle === 'annual' ? meta.annualCents : meta.monthlyCents;
        setupCents = ORG_SERVER_SETUP_CENTS;
        items.push({
            id: 'server',
            label: `Dedicated indexing server (${meta.label})`,
            quantity: 1,
            unitAmountCents: serverCents,
            amountCents: serverCents,
            cadence: resolvedCycle
        });
        items.push({
            id: 'setup',
            label: 'Server setup (one-time)',
            quantity: 1,
            unitAmountCents: setupCents,
            amountCents: setupCents,
            cadence: 'one_time'
        });
    }

    const recurringSubtotalCents = baseUnitCents + seatsTotalCents + serverCents;
    const oneTimeSubtotalCents = setupCents;
    const subtotalCents = recurringSubtotalCents + oneTimeSubtotalCents;

    const monthlyRecurringEquiv = ORG_BASE_PRICE_CENTS.monthly
        + extraOrgPeople(resolvedPeople) * ORG_SEAT_PRICE_CENTS.monthly
        + (resolvedServerRegion ? ORG_SERVER_REGION_META[resolvedServerRegion].monthlyCents : 0);
    const annualSavingsCents = resolvedCycle === 'annual' ? 2 * monthlyRecurringEquiv : 0;

    return {
        cycle: resolvedCycle,
        people: resolvedPeople,
        serverRegion: resolvedServerRegion,
        currency: 'USD',
        items,
        comingSoon: ORG_COMING_SOON_ITEMS,
        recurringSubtotalCents,
        oneTimeSubtotalCents,
        subtotalCents,
        annualSavingsCents,
        taxNote: 'Tax is calculated at checkout.'
    };
}
