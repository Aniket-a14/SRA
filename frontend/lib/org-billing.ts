import type { PricingBillingCycle } from "@/content/pricing"
import { ORG_ENDPOINTS } from "@/lib/org-api"
import { formatChargeAmount, type ImmediateCharge } from "@/lib/team-checkout"

export type OrgRegion = "US" | "INDIA" | "EU" | "APAC"

/** People the base plan already covers. Only people beyond this are charged for. */
export const ORG_INCLUDED_PEOPLE = 20
/** The base plan always covers them, so fewer would pay the same and still get the included seats. */
export const MIN_ORG_SEATS = ORG_INCLUDED_PEOPLE
export const MAX_ORG_SEATS = 10000

/** People who are charged for on top of the base plan. */
export const extraOrgPeople = (people: number) => Math.max(0, people - ORG_INCLUDED_PEOPLE)

export const ORG_BASE_PRICE_CENTS: Record<PricingBillingCycle, number> = {
    monthly: 7900,
    annual: 79000,
}

export const ORG_SEAT_PRICE_CENTS: Record<PricingBillingCycle, number> = {
    monthly: 1200,
    annual: 12000,
}

export const ORG_SERVER_REGIONS: ReadonlyArray<{
    id: OrgRegion
    label: string
    monthlyCents: number
    annualCents: number
}> = [
    { id: "US", label: "US", monthlyCents: 29900, annualCents: 299000 },
    { id: "INDIA", label: "India", monthlyCents: 30900, annualCents: 309000 },
    { id: "EU", label: "EU", monthlyCents: 32900, annualCents: 329000 },
    { id: "APAC", label: "Asia-Pacific", monthlyCents: 33900, annualCents: 339000 },
]

export const ORG_SERVER_SETUP_CENTS = 14900

export const ORG_COMING_SOON_FEATURES = [
    { id: "sso", label: "SSO / SAML", priceLabel: "$0", status: "Coming soon" },
    { id: "ip_allowlist", label: "IP allowlist", priceLabel: "$0", status: "Coming soon" },
    { id: "custom_index", label: "Custom index (Qdrant or Pinecone)", priceLabel: "$0", status: "Coming soon" },
] as const

export interface OrgInvoiceLineItem {
    id: "base" | "seats" | "server" | "setup"
    label: string
    quantity: number
    unitAmountCents: number
    amountCents: number
    cadence: "monthly" | "annual" | "one_time"
}

export interface OrgInvoice {
    cycle: PricingBillingCycle
    people: number
    serverRegion: OrgRegion | null
    currency: "USD"
    items: OrgInvoiceLineItem[]
    recurringSubtotalCents: number
    oneTimeSubtotalCents: number
    subtotalCents: number
    annualSavingsCents: number
    taxNote: string
}

export interface OrgTaxPreview {
    subtotalCents: number
    discountCents: number
    taxCents: number | null
    totalCents: number | null
    currency: string
    billingCountry: string | null
    nextBillingDate: string | null
}

export function clampOrgSeats(raw: number | string | null | undefined): number {
    const n = Number(raw)
    if (!Number.isFinite(n)) return MIN_ORG_SEATS
    return Math.min(MAX_ORG_SEATS, Math.max(MIN_ORG_SEATS, Math.trunc(n)))
}

/** The error code the server gives when an order is over the online limit. */
export const ORDER_OVER_LIMIT_CODE = "BILL_005"

/** True when an order of this size is over the most one online checkout may cost. No limit means never. */
export function orderOverLimit(totalCents: number, limitCents: number | null | undefined): boolean {
    return typeof limitCents === "number" && limitCents > 0 && totalCents > limitCents
}

export function orgRegionLabel(region: OrgRegion | string | null | undefined): string {
    const match = ORG_SERVER_REGIONS.find((r) => r.id === region)
    return match ? match.label : "None"
}

export function formatOrgUsd(cents: number): string {
    return formatChargeAmount(cents, "USD")
}

