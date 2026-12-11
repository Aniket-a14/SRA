import { describe, expect, it, vi } from "vitest"
import {
    checkoutReturnTarget,
    clampExtraSeats,
    describeCheckoutReturn,
    describeImmediateCharge,
    formatChargeAmount,
    openBillingPortal,
    openCheckout,
    parseBillingCycle,
    parsePlanTier,
    requestBillingPortal,
    requestProToTeamPreview,
    requestProToTeamUpgrade,
    requestTeamCheckout,
    requestTeamSeatsChange,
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
        await expect(run(json(409, { errorCode: "BILL_002", message: "You are already on the Team plan." })))
            .resolves.toEqual({ kind: "already-team", message: "You are already on the Team plan." })
        // Other 409s (without BILL_002) show the server's message as an error, never "already on Team"
        await expect(run(json(409, { errorCode: "BILL_004", message: "No Pro subscription is linked." })))
            .resolves.toEqual({ kind: "error", message: "No Pro subscription is linked." })
        await expect(run(json(503, {}))).resolves.toMatchObject({ kind: "error", message: expect.stringMatching(/Team checkout is not open yet/) })
        await expect(requestTeamCheckout(vi.fn().mockResolvedValue(json(503, {})), { plan: "pro", cycle: "monthly", backendUrl: "x" }))
            .resolves.toMatchObject({ kind: "error", message: expect.stringMatching(/Pro checkout is not open yet/) })
        await expect(requestTeamCheckout(vi.fn().mockResolvedValue(json(503, { message: "Pro checkout is closed." })), { plan: "pro", cycle: "monthly", backendUrl: "x" }))
            .resolves.toEqual({ kind: "error", message: "Pro checkout is closed." })
        await expect(run(json(502, {}))).resolves.toMatchObject({ kind: "error", message: expect.stringMatching(/could not open checkout/) })
        await expect(run(json(400, { message: "Choose monthly or annual billing." })))
            .resolves.toEqual({ kind: "error", message: "Choose monthly or annual billing." })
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

    it("keeps the plan from the return path, and only pro or team", () => {
        const dodo = new URLSearchParams("subscription_id=sub_1&status=active&email=a%40b.co")
        expect(checkoutReturnTarget(dodo, "pro")).toBe("/settings?billing=pro&status=active")
        expect(checkoutReturnTarget(dodo, "team")).toBe("/settings?billing=team&status=active")
        expect(checkoutReturnTarget(dodo, "evil&billing=team")).toBe("/settings?billing=plan&status=active")
        expect(checkoutReturnTarget(dodo, "PRO")).toBe("/settings?billing=plan&status=active")
    })

    it("names the plan that was bought when the buyer comes back", () => {
        expect(describeCheckoutReturn(new URLSearchParams("billing=pro&status=active"))?.text).toMatch(/^Thank you\. Pro turns on/)
        expect(describeCheckoutReturn(new URLSearchParams("billing=team&status=active"))?.text).toMatch(/^Thank you\. Team turns on/)
        expect(describeCheckoutReturn(new URLSearchParams("billing=plan&status=active"))?.text).toMatch(/^Thank you\. Your new plan turns on/)
        expect(describeCheckoutReturn(new URLSearchParams("billing=pro"))?.text).toMatch(/Pro turns on once it is confirmed/)
        expect(describeCheckoutReturn(new URLSearchParams("billing=pro"))?.text).not.toMatch(/Team/)
        expect(describeCheckoutReturn(new URLSearchParams("billing=pro&status=failed"))).toMatchObject({ tone: "error" })
        expect(describeCheckoutReturn(new URLSearchParams("billing=toString"))).toBeNull()
        // An upgrader from Pro lands here too: never name a plan they were not on
        for (const billing of ["pro", "team", "plan"]) {
            for (const status of ["active", "", "processing"]) {
                expect(describeCheckoutReturn(new URLSearchParams(`billing=${billing}&status=${status}`))?.text).not.toMatch(/Personal/)
            }
        }
    })

    it("forwards Dodo's return to Settings keeping only the status, never the email", () => {
        expect(checkoutReturnTarget(new URLSearchParams("subscription_id=sub_1&status=active&email=a%40b.co")))
            .toBe("/settings?billing=plan&status=active")
        expect(checkoutReturnTarget(new URLSearchParams("status=requires_payment_method"), "team")).toBe("/settings?billing=team&status=requires_payment_method")
        expect(checkoutReturnTarget(new URLSearchParams(""), "team")).toBe("/settings?billing=team")
        expect(checkoutReturnTarget(new URLSearchParams("status=x%26billing%3Devil%2F..%3F"), "team")).toBe("/settings?billing=team&status=xbillingevil")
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

describe("Pro, extra seats, and Pro -> Team helpers", () => {
    it("parses plan tier and clamps extra seats between 0 and 50", () => {
        expect(parsePlanTier("pro")).toBe("pro")
        expect(parsePlanTier("team")).toBe("team")
        expect(parsePlanTier(null)).toBe("team")
        expect(clampExtraSeats(null)).toBe(0)
        expect(clampExtraSeats(-4)).toBe(0)
        expect(clampExtraSeats("3")).toBe(3)
        expect(clampExtraSeats(999)).toBe(50)
        expect(teamUpgradePath("monthly", "pro")).toBe("/settings/upgrade?plan=pro&cycle=monthly")
        expect(teamUpgradePath(undefined, "team")).toBe("/settings/upgrade?plan=team")
        expect(formatChargeAmount(3000, "USD")).toBe("$30.00")
    })

    it("posts plan, cycle, and extraSeats for checkout, Pro->Team preview/upgrade, and team-seats endpoints, following https payment_link", async () => {
        const checkoutFetch = vi.fn().mockResolvedValue(json(200, { data: { checkoutUrl: "https://checkout.dodopayments.com/cks_2" } }))
        await expect(requestTeamCheckout(checkoutFetch, { plan: "team", cycle: "annual", extraSeats: 3, backendUrl: "https://api.example.com" }))
            .resolves.toEqual({ kind: "redirect", url: "https://checkout.dodopayments.com/cks_2" })
        expect(checkoutFetch).toHaveBeenCalledWith("https://api.example.com/settings/billing/checkout", {
            method: "POST",
            body: JSON.stringify({ plan: "team", cycle: "annual", extraSeats: 3 }),
        })

        const proCheckoutFetch = vi.fn().mockResolvedValue(json(200, { data: { checkoutUrl: "https://checkout.dodopayments.com/cks_3" } }))
        await requestTeamCheckout(proCheckoutFetch, { plan: "pro", cycle: "monthly", extraSeats: 5, backendUrl: "https://api.example.com" })
        expect(proCheckoutFetch).toHaveBeenCalledWith("https://api.example.com/settings/billing/checkout", {
            method: "POST",
            body: JSON.stringify({ plan: "pro", cycle: "monthly" }),
        })

        const previewFetch = vi.fn().mockResolvedValue(json(200, {
            data: { cycle: "monthly", extraSeats: 2, seatLimit: 7, immediateCharge: { amount: 2500, currency: "USD", tax: 0, customerCredits: 0 }, nextBillingDate: null }
        }))
        await expect(requestProToTeamPreview(previewFetch, { extraSeats: 2, backendUrl: "https://api.example.com" }))
            .resolves.toEqual({
                kind: "preview",
                cycle: "monthly",
                extraSeats: 2,
                seatLimit: 7,
                immediateCharge: { amount: 2500, currency: "USD", tax: 0, customerCredits: 0 },
                nextBillingDate: null,
            })
        expect(previewFetch).toHaveBeenCalledWith("https://api.example.com/settings/billing/upgrade/preview", {
            method: "POST",
            body: JSON.stringify({ extraSeats: 2 }),
        })

        const upgradeFetch = vi.fn().mockResolvedValue(json(200, { data: { upgraded: true, cycle: "annual", extraSeats: 2, paymentLink: null } }))
        await expect(requestProToTeamUpgrade(upgradeFetch, { extraSeats: 2, backendUrl: "https://api.example.com" }))
            .resolves.toEqual({ kind: "upgraded", plan: "TEAM", extraSeats: 2 })
        expect(upgradeFetch).toHaveBeenCalledWith("https://api.example.com/settings/billing/upgrade", {
            method: "POST",
            body: JSON.stringify({ extraSeats: 2 }),
        })

        const linkUpgradeFetch = vi.fn().mockResolvedValue(json(200, { data: { upgraded: false, paymentLink: "https://checkout.dodopayments.com/pay_1" } }))
        await expect(requestProToTeamUpgrade(linkUpgradeFetch, { extraSeats: 0, backendUrl: "https://api.example.com" }))
            .resolves.toEqual({ kind: "redirect", url: "https://checkout.dodopayments.com/pay_1" })

        const badLinkUpgradeFetch = vi.fn().mockResolvedValue(json(200, { data: { upgraded: false, paymentLink: "http://insecure.example/pay" } }))
        await expect(requestProToTeamUpgrade(badLinkUpgradeFetch, { extraSeats: 0, backendUrl: "https://api.example.com" }))
            .resolves.toMatchObject({ kind: "error" })

        const seatFailFetch = vi.fn().mockResolvedValue(json(409, { message: "Remove at least 2 people before lowering extra seats to 0." }))
        await expect(requestTeamSeatsChange(seatFailFetch, 0, "https://api.example.com"))
            .resolves.toEqual({ kind: "error", message: "Remove at least 2 people before lowering extra seats to 0." })

        const seatLinkFetch = vi.fn().mockResolvedValue(json(200, { data: { extraSeats: 3, seatLimit: 8, paymentLink: "https://checkout.dodopayments.com/pay_seats" } }))
        await expect(requestTeamSeatsChange(seatLinkFetch, 3, "https://api.example.com"))
            .resolves.toEqual({ kind: "redirect", url: "https://checkout.dodopayments.com/pay_seats" })
    })
})

describe("describeCheckoutReturn: where to try again", () => {
    it("sends an Organization buyer back to Billing, and Team and Pro buyers to the pricing page", () => {
        const failed = (billing: string) => describeCheckoutReturn(new URLSearchParams(`billing=${billing}&status=failed`))?.text
        expect(failed("organization")).toMatch(/try again from Billing below\.$/)
        expect(failed("team")).toMatch(/try again from the pricing page\.$/)
        expect(failed("pro")).toMatch(/try again from the pricing page\.$/)
    })
})

describe("describeImmediateCharge", () => {
    const charge = (amount: number, customerCredits: number) => ({ amount, currency: "USD", tax: null, customerCredits })

    it("says nothing is due only when there is no credit either", () => {
        expect(describeImmediateCharge(charge(0, 0))).toBe("Nothing is due today.")
    })

    it("tells the customer they will be credited when the change leaves them owed money", () => {
        expect(describeImmediateCharge(charge(0, 30500))).toBe("You will be credited $305.00. Nothing is due today, and the credit is taken off your next bills.")
    })

    it("shows what is due, and the credit that reduced it", () => {
        expect(describeImmediateCharge(charge(1234, 0))).toBe("Due today: $12.34")
        expect(describeImmediateCharge(charge(1234, 500))).toBe("Due today: $12.34, after a credit of $5.00.")
    })
})
