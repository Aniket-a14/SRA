import { describe, expect, it, vi } from "vitest"
import {
    buildOrgInvoice,
    orderOverLimit,
    requestOrgBillingPreview,
    requestOrgCheckout,
    requestOrgQuote,
    requestOrgPlanChange,
    requestOrgPlanPreview,
    type OrgRegion,
} from "@/lib/org-billing"

const authFetch = vi.fn()
const jsonResponse = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status })

describe("Organization billing price and response guards", () => {
    it("builds monthly and annual invoices, including setup only with a server", () => {
        const monthly = buildOrgInvoice({ cycle: "monthly", people: 12, serverRegion: null })
        expect(monthly.items.map((item) => item.id)).toEqual(["base", "seats"])
        expect(monthly.recurringSubtotalCents).toBe(10300)
        expect(monthly.oneTimeSubtotalCents).toBe(0)
        expect(monthly).not.toHaveProperty("dataRegion")

        const annual = buildOrgInvoice({ cycle: "annual", people: 12, serverRegion: "US" })
        expect(annual.items.map((item) => item.id)).toEqual(["base", "seats", "server", "setup"])
        expect(annual.items.map((item) => item.amountCents)).toEqual([79000, 24000, 299000, 14900])
        expect(annual.recurringSubtotalCents).toBe(402000)
        expect(annual.oneTimeSubtotalCents).toBe(14900)
        expect(annual.annualSavingsCents).toBe(80400)
    })

    it("includes 10 people in the base plan and charges only for people beyond that", () => {
        const ten = buildOrgInvoice({ cycle: "monthly", people: 10 })
        expect(ten.items.map((item) => [item.id, item.quantity, item.amountCents])).toEqual([["base", 1, 7900], ["seats", 0, 0]])
        const eleven = buildOrgInvoice({ cycle: "monthly", people: 11 })
        expect(eleven.subtotalCents).toBe(9100)
        expect(eleven.items[1].label).toBe("Extra people (1 beyond the 10 included)")
        expect(buildOrgInvoice({ cycle: "annual", people: 25 }).subtotalCents).toBe(79000 + 15 * 12000)
        // Fewer than 10 is raised to 10, as the server refuses it.
        expect(buildOrgInvoice({ cycle: "monthly", people: 3 }).people).toBe(10)
    })

    it("turns missing or malformed preview fields into an ordinary error result", async () => {
        authFetch.mockResolvedValueOnce(jsonResponse({ taxPreview: null }))
        const missingInvoice = await requestOrgBillingPreview(authFetch, "acme", {
            cycle: "monthly", people: 12, serverRegion: null,
        })
        expect(missingInvoice.kind).toBe("error")

        authFetch.mockResolvedValueOnce(jsonResponse({ cycle: "monthly", people: "2", seatLimit: 12, serverRegion: null, immediateCharge: {}, nextBillingDate: null }))
        const malformedPlan = await requestOrgPlanPreview(authFetch, "acme", { people: 12, serverRegion: null })
        expect(malformedPlan.kind).toBe("error")
    })

    it("refuses plan changes with missing or mismatched response values", async () => {
        authFetch.mockResolvedValueOnce(jsonResponse({ people: 13, seatLimit: 13, serverRegion: "US", paymentLink: null }))
        const result = await requestOrgPlanChange(authFetch, "acme", { people: 12, serverRegion: null })
        expect(result).toEqual({ kind: "error", message: "We could not verify the plan change. Please try again." })
    })

    it("accepts only a supported server region in local invoice choices", () => {
        const invalidRegion = "moon" as OrgRegion
        const invoice = buildOrgInvoice({ cycle: "monthly", people: 11, serverRegion: invalidRegion })
        expect(invoice.serverRegion).toBeNull()
        expect(invoice.items.some((item) => item.id === "setup")).toBe(false)
    })

    it("passes a setup fee through, treats a missing one as none, and refuses a malformed one", async () => {
        const base = { cycle: "monthly", people: 12, seatLimit: 12, serverRegion: "US", nextBillingDate: null,
            immediateCharge: { amount: 100, currency: "USD", tax: null, customerCredits: 0 } }
        authFetch.mockResolvedValueOnce(jsonResponse({ ...base, setupFee: { amountCents: 14900, currency: "usd", billedSeparately: true } }))
        const withFee = await requestOrgPlanPreview(authFetch, "acme", { people: 12, serverRegion: "US" })
        expect(withFee.kind === "preview" && withFee.setupFee).toEqual({ amountCents: 14900, currency: "USD" })

        authFetch.mockResolvedValueOnce(jsonResponse({ ...base, setupFee: null }))
        const none = await requestOrgPlanPreview(authFetch, "acme", { people: 12, serverRegion: "US" })
        expect(none.kind === "preview" && none.setupFee).toBeNull()

        authFetch.mockResolvedValueOnce(jsonResponse({ ...base, setupFee: { amountCents: "free", currency: "USD" } }))
        expect((await requestOrgPlanPreview(authFetch, "acme", { people: 12, serverRegion: "US" })).kind).toBe("error")

        authFetch.mockResolvedValueOnce(jsonResponse({ people: 12, seatLimit: 12, serverRegion: "US", paymentLink: null, setupFee: { amountCents: -1, currency: "USD" } }))
        expect((await requestOrgPlanChange(authFetch, "acme", { people: 12, serverRegion: "US" })).kind).toBe("error")

        authFetch.mockResolvedValueOnce(jsonResponse({ people: 12, seatLimit: 12, serverRegion: "US", paymentLink: null, setupFee: { amountCents: 14900, currency: "USD" } }))
        const changed = await requestOrgPlanChange(authFetch, "acme", { people: 12, serverRegion: "US" })
        expect(changed.kind === "pending" && changed.setupFee?.amountCents).toBe(14900)
    })

    it("accepts a preview whose wording differs but refuses one whose amounts differ", async () => {
        const plan = { cycle: "monthly" as const, people: 12, serverRegion: null }
        const invoice = buildOrgInvoice(plan)
        const reworded = { ...invoice, items: invoice.items.map((item) => ({ ...item, label: `${item.label} (renamed)` })) }
        authFetch.mockResolvedValueOnce(jsonResponse({ invoice: reworded, taxPreview: null }))
        expect((await requestOrgBillingPreview(authFetch, "acme", plan)).kind).toBe("preview")

        const cheaper = { ...invoice, items: invoice.items.map((item) => ({ ...item, amountCents: item.amountCents - 1 })) }
        authFetch.mockResolvedValueOnce(jsonResponse({ invoice: cheaper, taxPreview: null }))
        expect((await requestOrgBillingPreview(authFetch, "acme", plan)).kind).toBe("error")
    })

    it("refuses a preview with a hidden extra line or a total that does not match its lines", async () => {
        const plan = { cycle: "monthly" as const, people: 12, serverRegion: null }
        const invoice = buildOrgInvoice(plan)
        const extra = { ...invoice, items: [...invoice.items, { id: "setup", label: "Extra", quantity: 1, unitAmountCents: 0, amountCents: 0, cadence: "one_time" }] }
        authFetch.mockResolvedValueOnce(jsonResponse({ invoice: extra, taxPreview: null }))
        expect((await requestOrgBillingPreview(authFetch, "acme", plan)).kind).toBe("error")

        const wrongTotal = { ...invoice, subtotalCents: invoice.subtotalCents + 100 }
        authFetch.mockResolvedValueOnce(jsonResponse({ invoice: wrongTotal, taxPreview: null }))
        expect((await requestOrgBillingPreview(authFetch, "acme", plan)).kind).toBe("error")
    })
})


