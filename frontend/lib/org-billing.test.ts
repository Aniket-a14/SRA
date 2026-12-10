import { describe, expect, it, vi } from "vitest"
import {
    buildOrgInvoice,
    requestOrgBillingPreview,
    requestOrgPlanChange,
    requestOrgPlanPreview,
    type OrgRegion,
} from "@/lib/org-billing"

const authFetch = vi.fn()
const jsonResponse = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status })

describe("Organization billing price and response guards", () => {
    it("builds monthly and annual invoices, including setup only with a server", () => {
        const monthly = buildOrgInvoice({ cycle: "monthly", people: 2, serverRegion: null, dataRegion: "EU" })
        expect(monthly.items.map((item) => item.id)).toEqual(["base", "seats"])
        expect(monthly.recurringSubtotalCents).toBe(10300)
        expect(monthly.oneTimeSubtotalCents).toBe(0)
        expect(monthly.dataRegion).toBe("EU")

        const annual = buildOrgInvoice({ cycle: "annual", people: 2, serverRegion: "US", dataRegion: "INDIA" })
        expect(annual.items.map((item) => item.id)).toEqual(["base", "seats", "server", "setup"])
        expect(annual.items.map((item) => item.amountCents)).toEqual([79000, 24000, 299000, 14900])
        expect(annual.recurringSubtotalCents).toBe(402000)
        expect(annual.oneTimeSubtotalCents).toBe(14900)
        expect(annual.annualSavingsCents).toBe(80400)
    })

    it("turns missing or malformed preview fields into an ordinary error result", async () => {
        authFetch.mockResolvedValueOnce(jsonResponse({ taxPreview: null }))
        const missingInvoice = await requestOrgBillingPreview(authFetch, "acme", {
            cycle: "monthly", people: 2, serverRegion: null, dataRegion: "US",
        })
        expect(missingInvoice.kind).toBe("error")

        authFetch.mockResolvedValueOnce(jsonResponse({ cycle: "monthly", people: "2", seatLimit: 2, serverRegion: null, immediateCharge: {}, nextBillingDate: null }))
        const malformedPlan = await requestOrgPlanPreview(authFetch, "acme", { people: 2, serverRegion: null })
        expect(malformedPlan.kind).toBe("error")
    })

    it("refuses plan changes with missing or mismatched response values", async () => {
        authFetch.mockResolvedValueOnce(jsonResponse({ people: 3, seatLimit: 3, serverRegion: "US", paymentLink: null }))
        const result = await requestOrgPlanChange(authFetch, "acme", { people: 2, serverRegion: null })
        expect(result).toEqual({ kind: "error", message: "We could not verify the plan change. Please try again." })
    })

    it("accepts only a supported server region in local invoice choices", () => {
        const invalidRegion = "moon" as OrgRegion
        const invoice = buildOrgInvoice({ cycle: "monthly", people: 1, serverRegion: invalidRegion, dataRegion: "US" })
        expect(invoice.serverRegion).toBeNull()
        expect(invoice.items.some((item) => item.id === "setup")).toBe(false)
    })

    it("passes a setup fee through, treats a missing one as none, and refuses a malformed one", async () => {
        const base = { cycle: "monthly", people: 2, seatLimit: 2, serverRegion: "US", nextBillingDate: null,
            immediateCharge: { amount: 100, currency: "USD", tax: null, customerCredits: 0 } }
        authFetch.mockResolvedValueOnce(jsonResponse({ ...base, setupFee: { amountCents: 14900, currency: "usd", billedSeparately: true } }))
        const withFee = await requestOrgPlanPreview(authFetch, "acme", { people: 2, serverRegion: "US" })
        expect(withFee.kind === "preview" && withFee.setupFee).toEqual({ amountCents: 14900, currency: "USD" })

        authFetch.mockResolvedValueOnce(jsonResponse({ ...base, setupFee: null }))
        const none = await requestOrgPlanPreview(authFetch, "acme", { people: 2, serverRegion: "US" })
        expect(none.kind === "preview" && none.setupFee).toBeNull()

        authFetch.mockResolvedValueOnce(jsonResponse({ ...base, setupFee: { amountCents: "free", currency: "USD" } }))
        expect((await requestOrgPlanPreview(authFetch, "acme", { people: 2, serverRegion: "US" })).kind).toBe("error")

        authFetch.mockResolvedValueOnce(jsonResponse({ people: 2, seatLimit: 2, serverRegion: "US", paymentLink: null, setupFee: { amountCents: -1, currency: "USD" } }))
        expect((await requestOrgPlanChange(authFetch, "acme", { people: 2, serverRegion: "US" })).kind).toBe("error")

        authFetch.mockResolvedValueOnce(jsonResponse({ people: 2, seatLimit: 2, serverRegion: "US", paymentLink: null, setupFee: { amountCents: 14900, currency: "USD" } }))
        const changed = await requestOrgPlanChange(authFetch, "acme", { people: 2, serverRegion: "US" })
        expect(changed.kind === "pending" && changed.setupFee?.amountCents).toBe(14900)
    })

    it("accepts a preview whose wording differs but refuses one whose amounts differ", async () => {
        const plan = { cycle: "monthly" as const, people: 2, serverRegion: null, dataRegion: "US" as const }
        const invoice = buildOrgInvoice(plan)
        const reworded = { ...invoice, items: invoice.items.map((item) => ({ ...item, label: `${item.label} (renamed)` })) }
        authFetch.mockResolvedValueOnce(jsonResponse({ invoice: reworded, taxPreview: null }))
        expect((await requestOrgBillingPreview(authFetch, "acme", plan)).kind).toBe("preview")

        const cheaper = { ...invoice, items: invoice.items.map((item) => ({ ...item, amountCents: item.amountCents - 1 })) }
        authFetch.mockResolvedValueOnce(jsonResponse({ invoice: cheaper, taxPreview: null }))
        expect((await requestOrgBillingPreview(authFetch, "acme", plan)).kind).toBe("error")
    })

    it("refuses a preview with a hidden extra line or a total that does not match its lines", async () => {
        const plan = { cycle: "monthly" as const, people: 2, serverRegion: null, dataRegion: "US" as const }
        const invoice = buildOrgInvoice(plan)
        const extra = { ...invoice, items: [...invoice.items, { id: "setup", label: "Extra", quantity: 1, unitAmountCents: 0, amountCents: 0, cadence: "one_time" }] }
        authFetch.mockResolvedValueOnce(jsonResponse({ invoice: extra, taxPreview: null }))
        expect((await requestOrgBillingPreview(authFetch, "acme", plan)).kind).toBe("error")

        const wrongTotal = { ...invoice, subtotalCents: invoice.subtotalCents + 100 }
        authFetch.mockResolvedValueOnce(jsonResponse({ invoice: wrongTotal, taxPreview: null }))
        expect((await requestOrgBillingPreview(authFetch, "acme", plan)).kind).toBe("error")
    })
})
