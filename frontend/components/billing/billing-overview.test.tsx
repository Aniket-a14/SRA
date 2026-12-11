import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { BillingOverview } from "@/components/billing/billing-overview"
import type { PlanUsage } from "@/lib/plan-usage"

const mockAuthFetch = vi.fn()
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => mockAuthFetch }))

const NOW = Date.parse("2026-12-11T10:00:00Z")
const personal: PlanUsage = { plan: "PERSONAL", unlimited: false, limit: 3, used: 2, remaining: 1, resetsAt: null, hasBillingPortal: false, periodEnd: null }
const pro: PlanUsage = { plan: "PRO", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null, hasBillingPortal: true, periodEnd: "2027-01-14T00:00:00Z" }
const team: PlanUsage = {
    ...pro,
    plan: "TEAM",
    teamSeats: { used: 5, limit: 7, extraSeats: 2, viewersUsed: 4, viewersLimit: 20 },
}

describe("BillingOverview", () => {
    beforeEach(() => mockAuthFetch.mockReset())

    it("shows a loading state until the plan arrives", () => {
        render(<BillingOverview usage={null} now={NOW} />)
        expect(screen.getByLabelText("Loading billing")).toBeTruthy()
    })

    it("Personal: free chip, daily bar, nothing to manage, and Pro as the next step", () => {
        render(<BillingOverview usage={personal} now={NOW} />)
        expect(screen.getByRole("heading", { name: "Personal" })).toBeTruthy()
        expect(screen.getByTestId("plan-status").textContent).toBe("Free")
        expect(screen.getByText("2 of 3 used")).toBeTruthy()
        expect(screen.getByRole("progressbar", { name: "Analyses today" })).toBeTruthy()
        expect(screen.queryByRole("button", { name: /Manage billing/i })).toBeNull()
        expect(screen.getByText(/appear here once you have a paid plan/i)).toBeTruthy()
        expect(screen.queryByText("Refunds and terms")).toBeNull()
        expect(screen.getByRole("heading", { name: "Pro" })).toBeTruthy()
        expect(screen.getByRole("link", { name: /Get started with Pro/i }).getAttribute("href")).toBe("/settings/upgrade?plan=pro&cycle=annual")
    })

    it("tells a Personal user who used everything when the next one is free", () => {
        render(<BillingOverview usage={{ ...personal, used: 3, remaining: 0, resetsAt: "2026-12-11T12:00:00Z" }} now={NOW} />)
        expect(screen.getByRole("status").textContent).toMatch(/Your next analysis is available in about 2 hours/)
    })

    it("Pro: active chip, paid-through date, unlimited, Team as the next step, portal button", () => {
        render(<BillingOverview usage={pro} now={NOW} />)
        expect(screen.getByTestId("plan-status").textContent).toBe("Active")
        expect(screen.getByText("Paid through")).toBeTruthy()
        expect(screen.getByText("14 Jan 2027")).toBeTruthy()
        expect(screen.getByText("Unlimited")).toBeTruthy()
        expect(screen.getByRole("heading", { name: "Team" })).toBeTruthy()
        expect(screen.getByRole("link", { name: /Get started with Team/i }).getAttribute("href")).toBe("/settings/upgrade?plan=team")
        expect(screen.getByRole("button", { name: /Manage billing/i })).toBeTruthy()
    })

    it("Team: seat and viewer bars, extra-seat control, Organization as the next step", () => {
        render(<BillingOverview usage={team} now={NOW} />)
        expect(screen.getByRole("progressbar", { name: "Seats" })).toBeTruthy()
        expect(screen.getByRole("progressbar", { name: "Free viewers" })).toBeTruthy()
        expect(screen.getByText("5 of 7 used")).toBeTruthy()
        expect(screen.getByLabelText("Extra seats")).toBeTruthy()
        expect(screen.getByRole("heading", { name: "Organization" })).toBeTruthy()
    })

    it("an ended period reads as payment due, not as an active plan", () => {
        render(<BillingOverview usage={{ ...pro, periodEnd: "2026-12-10T00:00:00Z" }} now={NOW} />)
        expect(screen.getByTestId("plan-status").textContent).toBe("Payment due")
        expect(screen.getByText("Period ended")).toBeTruthy()
    })

    it("a plan past its paid period asks for a renewal and does not pitch the next plan", () => {
        render(<BillingOverview usage={{ ...pro, periodEnd: "2026-12-10T00:00:00Z" }} now={NOW} />)
        expect(screen.getByRole("status").textContent).toMatch(/paid period ended on 10 Dec 2026\. Renew or update your card/)
        expect(screen.queryByText("Next step up")).toBeNull()
        expect(screen.getByRole("button", { name: /Manage billing/i })).toBeTruthy()
    })

    it("Organization: trial chip, billed by the organization, and no further plan to sell", () => {
        render(<BillingOverview usage={{ ...pro, plan: "ORGANIZATION", hasBillingPortal: false, periodEnd: null, trialEndsAt: "2026-12-14T10:00:00Z" }} now={NOW} />)
        expect(screen.getByTestId("plan-status").textContent).toBe("3 days left")
        expect(screen.getByText("Your organization")).toBeTruthy()
        expect(screen.queryByText("Next step up")).toBeNull()
    })

    it("opens the billing portal and shows an error when it cannot", async () => {
        mockAuthFetch.mockResolvedValue(new Response(JSON.stringify({ message: "Portal unavailable" }), { status: 502, headers: { "Content-Type": "application/json" } }))
        render(<BillingOverview usage={pro} now={NOW} />)
        fireEvent.click(screen.getByRole("button", { name: /Manage billing/i }))
        await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy())
        expect(mockAuthFetch).toHaveBeenCalledTimes(1)
    })

    it("a lapsed paid plan keeps its portal and never claims there is no card on file", () => {
        render(<BillingOverview usage={{ ...personal, hasBillingPortal: true }} now={NOW} />)
        expect(screen.queryByText("No card on file")).toBeNull()
        expect(screen.getByRole("button", { name: /Manage billing/i })).toBeTruthy()
    })

    it("an organization trial has no refund card, since nothing was paid", () => {
        render(<BillingOverview usage={{ ...pro, plan: "ORGANIZATION", hasBillingPortal: false, periodEnd: null, trialEndsAt: "2026-12-14T10:00:00Z" }} now={NOW} />)
        expect(screen.queryByText("Refunds and terms")).toBeNull()
    })

    it("labels each fact so a screen reader pairs the term with its value", () => {
        const { container } = render(<BillingOverview usage={pro} now={NOW} />)
        const terms = [...container.querySelectorAll("dl dt")].map((n) => n.textContent)
        expect(terms).toEqual(["Analyses", "Paid through"])
        expect(container.querySelectorAll("dl dd")).toHaveLength(2)
    })

    it("points to the refund rule and the support address", () => {
        render(<BillingOverview usage={pro} now={NOW} />)
        expect(screen.getByText(/refunded within 14 days/i)).toBeTruthy()
        expect(screen.getByRole("link", { name: /@/ }).getAttribute("href")).toMatch(/^mailto:/)
    })
})