export function buildOrgInvoice({
    cycle,
    people,
    serverRegion = null,
}: {
    cycle: PricingBillingCycle
    people: number
    serverRegion?: OrgRegion | null
}): OrgInvoice {
    const cleanPeople = clampOrgSeats(people)
    const baseUnitCents = ORG_BASE_PRICE_CENTS[cycle]
    const seatUnitCents = ORG_SEAT_PRICE_CENTS[cycle]
    const extraPeople = extraOrgPeople(cleanPeople)
    const seatsTotalCents = extraPeople * seatUnitCents

    const items: OrgInvoiceLineItem[] = [
        {
            id: "base",
            label: `Organization base plan (includes ${ORG_INCLUDED_PEOPLE} people)`,
            quantity: 1,
            unitAmountCents: baseUnitCents,
            amountCents: baseUnitCents,
            cadence: cycle,
        },
        {
            id: "seats",
            label: extraPeople > 0
                ? `Extra people (${extraPeople} beyond the ${ORG_INCLUDED_PEOPLE} included)`
                : `People (${cleanPeople} of ${ORG_INCLUDED_PEOPLE} included)`,
            quantity: extraPeople,
            unitAmountCents: seatUnitCents,
            amountCents: seatsTotalCents,
            cadence: cycle,
        },
    ]

    let serverCents = 0
    let setupCents = 0
    const serverMeta = serverRegion ? ORG_SERVER_REGIONS.find((r) => r.id === serverRegion) || null : null
    if (serverMeta) {
        serverCents = cycle === "annual" ? serverMeta.annualCents : serverMeta.monthlyCents
        setupCents = ORG_SERVER_SETUP_CENTS
        items.push({
            id: "server",
            label: `Dedicated indexing server (${serverMeta.label})`,
            quantity: 1,
            unitAmountCents: serverCents,
            amountCents: serverCents,
            cadence: cycle,
        })
        items.push({
            id: "setup",
            label: "Server setup (one-time)",
            quantity: 1,
            unitAmountCents: setupCents,
            amountCents: setupCents,
            cadence: "one_time",
        })
    }

    const recurringSubtotalCents = baseUnitCents + seatsTotalCents + serverCents
    const oneTimeSubtotalCents = setupCents
    const subtotalCents = recurringSubtotalCents + oneTimeSubtotalCents
    const monthlyRecurringEquiv =
        ORG_BASE_PRICE_CENTS.monthly
        + extraOrgPeople(cleanPeople) * ORG_SEAT_PRICE_CENTS.monthly
        + (serverMeta ? serverMeta.monthlyCents : 0)

    return {
        cycle,
        people: cleanPeople,
        serverRegion: serverMeta ? serverMeta.id : null,
        currency: "USD",
        items,
        recurringSubtotalCents,
        oneTimeSubtotalCents,
        subtotalCents,
        annualSavingsCents: cycle === "annual" ? 2 * monthlyRecurringEquiv : 0,
        taxNote: "Tax is calculated at checkout.",
    }
}

type AuthFetch = (url: string, options?: RequestInit) => Promise<Response>

interface ParsedResponseBody {
    data?: Record<string, unknown>
    errorCode?: unknown
    message?: unknown
    error?: { message?: unknown; code?: unknown }
}

async function readJsonBody(res: Response): Promise<ParsedResponseBody | null> {
    try {
        const body: unknown = await res.json()
        return isRecord(body) ? body as ParsedResponseBody : null
    } catch {
        return null
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value)
}

function isOrgRegion(value: unknown): value is OrgRegion {
    return value === "US" || value === "INDIA" || value === "EU" || value === "APAC"
}

function isValidInvoice(value: unknown, expected: {
    cycle: PricingBillingCycle; people: number; serverRegion: OrgRegion | null
}): value is OrgInvoice {
    if (!isRecord(value)) return false
    if (value.cycle !== expected.cycle || value.people !== expected.people
        || value.serverRegion !== expected.serverRegion
        || value.currency !== "USD" || !Array.isArray(value.items)) return false
    const amounts = [value.recurringSubtotalCents, value.oneTimeSubtotalCents, value.subtotalCents, value.annualSavingsCents]
    if (!amounts.every((amount) => typeof amount === "number" && Number.isFinite(amount) && amount >= 0)) return false
    return value.items.every((item) => isRecord(item)
        && typeof item.id === "string" && typeof item.label === "string"
        && typeof item.quantity === "number" && Number.isFinite(item.quantity)
        && typeof item.unitAmountCents === "number" && Number.isFinite(item.unitAmountCents)
        && typeof item.amountCents === "number" && Number.isFinite(item.amountCents)
        && (item.cadence === "monthly" || item.cadence === "annual" || item.cadence === "one_time"))
}

