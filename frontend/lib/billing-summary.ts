import { PRICING_TIERS, type PricingTier } from "@/content/pricing"
import { describeTrialLeft, type PlanUsage } from "@/lib/plan-usage"

export type PlanId = PricingTier["id"]

const PLAN_IDS: Record<PlanUsage["plan"], PlanId> = {
    PERSONAL: "personal",
    PRO: "pro",
    TEAM: "team",
    ORGANIZATION: "organization",
}

const NEXT_PLAN: Record<PlanId, PlanId | null> = {
    personal: "pro",
    pro: "team",
    team: "organization",
    organization: null,
}

export const tierFor = (id: PlanId): PricingTier => {
    const tier = PRICING_TIERS.find((t) => t.id === id)
    if (!tier) throw new Error(`Unknown plan: ${id}`)
    return tier
}

export const currentTier = (usage: PlanUsage): PricingTier => tierFor(PLAN_IDS[usage.plan])

/** The next plan up, or null on the top one. */
export const nextTier = (usage: PlanUsage): PricingTier | null => {
    const next = NEXT_PLAN[PLAN_IDS[usage.plan]]
    return next ? tierFor(next) : null
}

/** "14 Jan 2027". UTC, so the same instant reads the same for everyone. */
export function formatBillingDate(iso: string): string | null {
    const date = new Date(iso)
    if (!Number.isFinite(date.getTime())) return null
    return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

export type PlanStatus =
    | { kind: "free"; label: string }
    | { kind: "active"; label: string }
    | { kind: "trial"; label: string }
    | { kind: "overdue"; label: string }

/** The chip on the plan card. */
export function describePlanStatus(usage: PlanUsage, now: number = Date.now()): PlanStatus {
    if (usage.plan === "PERSONAL") return { kind: "free", label: "Free" }
    if (usage.trialEndsAt) {
        return { kind: "trial", label: describeTrialLeft(usage.trialEndsAt, now) ?? "Trial ended" }
    }
    if (usage.periodEnd && new Date(usage.periodEnd).getTime() <= now) {
        return { kind: "overdue", label: "Payment due" }
    }
    return { kind: "active", label: "Active" }
}

/** Honest about what is known: the date the paid period runs to, not a promise it renews. */
export function describePaidThrough(usage: PlanUsage, now: number = Date.now()): { label: string; value: string } | null {
    if (usage.plan === "PERSONAL" || usage.plan === "ORGANIZATION" || !usage.periodEnd) return null
    const date = formatBillingDate(usage.periodEnd)
    if (!date) return null
    return new Date(usage.periodEnd).getTime() > now
        ? { label: "Paid through", value: date }
        : { label: "Period ended", value: date }
}

export interface Meter {
    id: "analyses" | "seats" | "viewers"
    label: string
    used: number
    limit: number
    /** 0 to 100, never above. */
    percent: number
    caption: string
}

const percentOf = (used: number, limit: number) => (limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0)

/** The usage bars worth showing for this plan. Plans with no daily limit have none for analyses. */
export function usageMeters(usage: PlanUsage): Meter[] {
    const meters: Meter[] = []
    if (usage.plan === "PERSONAL" && usage.limit !== null && usage.used !== null) {
        meters.push({
            id: "analyses",
            label: "Analyses today",
            used: usage.used,
            limit: usage.limit,
            percent: percentOf(usage.used, usage.limit),
            caption: `${usage.used} of ${usage.limit} used`,
        })
    }
    if (usage.plan === "TEAM" && usage.teamSeats) {
        const { used, limit, viewersUsed, viewersLimit } = usage.teamSeats
        meters.push(
            { id: "seats", label: "Seats", used, limit, percent: percentOf(used, limit), caption: `${used} of ${limit} used` },
            { id: "viewers", label: "Free viewers", used: viewersUsed, limit: viewersLimit, percent: percentOf(viewersUsed, viewersLimit), caption: `${viewersUsed} of ${viewersLimit} used` },
        )
    }
    return meters
}

/** Price line for the plan card. */
export function describePlanPrice(tier: PricingTier): { amount: string; note: string } {
    if (tier.monthlyPrice === 0) return { amount: "$0", note: "free forever" }
    if (tier.customPriceLabel) return { amount: `$${tier.monthlyPrice}`, note: "a month, then by people" }
    return { amount: `$${tier.monthlyPrice}`, note: tier.annualPrice < tier.monthlyPrice ? `a month, or $${tier.annualPrice} billed yearly` : "a month" }
}
