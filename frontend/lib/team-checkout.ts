import type { PaidPricingPlan, PricingBillingCycle } from "@/content/pricing"

export type UpgradePlanTier = PaidPricingPlan

export const TEAM_BASE_SEATS = 5
export const MAX_EXTRA_SEATS = 50

export function parsePlanTier(raw: string | null | undefined): UpgradePlanTier {
    return raw === "pro" ? "pro" : "team"
}

export function clampExtraSeats(raw: number | string | null | undefined): number {
    const n = Number(raw)
    if (!Number.isFinite(n)) return 0
    return Math.min(MAX_EXTRA_SEATS, Math.max(0, Math.trunc(n)))
}

/** Path of the in-app page that opens a Pro or Team upgrade, so sign-in can send the buyer back to it. */
export function teamUpgradePath(cycle?: PricingBillingCycle, plan?: UpgradePlanTier): string {
    const params = new URLSearchParams()
    if (plan) params.set("plan", plan)
    if (cycle) params.set("cycle", cycle)
    const qs = params.toString()
    return qs ? `/settings/upgrade?${qs}` : "/settings/upgrade"
}

/** Anything but "monthly" is annual, the default on the pricing page. */
export function parseBillingCycle(raw: string | null | undefined): PricingBillingCycle {
    return raw === "monthly" ? "monthly" : "annual"
}

export type TeamCheckoutResult =
    | { kind: "redirect"; url: string }
    | { kind: "signin" }
    | { kind: "already-team"; message?: string }
    | { kind: "error"; message: string }

export interface ImmediateCharge {
    amount: number
    currency: string
    tax: number | null
    customerCredits: number
}

/**
 * What a change of plan costs right now, from Dodo's own preview, and the credit it brings. A
 * downgrade can leave the customer owed money: that is shown as a credit, never as "Nothing is due".
 */
export function describeImmediateCharge(charge: ImmediateCharge): string {
    const credit = charge.customerCredits > 0 ? formatChargeAmount(charge.customerCredits, charge.currency) : null
    if (charge.amount <= 0) {
        return credit
            ? `You will be credited ${credit}. Nothing is due today, and the credit is taken off your next bills.`
            : "Nothing is due today."
    }
    const due = `Due today: ${formatChargeAmount(charge.amount, charge.currency)}`
    return credit ? `${due}, after a credit of ${credit}.` : due
}

export type ProToTeamPreviewResult =
    | {
        kind: "preview"
        cycle: PricingBillingCycle
        extraSeats: number
        seatLimit: number
        immediateCharge: ImmediateCharge | null
        nextBillingDate: string | null
    }
    | { kind: "signin" }
    | { kind: "already-team"; message?: string }
    | { kind: "error"; message: string }

export type ProToTeamUpgradeResult =
    | { kind: "upgraded"; plan: "TEAM"; extraSeats: number }
    | { kind: "redirect"; url: string }
    | { kind: "signin" }
    | { kind: "already-team"; message?: string }
    | { kind: "error"; message: string }

export type TeamSeatsPreviewResult =
    | {
        kind: "preview"
        extraSeats: number
        seatLimit: number
        immediateCharge: ImmediateCharge | null
        nextBillingDate: string | null
    }
    | { kind: "signin" }
    | { kind: "error"; message: string }

export type TeamSeatsChangeResult =
    | { kind: "pending"; extraSeats: number; limit: number }
    | { kind: "redirect"; url: string }
    | { kind: "signin" }
    | { kind: "error"; message: string }

export interface CheckoutRequestOptions {
    plan?: UpgradePlanTier
    cycle: PricingBillingCycle
    extraSeats?: number
    backendUrl?: string | undefined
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
        return await res.json() as ParsedResponseBody | null
    } catch {
        return null
    }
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

const ZERO_DECIMAL_CURRENCIES = new Set([
    "BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"
])

export function formatChargeAmount(amountMinor: number, currency: string = "USD"): string {
    const code = (currency || "USD").trim().toUpperCase() || "USD"
    const divisor = ZERO_DECIMAL_CURRENCIES.has(code) ? 1 : 100
    const major = amountMinor / divisor
    try {
        return new Intl.NumberFormat("en-US", { style: "currency", currency: code }).format(major)
    } catch {
        return `${major.toFixed(divisor === 1 ? 0 : 2)} ${code}`
    }
}

/**
 * Asks the backend for a Dodo checkout session tied to the signed-in account (POST
 * /settings/billing/checkout) and says what the page should do next.
 */