function isValidTaxPreview(value: unknown): value is OrgTaxPreview {
    if (!isRecord(value)) return false
    return typeof value.subtotalCents === "number" && Number.isFinite(value.subtotalCents)
        && typeof value.discountCents === "number" && Number.isFinite(value.discountCents)
        && (value.taxCents === null || (typeof value.taxCents === "number" && Number.isFinite(value.taxCents)))
        && (value.totalCents === null || (typeof value.totalCents === "number" && Number.isFinite(value.totalCents)))
        && typeof value.currency === "string"
        && (value.billingCountry === null || typeof value.billingCountry === "string")
        && (value.nextBillingDate === null || typeof value.nextBillingDate === "string")
}

function extractErrorInfo(body: ParsedResponseBody | null): { message: string | null; code: string | null } {
    const message =
        (typeof body?.error?.message === "string" && body.error.message.trim())
        || (typeof body?.message === "string" && body.message.trim())
        || null
    const code =
        (typeof body?.errorCode === "string" && body.errorCode.trim())
        || (typeof body?.error?.code === "string" && body.error.code.trim())
        || null
    return { message, code }
}

export type OrgBillingPreviewResult =
    | { kind: "preview"; invoice: OrgInvoice; taxPreview: OrgTaxPreview | null }
    | { kind: "over-limit"; message: string }
    | { kind: "signin" }
    | { kind: "unavailable"; message: string }
    | { kind: "error"; message: string }

export type OrgCheckoutResult =
    | { kind: "redirect"; url: string }
    | { kind: "over-limit"; message: string }
    | { kind: "signin" }
    | { kind: "already-active"; message: string }
    | { kind: "error"; message: string }

/** A one-time server setup charge that a plan change cannot carry; our team bills it separately. */
export interface OrgSetupFee {
    amountCents: number
    currency: string
}

export type OrgPlanPreviewResult =
    | {
        kind: "preview"
        cycle: PricingBillingCycle
        people: number
        seatLimit: number
        serverRegion: OrgRegion | null
        immediateCharge: ImmediateCharge | null
        setupFee: OrgSetupFee | null
        nextBillingDate: string | null
    }
    | { kind: "over-limit"; message: string }
    | { kind: "signin" }
    | { kind: "error"; message: string }

export type OrgPlanChangeResult =
    | { kind: "pending"; people: number; seatLimit: number; serverRegion: OrgRegion | null; setupFee: OrgSetupFee | null }
    | { kind: "redirect"; url: string }
    | { kind: "over-limit"; message: string }
    | { kind: "signin" }
    | { kind: "error"; message: string }

export type OrgBillingPortalResult =
    | { kind: "redirect"; url: string }
    | { kind: "signin" }
    | { kind: "error"; message: string }

const OVER_LIMIT_FALLBACK = "This order is over our online limit. Request a quote and we will set it up for you."

export type OrgQuoteResult =
    | { kind: "sent"; updated: boolean }
    | { kind: "signin" }
    | { kind: "error"; message: string }

/** Asks our team for a quote on an order that is over the online limit. */
export async function requestOrgQuote(
    authFetch: AuthFetch,
    orgSlug: string,
    opts: { cycle: PricingBillingCycle; people: number; serverRegion: OrgRegion | null; contactEmail: string; note?: string }
): Promise<OrgQuoteResult> {
    let res: Response
    try {
        res = await authFetch(ORG_ENDPOINTS.billingQuote(orgSlug), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                cycle: opts.cycle,
                people: clampOrgSeats(opts.people),
                serverRegion: opts.serverRegion,
                contactEmail: opts.contactEmail.trim(),
                ...(opts.note?.trim() ? { note: opts.note.trim() } : {}),
            }),
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }
    if (res.status === 401) return { kind: "signin" }
    const body = await readJsonBody(res)
    const { message } = extractErrorInfo(body)
    if (!res.ok) {
        return { kind: "error", message: message || "We could not send your request. Please try again in a minute." }
    }
    return { kind: "sent", updated: body?.data?.updated === true }
}

