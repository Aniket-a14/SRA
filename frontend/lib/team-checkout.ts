import type { PricingBillingCycle } from "@/content/pricing"

/** Path of the in-app page that opens a Team checkout, so sign-in can send the buyer back to it. */
export function teamUpgradePath(cycle: PricingBillingCycle): string {
    return `/settings/upgrade?cycle=${cycle}`
}

/** Anything but "monthly" is annual, the default on the pricing page. */
export function parseBillingCycle(raw: string | null | undefined): PricingBillingCycle {
    return raw === "monthly" ? "monthly" : "annual"
}

export type TeamCheckoutResult =
    | { kind: "redirect"; url: string }
    | { kind: "signin" }
    | { kind: "already-team" }
    | { kind: "error"; message: string }

type AuthFetch = (url: string, options?: RequestInit) => Promise<Response>

/**
 * Asks the backend for a Dodo checkout session tied to the signed-in account (POST
 * /settings/billing/checkout) and says what the page should do next.
 */
export async function requestTeamCheckout(
    authFetch: AuthFetch,
    cycle: PricingBillingCycle,
    backendUrl: string | undefined = process.env.NEXT_PUBLIC_BACKEND_URL
): Promise<TeamCheckoutResult> {
    let res: Response
    try {
        res = await authFetch(`${backendUrl}/settings/billing/checkout`, {
            method: "POST",
            body: JSON.stringify({ cycle }),
        })
    } catch {
        return { kind: "error", message: "We could not reach the server. Check your connection and try again." }
    }

    if (res.status === 401) return { kind: "signin" }
    if (res.status === 409) return { kind: "already-team" }
    if (res.status === 503) {
        return { kind: "error", message: "Team checkout is not open yet. Please try again later." }
    }

    let body: { data?: { checkoutUrl?: unknown } } | null = null
    try {
        body = await res.json()
    } catch {
        body = null
    }
    const url = body?.data?.checkoutUrl
    // Only ever send the buyer to an https page.
    if (res.ok && typeof url === "string" && url.startsWith("https://")) {
        return { kind: "redirect", url }
    }
    return { kind: "error", message: "We could not open checkout. Please try again in a minute." }
}

/**
 * Leaves for Dodo with replace(), not assign(): the upgrade page must not stay in history, or
 * Back on Dodo's page would load it again and open another checkout session at once.
 */
export function openCheckout(url: string, location: Pick<Location, "replace"> = window.location): void {
    location.replace(url)
}

/**
 * Where /settings/upgrade/done sends the buyer. Dodo appends subscription_id, status and the
 * buyer's email to the return URL; only the status is kept, so the email leaves the address bar.
 */
export function checkoutReturnTarget(params: URLSearchParams): string {
    const status = (params.get("status") || "").toLowerCase().replace(/[^a-z_]/g, "").slice(0, 40)
    return `/settings?billing=team${status ? `&status=${status}` : ""}`
}

/**
 * What to tell a buyer who comes back from Dodo to /settings?billing=team. Dodo adds a status to
 * the return address; Team turns on when the payment webhook arrives, usually within a minute.
 */
export function describeCheckoutReturn(params: URLSearchParams): { tone: "success" | "info" | "error"; text: string } | null {
    if (params.get("billing") !== "team") return null
    const status = (params.get("status") || "").toLowerCase()
    if (["failed", "cancelled", "canceled", "expired"].includes(status)) {
        return { tone: "error", text: "Your payment did not go through, so nothing was charged. You can try again from the pricing page." }
    }
    if (status === "succeeded" || status === "active") {
        return {
            tone: "success",
            text: "Thank you. Team turns on as soon as the payment is confirmed, usually within a minute. Refresh this page if your plan below still says Personal.",
        }
    }
    // Missing, processing, requires_* and anything new: not known to be paid yet (Dodo's own
    // advice is to treat a missing status as unknown).
    return {
        tone: "info",
        text: "Your payment is still being processed. Team turns on once it is confirmed. Refresh this page in a few minutes to check.",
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
    if (res.status === 409) {
        return { kind: "error", message: "No Team subscription is linked to this account." }
    }
    if (res.status === 503) {
        return { kind: "error", message: "Billing management is not available right now. Please try again later." }
    }

    let body: { data?: { url?: unknown } } | null = null
    try {
        body = await res.json()
    } catch {
        body = null
    }
    const url = body?.data?.url
    // Only ever send the user to an https page.
    if (res.ok && typeof url === "string" && url.startsWith("https://")) {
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
