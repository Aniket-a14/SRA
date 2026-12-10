import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { BillingPortalCard } from "@/components/billing-portal-card"

const mockAuthFetch = vi.fn()
vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mockAuthFetch,
}))

vi.mock("@/lib/plan-usage", async (orig) => ({
    ...(await orig<typeof import("@/lib/plan-usage")>()),
    usePlanUsage: () => ({ usage: null, refresh: vi.fn() }),
}))

describe("BillingPortalCard", () => {
    beforeEach(() => {
        mockAuthFetch.mockReset()
    })

    it("renders nothing when usage is unavailable and hides Manage billing when hasBillingPortal is false", () => {
        const { container: c1 } = render(<BillingPortalCard usage={null} />)
        expect(c1.innerHTML).toBe("")

        render(
            <BillingPortalCard usage={{ plan: "PERSONAL", unlimited: false, limit: 3, used: 0, remaining: 3, resetsAt: null, hasBillingPortal: false }} />
        )
        expect(screen.getByText("Personal")).toBeTruthy()
        expect(screen.queryByRole("button", { name: /Manage billing/i })).toBeNull()
    })

    it("names Pro plan and offers Upgrade to Team without preselecting annual, plus Manage billing", () => {
        render(
            <BillingPortalCard usage={{ plan: "PRO", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null, hasBillingPortal: true }} />
        )
        expect(screen.getByText("Pro")).toBeTruthy()
        const upgradeLink = screen.getByRole("link", { name: /Upgrade to Team/i })
        expect(upgradeLink.getAttribute("href")).toBe("/settings/upgrade?plan=team")
        expect(screen.getByRole("button", { name: /Manage billing/i })).toBeTruthy()
    })

    const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
    const teamUsage = {
        plan: "TEAM" as const,
        unlimited: true,
        limit: null,
        used: null,
        remaining: null,
        resetsAt: null,
        hasBillingPortal: true,
        teamSeats: { used: 5, limit: 7, extraSeats: 2, viewersUsed: 4, viewersLimit: 20 },
    }
    const seatCalls = () => mockAuthFetch.mock.calls.filter(([url]) => String(url).endsWith("/settings/billing/team-seats"))
    const previewCalls = () => mockAuthFetch.mock.calls.filter(([url]) => String(url).endsWith("/settings/billing/team-seats/preview"))

    it("shows what a seat change costs and charges nothing until Confirm", async () => {
        const onRefresh = vi.fn()
        render(<BillingPortalCard usage={teamUsage} onRefresh={onRefresh} />)
        expect(screen.getByText("Team")).toBeTruthy()
        expect(screen.getByText("5 of 7 seats used, 4 of 20 viewers")).toBeTruthy()

        const input = screen.getByLabelText("Extra seats") as HTMLInputElement
        const update = screen.getByRole("button", { name: /Update seats/i }) as HTMLButtonElement
        // Same count as now: nothing to change
        expect(update.disabled).toBe(true)

        mockAuthFetch.mockResolvedValueOnce(json({ data: { extraSeats: 3, seatLimit: 8, immediateCharge: { amount: 645, currency: "USD", tax: 0, customerCredits: 0 } } }))
        fireEvent.change(input, { target: { value: "3" } })
        fireEvent.click(update)

        expect(await screen.findByText("Due today: $6.45")).toBeTruthy()
        expect(screen.getByText(/8 seats total \(3 extra\)/)).toBeTruthy()
        expect(previewCalls()).toHaveLength(1)
        expect(previewCalls()[0][1]).toMatchObject({ method: "POST", body: JSON.stringify({ extraSeats: 3 }) })
        expect(seatCalls()).toHaveLength(0)

        // Cancel sends nothing
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
        expect(screen.queryByText("Due today: $6.45")).toBeNull()
        expect(seatCalls()).toHaveLength(0)

        // Review again, then Confirm sends the previewed count once
        mockAuthFetch.mockResolvedValueOnce(json({ data: { extraSeats: 3, seatLimit: 8, immediateCharge: { amount: 645, currency: "USD", tax: 0, customerCredits: 0 } } }))
        fireEvent.click(screen.getByRole("button", { name: /Update seats/i }))
        await screen.findByText("Due today: $6.45")
        mockAuthFetch.mockResolvedValueOnce(json({ data: { extraSeats: 3, seatLimit: 8, paymentLink: null } }))
        fireEvent.click(screen.getByRole("button", { name: "Confirm" }))

        await waitFor(() => expect(onRefresh).toHaveBeenCalled())
        expect(seatCalls()).toHaveLength(1)
        expect(seatCalls()[0][1]).toMatchObject({ method: "POST", body: JSON.stringify({ extraSeats: 3 }) })
        // Confirmed limit stays 7 until /settings/plan returns the webhook-confirmed limit
        expect(screen.getByText("5 of 7 seats used, 4 of 20 viewers")).toBeTruthy()
        expect(screen.getByRole("status").textContent).toMatch(/requested/i)
    })

    it("drops a shown price when the number changes, so Confirm never sends an unpriced count", async () => {
        render(<BillingPortalCard usage={teamUsage} />)
        const input = screen.getByLabelText("Extra seats") as HTMLInputElement
        mockAuthFetch.mockResolvedValueOnce(json({ data: { extraSeats: 3, seatLimit: 8, immediateCharge: { amount: 645, currency: "USD" } } }))
        fireEvent.change(input, { target: { value: "3" } })
        fireEvent.click(screen.getByRole("button", { name: /Update seats/i }))
        await screen.findByRole("button", { name: "Confirm" })
        // Input is locked while a price is shown
        expect(input.disabled).toBe(true)
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
        fireEvent.change(input, { target: { value: "9" } })
        expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull()
        expect(seatCalls()).toHaveLength(0)
    })

    it("says nothing is due, or that the amount is unknown, instead of inventing a price", async () => {
        render(<BillingPortalCard usage={teamUsage} />)
        const input = screen.getByLabelText("Extra seats") as HTMLInputElement

        mockAuthFetch.mockResolvedValueOnce(json({ data: { extraSeats: 0, seatLimit: 5, immediateCharge: { amount: 0, currency: "USD" } } }))
        fireEvent.change(input, { target: { value: "0" } })
        fireEvent.click(screen.getByRole("button", { name: /Update seats/i }))
        expect(await screen.findByText("Nothing is due today.")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

        mockAuthFetch.mockResolvedValueOnce(json({ data: { extraSeats: 0, seatLimit: 5, immediateCharge: null } }))
        fireEvent.click(screen.getByRole("button", { name: /Update seats/i }))
        expect(await screen.findByText(/Any difference for the rest of this billing period is settled when you confirm/)).toBeTruthy()
        expect(seatCalls()).toHaveLength(0)
    })

    it("shows the server's refusal from the preview and never sends the change", async () => {
        render(<BillingPortalCard usage={teamUsage} />)
        mockAuthFetch.mockResolvedValueOnce(json({ message: "You are using 7 seats. Remove 2 people from your teams before lowering to 5 seats." }, 409))
        fireEvent.change(screen.getByLabelText("Extra seats"), { target: { value: "0" } })
        fireEvent.click(screen.getByRole("button", { name: /Update seats/i }))
        expect((await screen.findByRole("alert")).textContent).toContain("Remove 2 people")
        expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull()
        expect(seatCalls()).toHaveLength(0)
    })

    it("follows an https payment link returned after Confirm", async () => {
        const assignSpy = vi.fn()
        vi.stubGlobal("location", { ...window.location, assign: assignSpy })
        try {
            render(<BillingPortalCard usage={teamUsage} />)
            mockAuthFetch
                .mockResolvedValueOnce(json({ data: { extraSeats: 4, seatLimit: 9, immediateCharge: { amount: 1290, currency: "USD" } } }))
                .mockResolvedValueOnce(json({ data: { extraSeats: 4, seatLimit: 9, paymentLink: "https://checkout.dodopayments.com/pay_seats" } }))
            fireEvent.change(screen.getByLabelText("Extra seats"), { target: { value: "4" } })
            fireEvent.click(screen.getByRole("button", { name: /Update seats/i }))
            fireEvent.click(await screen.findByRole("button", { name: "Confirm" }))
            await waitFor(() => expect(assignSpy).toHaveBeenCalledWith("https://checkout.dodopayments.com/pay_seats"))
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it("renders Manage billing for Team subscribers and navigates with location.assign", async () => {
        const assignSpy = vi.fn()
        vi.stubGlobal("location", { ...window.location, assign: assignSpy })
        mockAuthFetch.mockResolvedValueOnce(
            new Response(JSON.stringify({ data: { url: "https://portal.dodopayments.com/sess_1" } }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            })
        )

        try {
            render(
                <BillingPortalCard usage={{ plan: "TEAM", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null, hasBillingPortal: true }} />
            )
            fireEvent.click(screen.getByRole("button", { name: /Manage billing/i }))

            await waitFor(() => {
                expect(assignSpy).toHaveBeenCalledWith("https://portal.dodopayments.com/sess_1")
            })
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it("shows a short error if creating the portal session fails", async () => {
        mockAuthFetch.mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 502 }))

        render(
            <BillingPortalCard usage={{ plan: "TEAM", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null, hasBillingPortal: true }} />
        )
        fireEvent.click(screen.getByRole("button", { name: /Manage billing/i }))

        const alert = await screen.findByRole("alert")
        expect(alert.textContent).toMatch(/could not open billing management/i)
    })
})
