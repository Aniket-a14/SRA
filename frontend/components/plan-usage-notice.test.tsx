import React from "react"
import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { PlanUsageNotice } from "@/components/plan-usage-notice"

vi.mock("next/link", () => ({
    default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
        <a href={href} {...props}>{children}</a>
    ),
}))
vi.mock("@/lib/plan-usage", async (orig) => ({
    ...(await orig<typeof import("@/lib/plan-usage")>()),
    usePlanUsage: () => ({ usage: null, refresh: vi.fn() }),
}))

describe("PlanUsageNotice", () => {
    it("shows a quiet line while analyses remain", () => {
        render(<PlanUsageNotice usage={{ plan: "PERSONAL", unlimited: false, limit: 3, used: 2, remaining: 1, resetsAt: null }} />)
        expect(screen.getByTestId("plan-usage-remaining").textContent).toContain("1 of 3 analyses left today")
    })

    it("shows an alert with an upgrade link once the day is used up", () => {
        render(<PlanUsageNotice usage={{ plan: "PERSONAL", unlimited: false, limit: 3, used: 3, remaining: 0, resetsAt: new Date(Date.now() + 3 * 3600_000).toISOString() }} />)
        expect(screen.getByRole("alert").textContent).toContain("used your 3 analyses for today")
        expect(screen.getByRole("link", { name: /Upgrade to Team for unlimited analyses/ }).getAttribute("href")).toBe("/pricing")
    })

    it("tells a trial member when the trial ends", () => {
        render(<PlanUsageNotice usage={{ plan: "ORGANIZATION", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null, trialEndsAt: new Date(Date.now() + 3 * 86_400_000).toISOString() }} />)
        expect(screen.getByTestId("plan-usage-trial").textContent).toMatch(/free trial: 3 days left/)
    })

    it("renders nothing for Team", () => {
        const { container } = render(<PlanUsageNotice usage={{ plan: "TEAM", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null }} />)
        expect(container.innerHTML).toBe("")
    })
})