export async function requestTeamCheckout(
    authFetch: AuthFetch,
    cycleOrOptions: PricingBillingCycle | CheckoutRequestOptions,
    backendUrlArg?: string | undefined
): Promise<TeamCheckoutResult> {
    const legacyCall = typeof cycleOrOptions === "string"
    const cycle: PricingBillingCycle = legacyCall ? cycleOrOptions : cycleOrOptions.cycle
    const plan: UpgradePlanTier = legacyCall ? "team" : (cycleOrOptions.plan ?? "team")
    const planLabel = plan === "pro" ? "Pro" : "Team"
    const extraSeats = legacyCall ? 0 : clampExtraSeats(cycleOrOptions.extraSeats)
    const backendUrl = (legacyCall ? backendUrlArg : cycleOrOptions.backendUrl) ?? process.env.NEXT_PUBLIC_BACKEND_URL

    const payload = legacyCall
        ? { cycle }
        : plan === "team"
            ? { plan, cycle, extraSeats }
            : { plan, cycle }

    let res: Response
    try {
        res = await authFetch(`${backendUrl}/settings/billing/checkout`, {
            method: "POST",
            body: JSON.stringify(payload),
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }

    const body = await readJsonBody(res)
    const { message: serverMessage, code: errorCode } = extractErrorInfo(body)

    if (!res.ok) {
        if (errorCode === "BILL_002") {
            return serverMessage ? { kind: "already-team", message: serverMessage } : { kind: "already-team" }
        }
        if (res.status === 503) {
            return { kind: "error", message: serverMessage || `${planLabel} checkout is not open yet. Please try again later.` }
        }
        return { kind: "error", message: serverMessage || "We could not open checkout. Please try again in a minute." }
    }

    const url = body?.data?.checkoutUrl
    // Only ever send the buyer to an https page.
    if (typeof url === "string" && url.startsWith("https://")) {
        return { kind: "redirect", url }
    }
    return { kind: "error", message: "We could not open checkout. Please try again in a minute." }
}

function parseImmediateCharge(raw: unknown): ImmediateCharge | null {
    const charge = raw as { amount?: unknown; currency?: unknown; tax?: unknown; customerCredits?: unknown } | null | undefined
    if (!charge || typeof charge.amount !== "number" || typeof charge.currency !== "string") return null
    return {
        amount: charge.amount,
        currency: charge.currency,
        tax: typeof charge.tax === "number" ? charge.tax : null,
        customerCredits: typeof charge.customerCredits === "number" ? charge.customerCredits : 0,
    }
}

/**
 * Fetches the prorated upgrade charge preview for an active Pro subscriber before upgrading to Team.
 */
export async function requestProToTeamPreview(
    authFetch: AuthFetch,
    options: { extraSeats?: number; backendUrl?: string | undefined } = {}
): Promise<ProToTeamPreviewResult> {
    const extraSeats = clampExtraSeats(options.extraSeats)
    const backendUrl = options.backendUrl ?? process.env.NEXT_PUBLIC_BACKEND_URL

    let res: Response
    try {
        res = await authFetch(`${backendUrl}/settings/billing/upgrade/preview`, {
            method: "POST",
            body: JSON.stringify({ extraSeats }),
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }

    const body = await readJsonBody(res)
    const { message: serverMessage, code: errorCode } = extractErrorInfo(body)

    if (!res.ok) {
        if (errorCode === "BILL_002") {
            return serverMessage ? { kind: "already-team", message: serverMessage } : { kind: "already-team" }
        }
        return { kind: "error", message: serverMessage || "We could not preview your upgrade right now. Please try again." }
    }

    const data = body?.data
    const cycle: PricingBillingCycle = data?.cycle === "monthly" ? "monthly" : "annual"
    const resolvedSeats = typeof data?.extraSeats === "number" ? data.extraSeats : extraSeats
    const seatLimit = typeof data?.seatLimit === "number" ? data.seatLimit : TEAM_BASE_SEATS + resolvedSeats
    const immediateCharge = parseImmediateCharge(data?.immediateCharge)
    const nextBillingDate = typeof data?.nextBillingDate === "string" ? data.nextBillingDate : null

    return {
        kind: "preview",
        cycle,
        extraSeats: resolvedSeats,
        seatLimit,
        immediateCharge,
        nextBillingDate,
    }
}

/**
 * Upgrades an active Pro subscriber directly to Team on their existing Dodo subscription.
 * The billing cycle is determined server-side from the subscriber's existing subscription.
 */
export async function requestProToTeamUpgrade(
    authFetch: AuthFetch,
    options: { extraSeats?: number; backendUrl?: string | undefined }
): Promise<ProToTeamUpgradeResult> {
    const extraSeats = clampExtraSeats(options.extraSeats)
    const backendUrl = options.backendUrl ?? process.env.NEXT_PUBLIC_BACKEND_URL

    let res: Response
    try {
        res = await authFetch(`${backendUrl}/settings/billing/upgrade`, {
            method: "POST",
            body: JSON.stringify({ extraSeats }),
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }

    const body = await readJsonBody(res)
    const { message: serverMessage, code: errorCode } = extractErrorInfo(body)

    if (!res.ok) {
        if (errorCode === "BILL_002") {
            return serverMessage ? { kind: "already-team", message: serverMessage } : { kind: "already-team" }
        }
        if (res.status === 503) {
            return { kind: "error", message: serverMessage || "Team upgrade is not open yet. Please try again later." }
        }
        return { kind: "error", message: serverMessage || "We could not upgrade your plan right now. Please try again." }
    }

    const paymentLink = typeof body?.data?.paymentLink === "string" ? body.data.paymentLink.trim() : ""
    if (paymentLink) {
        if (paymentLink.startsWith("https://")) {
            return { kind: "redirect", url: paymentLink }
        }
        return { kind: "error", message: "We could not open the payment page. Please try again." }
    }

    const parsedExtra = typeof body?.data?.extraSeats === "number" ? body.data.extraSeats : extraSeats
    return { kind: "upgraded", plan: "TEAM", extraSeats: parsedExtra }
}

/**
 * Asks what a seat change would charge today (POST /settings/billing/team-seats/preview). Charges
 * nothing; the card shows the amount and sends the real change only after Confirm.
 */
export async function requestTeamSeatsPreview(
    authFetch: AuthFetch,
    extraSeatsInput: number,
    backendUrl: string | undefined = process.env.NEXT_PUBLIC_BACKEND_URL
): Promise<TeamSeatsPreviewResult> {
    const extraSeats = clampExtraSeats(extraSeatsInput)
    let res: Response
    try {
        res = await authFetch(`${backendUrl}/settings/billing/team-seats/preview`, {
            method: "POST",
            body: JSON.stringify({ extraSeats }),
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }

    const body = await readJsonBody(res)
    const { message: serverMessage } = extractErrorInfo(body)
    if (!res.ok) {
        return { kind: "error", message: serverMessage || "We could not check the price of this change. Please try again." }
    }

    const data = body?.data
    const resolvedSeats = typeof data?.extraSeats === "number" ? data.extraSeats : extraSeats
    return {
        kind: "preview",
        extraSeats: resolvedSeats,
        seatLimit: typeof data?.seatLimit === "number" ? data.seatLimit : TEAM_BASE_SEATS + resolvedSeats,
        immediateCharge: parseImmediateCharge(data?.immediateCharge),
        nextBillingDate: typeof data?.nextBillingDate === "string" ? data.nextBillingDate : null,
    }
}

/**
 * Updates the paid extra seat count on an active Team subscription. Call only after the buyer
 * confirmed the amount from requestTeamSeatsPreview: this charges at once.
 */
export async function requestTeamSeatsChange(
    authFetch: AuthFetch,
    extraSeatsInput: number,
    backendUrl: string | undefined = process.env.NEXT_PUBLIC_BACKEND_URL
): Promise<TeamSeatsChangeResult> {
    const extraSeats = clampExtraSeats(extraSeatsInput)
    let res: Response
    try {
        res = await authFetch(`${backendUrl}/settings/billing/team-seats`, {
            method: "POST",
            body: JSON.stringify({ extraSeats }),
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }

    const body = await readJsonBody(res)
    const { message: serverMessage } = extractErrorInfo(body)

    if (!res.ok) {
        return { kind: "error", message: serverMessage || "We could not update extra seats right now. Please try again." }
    }

    const paymentLink = typeof body?.data?.paymentLink === "string" ? body.data.paymentLink.trim() : ""
    if (paymentLink) {
        if (paymentLink.startsWith("https://")) {
            return { kind: "redirect", url: paymentLink }
        }
        return { kind: "error", message: "We could not open the payment page. Please try again." }
    }

    const nextExtra = typeof body?.data?.extraSeats === "number" ? body.data.extraSeats : extraSeats
    const limit = typeof body?.data?.seatLimit === "number"
        ? body.data.seatLimit
        : typeof body?.data?.limit === "number"
            ? body.data.limit
            : TEAM_BASE_SEATS + nextExtra
    return { kind: "pending", extraSeats: nextExtra, limit }
}

/**
 * Leaves for Dodo with replace(), not assign(): the upgrade page must not stay in history, or
 * Back on Dodo's page would load it again and open another checkout session at once.
 */
export function openCheckout(url: string, location: Pick<Location, "replace"> = window.location): void {
    if (!url.startsWith("https://")) return
    location.replace(url)
}

/**
 * Where /settings/upgrade/done/<plan> sends the buyer. Dodo appends subscription_id, status and the
 * buyer's email to the return URL; only the status is kept, so the email leaves the address bar.
 * The plan comes from the path and must be pro or team; anything else (or the old /done address)
 * becomes "plan", which Settings shows without naming a plan.
 */
export function checkoutReturnTarget(params: URLSearchParams, plan?: string): string {
    const billing = plan === "pro" || plan === "team" || plan === "organization" ? plan : "plan"
    const status = (params.get("status") || "").toLowerCase().replace(/[^a-z_]/g, "").slice(0, 40)
    return `/settings?billing=${billing}${status ? `&status=${status}` : ""}`
}

const RETURN_PLAN_NAMES = new Map([
    ["pro", "Pro"],
    ["team", "Team"],
    ["organization", "Organization"],
    ["plan", "Your new plan"],
])

/**
 * What to tell a buyer who comes back from Dodo to /settings?billing=team. Dodo adds a status to
 * the return address; Team turns on when the payment webhook arrives, usually within a minute.
 */
export function describeCheckoutReturn(params: URLSearchParams): { tone: "success" | "info" | "error"; text: string } | null {
    const planName = RETURN_PLAN_NAMES.get(params.get("billing") || "")
    if (!planName) return null
    const status = (params.get("status") || "").toLowerCase()
    if (["failed", "cancelled", "canceled", "expired"].includes(status)) {
        const where = params.get("billing") === "organization" ? "from Billing below" : "from the pricing page"
        return { tone: "error", text: `Your payment did not go through, so nothing was charged. You can try again ${where}.` }
    }
    if (status === "succeeded" || status === "active") {
        return {
            tone: "success",
            text: `Thank you. ${planName} turns on as soon as the payment is confirmed, usually within a minute. Refresh this page if your plan below has not changed yet.`,
        }
    }
    // Missing, processing, requires_* and anything new: not known to be paid yet (Dodo's own
    // advice is to treat a missing status as unknown).
    return {
        tone: "info",
        text: `Your payment is still being processed. ${planName} turns on once it is confirmed. Refresh this page in a few minutes to check.`,
    }
}

export type BillingPortalResult =
    | { kind: "redirect"; url: string }
    | { kind: "signin" }
    | { kind: "error"; message: string }

/**
 * Asks the backend for a hosted Dodo customer portal link for the signed-in user's Team
 * subscription (POST /settings/billing/portal).
 */
export async function requestBillingPortal(
    authFetch: AuthFetch,
    backendUrl: string | undefined = process.env.NEXT_PUBLIC_BACKEND_URL
): Promise<BillingPortalResult> {
    let res: Response
    try {
        res = await authFetch(`${backendUrl}/settings/billing/portal`, {
            method: "POST",
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }
    const body = await readJsonBody(res)
    const { message: serverMessage } = extractErrorInfo(body)

    if (res.status === 409) {
        return { kind: "error", message: serverMessage || "No Team subscription is linked to this account." }
    }
    if (res.status === 503) {
        return { kind: "error", message: serverMessage || "Billing management is not available right now. Please try again later." }
    }
    if (!res.ok) {
        return { kind: "error", message: serverMessage || "We could not open billing management. Please try again in a minute." }
    }

    const url = body?.data?.url
    // Only ever send the user to an https page.
    if (typeof url === "string" && url.startsWith("https://")) {
        return { kind: "redirect", url }
    }
    return { kind: "error", message: "We could not open billing management. Please try again in a minute." }
}

/**
 * Leaves for the Dodo customer portal with assign(), so Back returns to Settings.
 */
export function openBillingPortal(url: string, location: Pick<Location, "assign"> = window.location): void {
    if (!url.startsWith("https://")) return
    location.assign(url)
}