export async function requestOrgBillingPreview(
    authFetch: AuthFetch,
    orgSlug: string,
    opts: { cycle: PricingBillingCycle; people: number; serverRegion: OrgRegion | null; billingCountry?: string | null }
): Promise<OrgBillingPreviewResult> {
    let res: Response
    try {
        res = await authFetch(ORG_ENDPOINTS.billingPreview(orgSlug), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                cycle: opts.cycle,
                people: clampOrgSeats(opts.people),
                serverRegion: opts.serverRegion,
                ...(opts.billingCountry ? { billingCountry: opts.billingCountry } : {}),
            }),
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }
    const body = await readJsonBody(res)
    const { message, code } = extractErrorInfo(body)

    if (res.status === 503) {
        return { kind: "unavailable", message: message || "Organization checkout is not available yet." }
    }
    if (!res.ok) {
        if (code === ORDER_OVER_LIMIT_CODE) return { kind: "over-limit", message: message || OVER_LIMIT_FALLBACK }
        return { kind: "error", message: message || "Could not calculate tax right now." }
    }

    const data = body?.data
    const expected = {
        cycle: opts.cycle,
        people: clampOrgSeats(opts.people),
        serverRegion: opts.serverRegion,
    }
    if (!isRecord(data) || !isValidInvoice(data.invoice, expected)
        || !(data.taxPreview === null || isValidTaxPreview(data.taxPreview))) {
        return { kind: "error", message: "We could not verify this price. Please try again." }
    }
    const expectedInvoice = buildOrgInvoice(expected)
    if (data.invoice.subtotalCents !== expectedInvoice.subtotalCents
        || data.invoice.recurringSubtotalCents !== expectedInvoice.recurringSubtotalCents
        || data.invoice.oneTimeSubtotalCents !== expectedInvoice.oneTimeSubtotalCents
        || data.invoice.items.length !== expectedInvoice.items.length
        || !data.invoice.items.every((item, index) => {
            const expectedItem = expectedInvoice.items[index]
            return item.id === expectedItem.id
                && item.quantity === expectedItem.quantity && item.unitAmountCents === expectedItem.unitAmountCents
                && item.amountCents === expectedItem.amountCents && item.cadence === expectedItem.cadence
        })) {
        return { kind: "error", message: "We could not verify this price. Please try again." }
    }
    return {
        kind: "preview",
        invoice: data.invoice,
        taxPreview: data.taxPreview,
    }
}

export async function requestOrgCheckout(
    authFetch: AuthFetch,
    orgSlug: string,
    opts: { cycle: PricingBillingCycle; people: number; serverRegion: OrgRegion | null }
): Promise<OrgCheckoutResult> {
    let res: Response
    try {
        res = await authFetch(ORG_ENDPOINTS.billingCheckout(orgSlug), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                cycle: opts.cycle,
                people: clampOrgSeats(opts.people),
                serverRegion: opts.serverRegion,
            }),
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }
    const body = await readJsonBody(res)
    const { message, code } = extractErrorInfo(body)

    if (!res.ok) {
        if (code === ORDER_OVER_LIMIT_CODE) return { kind: "over-limit", message: message || OVER_LIMIT_FALLBACK }
        if (code === "BILL_002") {
            return { kind: "already-active", message: message || "This organization already has an active plan." }
        }
        if (res.status === 503) {
            return { kind: "error", message: message || "Organization checkout is not available yet." }
        }
        return { kind: "error", message: message || "We could not open checkout. Please try again in a minute." }
    }

    const url = body?.data?.checkoutUrl
    if (typeof url === "string" && url.startsWith("https://")) {
        return { kind: "redirect", url }
    }
    return { kind: "error", message: "We could not open checkout. Please try again in a minute." }
}

function parseImmediateCharge(raw: unknown): ImmediateCharge | null {
    if (!isRecord(raw) || typeof raw.amount !== "number" || !Number.isFinite(raw.amount)
        || typeof raw.currency !== "string" || !/^[A-Za-z]{3}$/.test(raw.currency)) return null
    const charge = raw as { amount: number; currency: string; tax?: unknown; customerCredits?: unknown }
    if (charge.tax !== undefined && charge.tax !== null && (typeof charge.tax !== "number" || !Number.isFinite(charge.tax))) return null
    if (charge.customerCredits !== undefined && (typeof charge.customerCredits !== "number" || !Number.isFinite(charge.customerCredits))) return null
    return {
        amount: charge.amount,
        currency: charge.currency,
        tax: typeof charge.tax === "number" ? charge.tax : null,
        customerCredits: typeof charge.customerCredits === "number" ? charge.customerCredits : 0,
    }
}

/** `undefined`/`null` means no setup fee; anything malformed is `false` so the caller refuses the response. */
function parseSetupFee(raw: unknown): OrgSetupFee | null | false {
    if (raw === undefined || raw === null) return null
    if (!isRecord(raw) || typeof raw.amountCents !== "number" || !Number.isFinite(raw.amountCents) || raw.amountCents < 0
        || typeof raw.currency !== "string" || !/^[A-Za-z]{3}$/.test(raw.currency)) return false
    return { amountCents: raw.amountCents, currency: raw.currency.toUpperCase() }
}

