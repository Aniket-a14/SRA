import { describe, expect, it } from "vitest"
import { describeNextSlot, describeOrgTrial, describePlanUsage,
    suiteNeedsUpgrade, describeTrialLeft, type PlanUsage } from "@/lib/plan-usage"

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

describe("organization trial", () => {
    const inDays = (d: number) => new Date(NOW + d * 86_400_000).toISOString()

    it("counts days left, and says less than a day near the end", () => {
        expect(describeTrialLeft(inDays(3), NOW)).toBe("3 days left")
        expect(describeTrialLeft(inDays(1), NOW)).toBe("1 day left")
        expect(describeTrialLeft(new Date(NOW + 5 * 3600_000).toISOString(), NOW)).toBe("less than a day left")
        expect(describeTrialLeft(inDays(-1), NOW)).toBeNull()
    })

    it("tells a trial member how long unlimited access lasts", () => {
        const notice = describePlanUsage(
            { plan: "ORGANIZATION", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null, trialEndsAt: inDays(4) },
            NOW
        )
        expect(notice).toEqual({ kind: "trial", text: "Your organization's free trial: 4 days left. Unlimited analyses until then." })
    })

    it("says nothing for a paid organization (no trial end)", () => {
        expect(describePlanUsage({ plan: "ORGANIZATION", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null, trialEndsAt: null }, NOW)).toEqual({ kind: "none" })
    })

    it("describes the billing card: trial running, trial ended, and paid", () => {
        expect(describeOrgTrial({ status: "TRIALING", trialEndsAt: inDays(6) }, NOW)).toMatch(/Free trial: 6 days left/)
        expect(describeOrgTrial({ status: "TRIALING", trialEndsAt: inDays(-2) }, NOW)).toMatch(/Free trial ended/)
        expect(describeOrgTrial({ status: "ACTIVE", trialEndsAt: inDays(-2) }, NOW)).toBeNull()
        expect(describeOrgTrial({ status: "MANUAL", trialEndsAt: inDays(2) }, NOW)).toBeNull()
        expect(describeOrgTrial(null, NOW)).toBeNull()
    })
})

describe("suiteNeedsUpgrade", () => {
    it("is true for a known Personal plan in the person's own workspace", () => {
        expect(suiteNeedsUpgrade(personal())).toBe(true)
    })

    it("is false for Pro, Team, Organization and trial access", () => {
        for (const plan of ["PRO", "TEAM", "ORGANIZATION"] as const) {
            expect(suiteNeedsUpgrade(personal({ plan, unlimited: true, limit: null, used: null, remaining: null }))).toBe(false)
        }
    })

    it("does not guess before the plan is known, or inside an organization or a shared team", () => {
        expect(suiteNeedsUpgrade(null)).toBe(false)
        expect(suiteNeedsUpgrade(undefined)).toBe(false)
        expect(suiteNeedsUpgrade(personal(), { organizationId: "org-1" })).toBe(false)
        expect(suiteNeedsUpgrade(personal(), { teamId: "t1" })).toBe(false)
    })
})