describe("Orders over the online limit", () => {
    const overLimit = () => new Response(JSON.stringify({ error: { code: "BILL_005", message: "Over the limit." } }), { status: 422 })

    it("compares an order to the limit, and never refuses when there is none", () => {
        expect(orderOverLimit(250000, 250000)).toBe(false)
        expect(orderOverLimit(250001, 250000)).toBe(true)
        for (const none of [null, undefined, 0]) expect(orderOverLimit(99999999, none)).toBe(false)
    })

    it("the example that matters: annual with a server is over $2,500, the same plan monthly is not", () => {
        expect(orderOverLimit(buildOrgInvoice({ cycle: "annual", people: 15, serverRegion: "US" }).subtotalCents, 250000)).toBe(true)
        expect(orderOverLimit(buildOrgInvoice({ cycle: "monthly", people: 15, serverRegion: "US" }).subtotalCents, 250000)).toBe(false)
        expect(orderOverLimit(buildOrgInvoice({ cycle: "annual", people: 15, serverRegion: null }).subtotalCents, 250000)).toBe(false)
    })

    it("turns the server's BILL_005 refusal into an over-limit result on every request, not a plain error", async () => {
        authFetch.mockImplementation(async () => overLimit())
        const choice = { cycle: "annual" as const, people: 15, serverRegion: "US" as const }
        expect(await requestOrgBillingPreview(authFetch, "acme", choice)).toEqual({ kind: "over-limit", message: "Over the limit." })
        expect(await requestOrgCheckout(authFetch, "acme", choice)).toEqual({ kind: "over-limit", message: "Over the limit." })
        expect(await requestOrgPlanPreview(authFetch, "acme", { people: 100, serverRegion: null })).toEqual({ kind: "over-limit", message: "Over the limit." })
        expect(await requestOrgPlanChange(authFetch, "acme", { people: 100, serverRegion: null })).toEqual({ kind: "over-limit", message: "Over the limit." })
        authFetch.mockReset()
    })

    it("a 422 with another code stays an ordinary error", async () => {
        authFetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: "VAL_001", message: "Nope." } }), { status: 422 }))
        expect(await requestOrgBillingPreview(authFetch, "acme", { cycle: "monthly", people: 12, serverRegion: null })).toEqual({ kind: "error", message: "Nope." })
    })
})