export async function requestOrgPlanPreview(
    authFetch: AuthFetch,
    orgSlug: string,
    opts: { people: number; serverRegion: OrgRegion | null }
): Promise<OrgPlanPreviewResult> {
    const people = clampOrgSeats(opts.people)
    let res: Response
    try {
        res = await authFetch(ORG_ENDPOINTS.billingPlanPreview(orgSlug), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ people, serverRegion: opts.serverRegion }),
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }
    const body = await readJsonBody(res)
    const { message, code } = extractErrorInfo(body)
    if (!res.ok) {
        if (code === ORDER_OVER_LIMIT_CODE) return { kind: "over-limit", message: message || OVER_LIMIT_FALLBACK }
        return { kind: "error", message: message || "We could not check the price of this change. Please try again." }
    }

    const data = body?.data
    const charge = isRecord(data) ? parseImmediateCharge(data.immediateCharge) : null
    const setupFee = isRecord(data) ? parseSetupFee(data.setupFee) : null
    if (!isRecord(data) || setupFee === false || (data.cycle !== "monthly" && data.cycle !== "annual")
        || data.people !== people || data.seatLimit !== people
        || !(data.serverRegion === null || isOrgRegion(data.serverRegion))
        || data.serverRegion !== opts.serverRegion
        || !(data.nextBillingDate === null || typeof data.nextBillingDate === "string")
        || !charge) {
        return { kind: "error", message: "We could not verify this price. Please try again." }
    }
    return {
        kind: "preview",
        cycle: data.cycle,
        people: data.people,
        seatLimit: data.seatLimit,
        serverRegion: data.serverRegion,
        immediateCharge: charge,
        setupFee,
        nextBillingDate: data.nextBillingDate,
    }
}

export async function requestOrgPlanChange(
    authFetch: AuthFetch,
    orgSlug: string,
    opts: { people: number; serverRegion: OrgRegion | null }
): Promise<OrgPlanChangeResult> {
    const people = clampOrgSeats(opts.people)
    let res: Response
    try {
        res = await authFetch(ORG_ENDPOINTS.billingPlanChange(orgSlug), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ people, serverRegion: opts.serverRegion }),
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }
    const body = await readJsonBody(res)
    const { message, code } = extractErrorInfo(body)
    if (!res.ok) {
        if (code === ORDER_OVER_LIMIT_CODE) return { kind: "over-limit", message: message || OVER_LIMIT_FALLBACK }
        return { kind: "error", message: message || "We could not update your plan right now. Please try again." }
    }

    const data = body?.data
    const setupFee = isRecord(data) ? parseSetupFee(data.setupFee) : null
    if (!isRecord(data) || setupFee === false || data.people !== people || data.seatLimit !== people
        || !(data.serverRegion === null || isOrgRegion(data.serverRegion))
        || data.serverRegion !== opts.serverRegion
        || !(data.paymentLink === null || typeof data.paymentLink === "string")) {
        return { kind: "error", message: "We could not verify the plan change. Please try again." }
    }
    const paymentLink = typeof data.paymentLink === "string" ? data.paymentLink.trim() : ""
    if (paymentLink) {
        if (paymentLink.startsWith("https://")) {
            return { kind: "redirect", url: paymentLink }
        }
        return { kind: "error", message: "We could not open the payment page. Please try again." }
    }

    return { kind: "pending", people: data.people, seatLimit: data.seatLimit, serverRegion: data.serverRegion, setupFee }
}

export async function requestOrgBillingPortal(
    authFetch: AuthFetch,
    orgSlug: string
): Promise<OrgBillingPortalResult> {
    let res: Response
    try {
        res = await authFetch(ORG_ENDPOINTS.billingPortal(orgSlug), {
            method: "POST",
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }
    const body = await readJsonBody(res)
    const { message } = extractErrorInfo(body)
    if (!res.ok) {
        return { kind: "error", message: message || "We could not open billing management right now." }
    }

    const url = body?.data?.url
    if (typeof url === "string" && url.startsWith("https://")) {
        return { kind: "redirect", url }
    }
    return { kind: "error", message: "We could not open billing management. Please try again in a minute." }
}

export function orgCheckoutReturnTarget(orgSlug: string, params: URLSearchParams): string {
    const status = (params.get("status") || "").toLowerCase().replace(/[^a-z_]/g, "").slice(0, 40)
    return `/org/${encodeURIComponent(orgSlug)}/settings?billing=organization${status ? `&status=${status}` : ""}`
}
