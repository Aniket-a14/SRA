import { describe, expect, it, vi } from "vitest"
import {
    checkoutReturnTarget,
    describeCheckoutReturn,
    openBillingPortal,
    openCheckout,
    parseBillingCycle,
    requestBillingPortal,
    requestTeamCheckout,
    teamUpgradePath
} from "@/lib/team-checkout"

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

describe("team checkout", () => {
    it("posts the cycle to the backend and redirects only to an https checkout page", async () => {
        const authFetch = vi.fn().mockResolvedValue(json(200, { data: { checkoutUrl: "https://checkout.dodopayments.com/session/cks_1" } }))
        await expect(requestTeamCheckout(authFetch, "annual", "https://api.example.com")).resolves.toEqual({
            kind: "redirect",
            url: "https://checkout.dodopayments.com/session/cks_1",
        })
        expect(authFetch).toHaveBeenCalledWith("https://api.example.com/settings/billing/checkout", {
            method: "POST",
            body: JSON.stringify({ cycle: "annual" }),
        })

        for (const bad of ["javascript:alert(1)", "http://checkout.example", "", null]) {
            const res = await requestTeamCheckout(vi.fn().mockResolvedValue(json(200, { data: { checkoutUrl: bad } })), "monthly", "x")
            expect(res.kind).toBe("error")
        }
    })

    it("maps each backend answer to what the page does next", async () => {
        const run = (res: Response) => requestTeamCheckout(vi.fn().mockResolvedValue(res), "monthly", "x")
        await expect(run(json(401, {}))).resolves.toEqual({ kind: "signin" })
        await expect(run(json(409, {}))).resolves.toEqual({ kind: "already-team" })
        await expect(run(json(503, {}))).resolves.toMatchObject({ kind: "error", message: expect.stringMatching(/not open yet/) })
        await expect(run(json(502, {}))).resolves.toMatchObject({ kind: "error", message: expect.stringMatching(/could not open checkout/) })
        await expect(run(new Response("<html>", { status: 200 }))).resolves.toMatchObject({ kind: "error" })
        await expect(requestTeamCheckout(vi.fn().mockRejectedValue(new TypeError("offline")), "monthly", "x"))
            .resolves.toMatchObject({ kind: "error", message: expect.stringMatching(/reach the server/) })
    })

    it("replaces the upgrade page in history when leaving for checkout, so Back does not open a new session", () => {
        const location = { replace: vi.fn(), assign: vi.fn() }
        openCheckout("https://checkout.dodopayments.com/session/cks_1", location)
        expect(location.replace).toHaveBeenCalledWith("https://checkout.dodopayments.com/session/cks_1")
        expect(location.assign).not.toHaveBeenCalled()
    })

    it("forwards Dodo's return to Settings keeping only the status, never the email", () => {
        expect(checkoutReturnTarget(new URLSearchParams("subscription_id=sub_1&status=active&email=a%40b.co")))
            .toBe("/settings?billing=team&status=active")
        expect(checkoutReturnTarget(new URLSearchParams("status=requires_payment_method"))).toBe("/settings?billing=team&status=requires_payment_method")
        expect(checkoutReturnTarget(new URLSearchParams(""))).toBe("/settings?billing=team")
        expect(checkoutReturnTarget(new URLSearchParams("status=x%26billing%3Devil%2F..%3F"))).toBe("/settings?billing=team&status=xbillingevil")
    })

    it("defaults to annual and builds the path sign-in returns to", () => {
        expect(parseBillingCycle("monthly")).toBe("monthly")
        expect(parseBillingCycle("annual")).toBe("annual")
        expect(parseBillingCycle(null)).toBe("annual")
        expect(parseBillingCycle("weekly")).toBe("annual")
        expect(teamUpgradePath("monthly")).toBe("/settings/upgrade?cycle=monthly")
    })

    it("explains the return from Dodo only when the buyer came back from a Team checkout", () => {
        expect(describeCheckoutReturn(new URLSearchParams(""))).toBeNull()
        expect(describeCheckoutReturn(new URLSearchParams("billing=other"))).toBeNull()
        expect(describeCheckoutReturn(new URLSearchParams("billing=team&status=succeeded"))).toMatchObject({ tone: "success" })
        // Dodo: a missing status is unknown, not a success.
        expect(describeCheckoutReturn(new URLSearchParams("billing=team"))).toMatchObject({ tone: "info" })
        expect(describeCheckoutReturn(new URLSearchParams("billing=team&status=failed"))).toMatchObject({ tone: "error" })
        expect(describeCheckoutReturn(new URLSearchParams("billing=team&status=Cancelled"))).toMatchObject({ tone: "error" })
        expect(describeCheckoutReturn(new URLSearchParams("billing=team&status=active"))).toMatchObject({ tone: "success" })
        for (const pending of ["processing", "on_hold", "requires_payment_method", "something_new"]) {
            expect(describeCheckoutReturn(new URLSearchParams(`billing=team&status=${pending}`))).toMatchObject({ tone: "info" })
        }
    })
})

describe("billing portal", () => {
    it("posts to /settings/billing/portal and returns only https URLs", async () => {
        const authFetch = vi.fn().mockResolvedValue(json(200, { data: { url: "https://portal.dodopayments.com/sess_1" } }))
        await expect(requestBillingPortal(authFetch, "https://api.example.com")).resolves.toEqual({
            kind: "redirect",
            url: "https://portal.dodopayments.com/sess_1",
        })
        expect(authFetch).toHaveBeenCalledWith("https://api.example.com/settings/billing/portal", {
            method: "POST",
        })

        for (const bad of ["javascript:alert(1)", "http://portal.example", "", null]) {
            const res = await requestBillingPortal(vi.fn().mockResolvedValue(json(200, { data: { url: bad } })), "x")
            expect(res.kind).toBe("error")
        }
    })

    it("maps portal backend errors to user-facing states", async () => {
        const run = (res: Response) => requestBillingPortal(vi.fn().mockResolvedValue(res), "x")
        await expect(run(json(401, {}))).resolves.toEqual({ kind: "signin" })
        await expect(run(json(409, {}))).resolves.toMatchObject({ kind: "error", message: expect.stringMatching(/No Team subscription/) })
        await expect(run(json(503, {}))).resolves.toMatchObject({ kind: "error", message: expect.stringMatching(/not available/) })
        await expect(run(json(502, {}))).resolves.toMatchObject({ kind: "error", message: expect.stringMatching(/could not open billing/) })
        await expect(requestBillingPortal(vi.fn().mockRejectedValue(new TypeError("offline")), "x"))
            .resolves.toMatchObject({ kind: "error", message: expect.stringMatching(/reach the server/) })
    })

    it("opens the portal with location.assign for https URLs only", () => {
        const location = { assign: vi.fn(), replace: vi.fn() }
        openBillingPortal("https://portal.dodopayments.com/sess_1", location)
        expect(location.assign).toHaveBeenCalledWith("https://portal.dodopayments.com/sess_1")
        expect(location.replace).not.toHaveBeenCalled()

        location.assign.mockClear()
        openBillingPortal("http://insecure.example/sess_1", location)
        expect(location.assign).not.toHaveBeenCalled()
    })
})