describe("requestOrgQuote", () => {
    const plan = { cycle: "annual" as const, people: 50, serverRegion: "US" as const }

    it("sends the plan, the address and the note to the quote route", async () => {
        authFetch.mockResolvedValueOnce(jsonResponse({ id: "q1", updated: false }))
        const out = await requestOrgQuote(authFetch, "acme", { ...plan, contactEmail: " buyer@example.com ", note: " need an invoice " })
        expect(out).toEqual({ kind: "sent", updated: false })
        const [url, init] = authFetch.mock.calls.at(-1)!
        expect(String(url)).toMatch(/\/organizations\/acme\/billing\/quote$/)
        expect(JSON.parse(init.body)).toEqual({ cycle: "annual", people: 50, serverRegion: "US", contactEmail: "buyer@example.com", note: "need an invoice" })
    })

    it("leaves the note out when it is empty, and reports an update to an earlier request", async () => {
        authFetch.mockResolvedValueOnce(jsonResponse({ id: "q1", updated: true }))
        expect(await requestOrgQuote(authFetch, "acme", { ...plan, contactEmail: "a@b.co", note: "   " })).toEqual({ kind: "sent", updated: true })
        expect(JSON.parse(authFetch.mock.calls.at(-1)![1].body)).not.toHaveProperty("note")
    })

    it("maps sign-in, server and network failures to plain results", async () => {
        authFetch.mockResolvedValueOnce(new Response("{}", { status: 401 }))
        expect(await requestOrgQuote(authFetch, "acme", { ...plan, contactEmail: "a@b.co" })).toEqual({ kind: "signin" })
        authFetch.mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: "Only the owner can ask." } }), { status: 403 }))
        expect(await requestOrgQuote(authFetch, "acme", { ...plan, contactEmail: "a@b.co" })).toEqual({ kind: "error", message: "Only the owner can ask." })
        authFetch.mockRejectedValueOnce(new Error("offline"))
        expect((await requestOrgQuote(authFetch, "acme", { ...plan, contactEmail: "a@b.co" })).kind).toBe("error")
    })
})
