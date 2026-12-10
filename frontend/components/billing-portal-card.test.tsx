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

    it("renders nothing when the user has no billing portal", () => {
        const { container: c1 } = render(<BillingPortalCard usage={null} />)
        expect(c1.innerHTML).toBe("")

        const { container: c2 } = render(
            <BillingPortalCard usage={{ plan: "PERSONAL", unlimited: false, limit: 3, used: 0, remaining: 3, resetsAt: null, hasBillingPortal: false }} />
        )
        expect(c2.innerHTML).toBe("")

        const { container: c3 } = render(
            <BillingPortalCard usage={{ plan: "TEAM", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null, hasBillingPortal: false }} />
        )
        expect(c3.innerHTML).toBe("")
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
