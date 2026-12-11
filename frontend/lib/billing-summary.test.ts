import { describe, expect, it } from "vitest"
import type { PlanUsage } from "@/lib/plan-usage"
import {
    currentTier,
    describePaidThrough,
    describePlanPrice,
    describePlanStatus,
    formatBillingDate,
    nextTier,
    tierFor,
    usageMeters,
} from "@/lib/billing-summary"

const NOW = Date.parse("2026-12-11T10:00:00Z")
const base: PlanUsage = { plan: "PRO", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null }

describe("billing summary", () => {
    it("walks the ladder one plan at a time and stops at Organization", () => {
        expect(nextTier({ ...base, plan: "PERSONAL" })?.id).toBe("pro")
        expect(nextTier({ ...base, plan: "PRO" })?.id).toBe("team")
        expect(nextTier({ ...base, plan: "TEAM" })?.id).toBe("organization")
        expect(nextTier({ ...base, plan: "ORGANIZATION" })).toBeNull()
        expect(currentTier({ ...base, plan: "TEAM" }).name).toBe("Team")
    })

    it("formats dates in UTC so everyone reads the same day", () => {
        expect(formatBillingDate("2027-01-14T23:30:00Z")).toBe("14 Jan 2027")
        expect(formatBillingDate("nonsense")).toBeNull()
    })

    it("says paid through while the period runs and period ended after, never promising a renewal", () => {
        expect(describePaidThrough({ ...base, periodEnd: "2027-01-14T00:00:00Z" }, NOW)).toEqual({ label: "Paid through", value: "14 Jan 2027" })
        expect(describePaidThrough({ ...base, periodEnd: "2026-12-01T00:00:00Z" }, NOW)).toEqual({ label: "Period ended", value: "1 Dec 2026" })
        expect(describePaidThrough({ ...base, periodEnd: null }, NOW)).toBeNull()
        expect(describePaidThrough({ ...base, plan: "PERSONAL", periodEnd: "2027-01-14T00:00:00Z" }, NOW)).toBeNull()
        expect(describePaidThrough({ ...base, plan: "ORGANIZATION", periodEnd: "2027-01-14T00:00:00Z" }, NOW)).toBeNull()
    })

    it("labels the plan status", () => {
        expect(describePlanStatus({ ...base, plan: "PERSONAL" }, NOW)).toEqual({ kind: "free", label: "Free" })
        expect(describePlanStatus({ ...base, periodEnd: "2027-01-14T00:00:00Z" }, NOW).kind).toBe("active")
        expect(describePlanStatus({ ...base, periodEnd: null }, NOW).kind).toBe("active")
        expect(describePlanStatus({ ...base, periodEnd: "2026-12-01T00:00:00Z" }, NOW)).toEqual({ kind: "overdue", label: "Payment due" })
        expect(describePlanStatus({ ...base, plan: "ORGANIZATION", trialEndsAt: "2026-12-14T10:00:00Z" }, NOW)).toEqual({ kind: "trial", label: "3 days left" })
    })

    it("shows the daily bar only for Personal and seat bars only for Team", () => {
        expect(usageMeters({ ...base, plan: "PERSONAL", unlimited: false, limit: 3, used: 2, remaining: 1 })).toMatchObject([
            { id: "analyses", used: 2, limit: 3, percent: 67, caption: "2 of 3 used" },
        ])
        expect(usageMeters(base)).toEqual([])
        const team = usageMeters({ ...base, plan: "TEAM", teamSeats: { used: 5, limit: 5, extraSeats: 0, viewersUsed: 4, viewersLimit: 20 } })
        expect(team.map((m) => [m.id, m.percent])).toEqual([["seats", 100], ["viewers", 20]])
    })

    it("never lets a bar pass 100 or divide by zero", () => {
        const m = usageMeters({ ...base, plan: "TEAM", teamSeats: { used: 9, limit: 5, extraSeats: 0, viewersUsed: 0, viewersLimit: 0 } })
        expect(m.map((x) => x.percent)).toEqual([100, 0])
    })

    it("prices from the same catalog as the pricing page", () => {
        expect(describePlanPrice(tierFor("pro"))).toEqual({ amount: "$12", note: "a month, or $10 billed yearly" })
        expect(describePlanPrice(tierFor("personal"))).toEqual({ amount: "$0", note: "free forever" })
        expect(describePlanPrice(tierFor("organization")).amount).toBe("$79")
    })
})
