import { describe, expect, it } from "vitest"
import { describeNextSlot, describePlanUsage, type PlanUsage } from "@/lib/plan-usage"

const NOW = Date.parse("2026-12-09T12:00:00.000Z")
const personal = (over: Partial<PlanUsage> = {}): PlanUsage => ({
    plan: "PERSONAL", unlimited: false, limit: 3, used: 1, remaining: 2, resetsAt: null, ...over,
})

describe("describePlanUsage", () => {
    it("says how many are left on Personal", () => {
        expect(describePlanUsage(personal(), NOW)).toEqual({
            kind: "remaining",
            text: "2 of 3 analyses left today on the Personal plan.",
        })
    })

    it("says when the next one opens once all 3 are used", () => {
        const notice = describePlanUsage(
            personal({ used: 3, remaining: 0, resetsAt: new Date(NOW + 5 * 3600_000).toISOString() }),
            NOW
        )
        expect(notice.kind).toBe("exhausted")
        expect(notice).toMatchObject({ text: expect.stringContaining("used your 3 analyses for today") })
        expect(notice).toMatchObject({ text: expect.stringContaining("in about 5 hours") })
    })

    it("shows nothing for Team, Organization or when the plan is unknown", () => {
        expect(describePlanUsage({ plan: "TEAM", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null }, NOW)).toEqual({ kind: "none" })
        expect(describePlanUsage({ plan: "ORGANIZATION", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null }, NOW)).toEqual({ kind: "none" })
        expect(describePlanUsage(null, NOW)).toEqual({ kind: "none" })
    })
})

describe("describeNextSlot", () => {
    it("uses minutes under an hour and hours above it, never zero", () => {
        expect(describeNextSlot(new Date(NOW + 40 * 60_000).toISOString(), NOW)).toBe("in 40 minutes")
        expect(describeNextSlot(new Date(NOW + 61 * 60_000).toISOString(), NOW)).toBe("in about 2 hours")
        expect(describeNextSlot(new Date(NOW + 10_000).toISOString(), NOW)).toBe("in a few minutes")
        expect(describeNextSlot(null, NOW)).toBe("later today")
    })
})
