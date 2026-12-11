import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { buildOrgInvoice, orgCheckoutReturnTarget } from "@/lib/org-billing"
import { describeCheckoutReturn } from "@/lib/team-checkout"
import { OrganizationBillingPanel } from "@/components/org/organization-billing-panel"
import type { OrganizationRecord } from "@/types/organization"

const api = vi.hoisted(() => ({
    billingPreview: vi.fn(), checkout: vi.fn(), planPreview: vi.fn(), planChange: vi.fn(), portal: vi.fn(),
    openCheckout: vi.fn(), quote: vi.fn(),
}))

vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => vi.fn() }))
vi.mock("@/lib/team-checkout", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/team-checkout")>()
    return { ...actual, openCheckout: api.openCheckout }
})
vi.mock("@/lib/org-billing", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/org-billing")>()
    return { ...actual,
        requestOrgBillingPreview: api.billingPreview,
        requestOrgCheckout: api.checkout,
        requestOrgPlanPreview: api.planPreview,
        requestOrgPlanChange: api.planChange,
        requestOrgBillingPortal: api.portal,
        requestOrgQuote: api.quote,
    }
})

function organization(
    status: "TRIALING" | "ACTIVE" | "PAST_DUE" | "MANUAL" = "TRIALING",
    billing: Partial<NonNullable<OrganizationRecord["billing"]>> = {},
): OrganizationRecord {
    return {
        id: "org-1", name: "Acme", slug: "acme", domain: null, ownerId: "owner", createdAt: "", updatedAt: "",
        myRole: "OWNER", capabilities: {} as OrganizationRecord["capabilities"], _count: { members: 3, teams: 0, projects: 0, templates: 0, suites: 0, analyses: 0 },
        policies: { region: "US" },
        billing: { planTier: "ORGANIZATION", status, seatLimit: 20, billingCycle: "annual", dedicatedServerRegion: null,
            hasBillingPortal: true, paidViaCheckout: status === "ACTIVE" || status === "PAST_DUE", onboardingStatus: "ACTIVE", trialEndsAt: "2027-01-01", ...billing },
    }
}

describe("Organization billing panel", () => {
    it("shows monthly and annual itemized totals and keeps coming-soon features unavailable", () => {
        const { rerender } = render(<OrganizationBillingPanel organization={organization()} onRefresh={vi.fn()} />)
        expect(screen.getByText("Organization base plan (includes 20 people)")).toBeTruthy()
        expect(screen.getByText("People (20 of 20 included)")).toBeTruthy()
        expect(screen.getAllByText("$79.00").length).toBeGreaterThan(0)
        expect(screen.getByText("Your 7-day trial needs no card and uses keyword search only.")).toBeTruthy()
        for (const label of ["SSO / SAML", "IP allowlist", "Custom index (Qdrant or Pinecone)"]) {
            expect(screen.getByText(label)).toBeTruthy()
        }
        expect(screen.getAllByText(/Coming soon/)).toHaveLength(3)
        expect(screen.queryByRole("checkbox", { name: /SSO|allowlist|index/i })).toBeNull()

        fireEvent.change(screen.getByRole("combobox", { name: "Billing cycle" }), { target: { value: "annual" } })
        rerender(<OrganizationBillingPanel organization={organization()} onRefresh={vi.fn()} />)
        expect(screen.getAllByText(/2 months free/).length).toBeGreaterThan(0)
    })

    it("20 people cost only the base plan, each person past 20 adds one charge, and fewer than 20 is refused", () => {
        render(<OrganizationBillingPanel organization={organization()} onRefresh={vi.fn()} />)
        const input = screen.getByRole("spinbutton", { name: "People" }) as HTMLInputElement
        const preview = screen.getByRole("button", { name: "Preview invoice" }) as HTMLButtonElement
        expect(input.value).toBe("20")
        expect(screen.getByText("People (20 of 20 included)")).toBeTruthy()
        fireEvent.change(input, { target: { value: "21" } })
        expect(screen.getByText("Extra people (1 beyond the 20 included)")).toBeTruthy()
        expect(screen.getAllByText("$91.00").length).toBeGreaterThan(0)
        fireEvent.change(input, { target: { value: "9" } })
        expect(screen.getByRole("alert").textContent).toMatch(/At least 20: the base plan includes 20 people/)
        expect(preview.disabled).toBe(true)
    })

    it("locks choices during and after preview, refuses mismatched preview, and checks out exact choices", async () => {
        const plan = { cycle: "annual" as const, people: 25, serverRegion: "APAC" as const }
        const invoice = buildOrgInvoice(plan)
        let resolvePreview!: (value: unknown) => void
        api.billingPreview.mockReturnValueOnce(new Promise((resolve) => { resolvePreview = resolve }))
        api.checkout.mockResolvedValueOnce({ kind: "redirect", url: "https://pay.example/checkout" })
        api.openCheckout.mockClear()
        render(<OrganizationBillingPanel organization={organization()} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("combobox", { name: "Billing cycle" }), { target: { value: "annual" } })
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "25" } })
        fireEvent.change(screen.getByRole("combobox", { name: "Dedicated indexing server" }), { target: { value: "APAC" } })
        fireEvent.click(screen.getByRole("button", { name: "Preview invoice" }))
        expect(screen.getByRole("combobox", { name: "Dedicated indexing server" })).toBeDisabled()
        resolvePreview({ kind: "preview", invoice: { ...invoice, people: 4 }, taxPreview: null })
        await screen.findByRole("alert")
        expect(screen.queryByRole("button", { name: "Continue to payment" })).toBeNull()

        api.billingPreview.mockResolvedValueOnce({ kind: "preview", invoice, taxPreview: null })
        fireEvent.click(screen.getByRole("button", { name: "Preview invoice" }))
        await screen.findByRole("button", { name: "Continue to payment" })
        expect(screen.getByRole("combobox", { name: "Dedicated indexing server" })).toBeDisabled()
        // Billing has no data-region choice: it is not a purchase, and nothing here would act on it.
        expect(screen.queryByRole("combobox", { name: "Data region" })).toBeNull()
        expect(screen.queryByText(/data region/i)).toBeNull()
        // One invoice on screen: the preview replaces the live one instead of stacking under it.
        expect(screen.getAllByText("Itemized invoice")).toHaveLength(1)
        fireEvent.click(screen.getByRole("button", { name: "Continue to payment" }))
        await waitFor(() => expect(api.checkout).toHaveBeenCalledWith(expect.any(Function), "acme", plan))
        expect(api.openCheckout).toHaveBeenCalledWith("https://pay.example/checkout")
    })

    it("previews active plan changes, confirms the previewed values, and shows due-today copy", async () => {
        api.planPreview.mockResolvedValueOnce({ kind: "preview", cycle: "annual", people: 21, seatLimit: 21,
            serverRegion: "US", immediateCharge: { amount: 0, currency: "USD", tax: null, customerCredits: 0 }, nextBillingDate: null })
        api.planChange.mockResolvedValueOnce({ kind: "pending", people: 21, seatLimit: 21, serverRegion: "US" })
        const refresh = vi.fn()
        render(<OrganizationBillingPanel organization={organization("ACTIVE")} onRefresh={refresh} />)
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "21" } })
        fireEvent.change(screen.getByRole("combobox", { name: "Dedicated indexing server" }), { target: { value: "US" } })
        fireEvent.click(screen.getByRole("button", { name: "Preview change" }))
        expect(await screen.findByText("Nothing is due today.")).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Confirm" }))
        await waitFor(() => expect(api.planChange).toHaveBeenCalledWith(expect.any(Function), "acme", { people: 21, serverRegion: "US" }))
        await waitFor(() => expect(refresh).toHaveBeenCalled())
        expect(await screen.findByText(/change to 21 people is being applied/i)).toBeTruthy()
    })

    it("shows the manual billing message and directs past-due owners to Manage billing", () => {
        const manual = render(<OrganizationBillingPanel organization={organization("MANUAL")} onRefresh={vi.fn()} />)
        expect(screen.getByText("Billing for this Organization is handled by the SRA team.")).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Manage billing" })).toBeNull()
        manual.unmount()

        render(<OrganizationBillingPanel organization={organization("PAST_DUE")} onRefresh={vi.fn()} />)
        expect(screen.getByText(/payment needs attention/i)).toBeTruthy()
        expect(screen.getByRole("button", { name: "Manage billing" })).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Preview change" })).toBeNull()
    })

    it("names Organization on the checkout return and sends buyers to its settings", () => {
        const returnCopy = describeCheckoutReturn(new URLSearchParams("billing=organization&status=succeeded"))
        expect(returnCopy?.text).toContain("Organization")
        expect(orgCheckoutReturnTarget("acme", new URLSearchParams("status=succeeded&email=buyer%40example.com")))
            .toBe("/org/acme/settings?billing=organization&status=succeeded")
    })

    it("tells the owner the $149 server setup is billed separately when a plan change adds a server", async () => {
        api.planPreview.mockResolvedValueOnce({ kind: "preview", cycle: "monthly", people: 20, seatLimit: 20,
            serverRegion: "EU", immediateCharge: { amount: 32900, currency: "USD", tax: null, customerCredits: 0 },
            setupFee: { amountCents: 14900, currency: "USD" }, nextBillingDate: null })
        api.planChange.mockResolvedValueOnce({ kind: "pending", people: 20, seatLimit: 20, serverRegion: "EU",
            setupFee: { amountCents: 14900, currency: "USD" } })
        render(<OrganizationBillingPanel organization={organization("ACTIVE")} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("combobox", { name: "Dedicated indexing server" }), { target: { value: "EU" } })
        fireEvent.click(screen.getByRole("button", { name: "Preview change" }))
        expect(await screen.findByText(/Server setup: \$149\.00 one time\. Our team bills this separately/)).toBeTruthy()
        fireEvent.click(screen.getByRole("button", { name: "Confirm" }))
        expect(await screen.findByText(/\$149\.00 server setup is billed separately by our team/)).toBeTruthy()
    })

    it("shows a credit instead of \"Nothing is due today\" when the change leaves the customer owed money", async () => {
        api.planPreview.mockResolvedValueOnce({ kind: "preview", cycle: "monthly", people: 22, seatLimit: 22,
            serverRegion: null, immediateCharge: { amount: 0, currency: "USD", tax: null, customerCredits: 30500 },
            setupFee: null, nextBillingDate: null })
        render(<OrganizationBillingPanel organization={organization("ACTIVE")} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "22" } })
        fireEvent.click(screen.getByRole("button", { name: "Preview change" }))
        expect(await screen.findByText(/You will be credited \$305\.00\. Nothing is due today/)).toBeTruthy()
        expect(screen.queryByText("Nothing is due today.")).toBeNull()
    })

    it("hides the setup line when no server is added and keeps Preview change off for a no-op", async () => {
        api.planPreview.mockResolvedValueOnce({ kind: "preview", cycle: "monthly", people: 22, seatLimit: 22,
            serverRegion: null, immediateCharge: { amount: 0, currency: "USD", tax: null, customerCredits: 0 },
            setupFee: null, nextBillingDate: null })
        render(<OrganizationBillingPanel organization={organization("ACTIVE")} onRefresh={vi.fn()} />)
        expect((screen.getByRole("button", { name: "Preview change" }) as HTMLButtonElement).disabled).toBe(true)
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "22" } })
        fireEvent.click(screen.getByRole("button", { name: "Preview change" }))
        await screen.findByText("Nothing is due today.")
        expect(screen.queryByText(/Server setup/)).toBeNull()
    })

    it("lets a past-due organization without a subscription buy, but sends one with a subscription to Manage billing", () => {
        const noSub = render(<OrganizationBillingPanel organization={organization("PAST_DUE", { hasBillingPortal: false, paidViaCheckout: false })} onRefresh={vi.fn()} />)
        expect(screen.getByRole("button", { name: "Preview invoice" })).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Manage billing" })).toBeNull()
        noSub.unmount()
        render(<OrganizationBillingPanel organization={organization("PAST_DUE")} onRefresh={vi.fn()} />)
        expect(screen.queryByRole("button", { name: "Preview invoice" })).toBeNull()
    })

    it("only lets the owner act, and says so to everyone else", () => {
        const viewer = organization()
        viewer.myRole = "ADMIN"
        render(<OrganizationBillingPanel organization={viewer} onRefresh={vi.fn()} />)
        expect((screen.getByRole("button", { name: "Preview invoice" }) as HTMLButtonElement).disabled).toBe(true)
        expect(screen.getByText("Only the Organization owner can manage billing.")).toBeTruthy()
    })
})

describe("Organization checkout return", () => {
    afterEach(() => {
        vi.useRealTimers()
        window.history.replaceState({}, "", "/")
    })

    it("shows the payment note and keeps checking until the organization is active", async () => {
        vi.useFakeTimers()
        window.history.replaceState({}, "", "/org/acme/settings?billing=organization&status=succeeded")
        const refresh = vi.fn()
        const { rerender } = render(<OrganizationBillingPanel organization={organization("TRIALING")} onRefresh={refresh} />)
        expect(screen.getByRole("status").textContent).toMatch(/Organization turns on as soon as the payment is confirmed/)
        expect(refresh).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(5000)
        expect(refresh).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(10000)
        expect(refresh).toHaveBeenCalledTimes(3)

        rerender(<OrganizationBillingPanel organization={organization("ACTIVE")} onRefresh={refresh} />)
        expect(screen.getByRole("status").textContent).toBe("Thank you. Your Organization plan is active.")
        await vi.advanceTimersByTimeAsync(30000)
        expect(refresh).toHaveBeenCalledTimes(3)
    })

    it("stops checking after about two minutes", async () => {
        vi.useFakeTimers()
        window.history.replaceState({}, "", "/org/acme/settings?billing=organization&status=processing")
        const refresh = vi.fn()
        render(<OrganizationBillingPanel organization={organization("TRIALING")} onRefresh={refresh} />)
        await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
        expect(refresh).toHaveBeenCalledTimes(24)
    })

    it("tells the buyer when confirmation is taking long instead of going quiet", async () => {
        vi.useFakeTimers()
        window.history.replaceState({}, "", "/org/acme/settings?billing=organization&status=processing")
        render(<OrganizationBillingPanel organization={organization("TRIALING")} onRefresh={vi.fn()} />)
        expect(screen.queryByText(/Still waiting for the payment/)).toBeNull()
        await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60 * 1000 + 1000) })
        expect(screen.getByText(/Still waiting for the payment to be confirmed/)).toBeTruthy()
    })

    it("shows a failed payment as an alert and does not poll", async () => {
        vi.useFakeTimers()
        window.history.replaceState({}, "", "/org/acme/settings?billing=organization&status=failed")
        const refresh = vi.fn()
        render(<OrganizationBillingPanel organization={organization("TRIALING")} onRefresh={refresh} />)
        expect(screen.getByRole("alert").textContent).toMatch(/did not go through/)
        await vi.advanceTimersByTimeAsync(30000)
        expect(refresh).not.toHaveBeenCalled()
    })

    it("shows nothing for a Team or Pro return on the organization page", () => {
        window.history.replaceState({}, "", "/org/acme/settings?billing=team&status=succeeded")
        render(<OrganizationBillingPanel organization={organization("TRIALING")} onRefresh={vi.fn()} />)
        expect(screen.queryByRole("status")).toBeNull()
    })

    it("shows no tax and labels the total before tax until Dodo knows the billing country", async () => {
        const plan = { cycle: "monthly" as const, people: 23, serverRegion: null }
        const invoice = buildOrgInvoice(plan)
        const unknownCountry = { subtotalCents: invoice.subtotalCents, discountCents: 0, taxCents: 0, totalCents: invoice.subtotalCents, currency: "USD", billingCountry: null, nextBillingDate: null }
        api.billingPreview.mockResolvedValueOnce({ kind: "preview", invoice, taxPreview: unknownCountry })
        const { unmount } = render(<OrganizationBillingPanel organization={organization()} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("combobox", { name: "Billing cycle" }), { target: { value: "monthly" } })
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "23" } })
        fireEvent.click(screen.getByRole("button", { name: "Preview invoice" }))
        await screen.findByRole("button", { name: "Continue to payment" })
        const dialog = screen.getByLabelText("Organization invoice preview")
        expect(dialog.textContent).toMatch(/Due today \(before tax\)/)
        expect(dialog.textContent).toMatch(/Tax is added at checkout/)
        expect(dialog.textContent).not.toMatch(/\bTax\$/)
        unmount()

        api.billingPreview.mockResolvedValueOnce({ kind: "preview", invoice, taxPreview: { ...unknownCountry, taxCents: 900, totalCents: invoice.subtotalCents + 900, billingCountry: "DE" } })
        render(<OrganizationBillingPanel organization={organization()} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("combobox", { name: "Billing cycle" }), { target: { value: "monthly" } })
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "23" } })
        fireEvent.click(screen.getByRole("button", { name: "Preview invoice" }))
        await screen.findByRole("button", { name: "Continue to payment" })
        const taxed = screen.getByLabelText("Organization invoice preview").textContent || ""
        expect(taxed).toMatch(/Tax\$9\.00/)
        expect(taxed).toMatch(/Due today\$/)
    })

    it("makes the buttons usable again when the page comes back from the payment page", async () => {
        const plan = { cycle: "monthly" as const, people: 23, serverRegion: null }
        const invoice = buildOrgInvoice(plan)
        api.billingPreview.mockResolvedValueOnce({ kind: "preview", invoice, taxPreview: null })
        api.checkout.mockResolvedValueOnce({ kind: "redirect", url: "https://pay.example/c" })
        render(<OrganizationBillingPanel organization={organization()} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("combobox", { name: "Billing cycle" }), { target: { value: "monthly" } })
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "23" } })
        fireEvent.click(screen.getByRole("button", { name: "Preview invoice" }))
        fireEvent.click(await screen.findByRole("button", { name: "Continue to payment" }))
        await screen.findByRole("button", { name: "Opening payment..." })
        const back = new Event("pageshow") as Event & { persisted: boolean }
        back.persisted = true
        window.dispatchEvent(back)
        expect(await screen.findByRole("button", { name: "Continue to payment" })).toBeTruthy()
        expect((screen.getByRole("button", { name: "Continue to payment" }) as HTMLButtonElement).disabled).toBe(false)
    })
})


describe("Orders over the online limit", () => {
    const LIMIT = 250000
    const capped = (status: "TRIALING" | "ACTIVE" = "TRIALING", billing: Partial<NonNullable<OrganizationRecord["billing"]>> = {}) =>
        organization(status, { orderLimitCents: LIMIT, ...billing })

    it("offers a quote instead of a preview for annual with a server, and the form sends the same plan", async () => {
        api.quote.mockResolvedValueOnce({ kind: "sent", updated: false })
        render(<OrganizationBillingPanel organization={capped()} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("combobox", { name: "Billing cycle" }), { target: { value: "annual" } })
        fireEvent.change(screen.getByRole("combobox", { name: "Dedicated indexing server" }), { target: { value: "US" } })
        expect(screen.queryByRole("button", { name: "Preview invoice" })).toBeNull()
        expect(screen.queryByRole("button", { name: "Continue to payment" })).toBeNull()
        expect(screen.getByText(/over our online limit of \$2,500\.00/)).toBeTruthy()

        fireEvent.click(screen.getByRole("button", { name: "Request a quote" }))
        expect(await screen.findByText("Enter the email address we should reply to.")).toBeTruthy()
        expect(api.quote).not.toHaveBeenCalled()

        fireEvent.change(screen.getByRole("textbox", { name: "Email to reply to" }), { target: { value: "buyer@example.com" } })
        fireEvent.change(screen.getByRole("textbox", { name: "Note" }), { target: { value: "Need an invoice" } })
        fireEvent.click(screen.getByRole("button", { name: "Request a quote" }))
        await waitFor(() => expect(api.quote).toHaveBeenCalledWith(expect.any(Function), "acme", {
            cycle: "annual", people: 20, serverRegion: "US", contactEmail: "buyer@example.com", note: "Need an invoice",
        }))
        expect(await screen.findByText(/We have your request and will reply to buyer@example\.com/)).toBeTruthy()
        expect(screen.getByRole("link", { name: "aniketsahaworkspace@gmail.com" })).toBeTruthy()
    })

    it("a sent request does not carry over to a different plan: the form comes back", async () => {
        api.quote.mockResolvedValueOnce({ kind: "sent", updated: false })
        render(<OrganizationBillingPanel organization={capped()} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("combobox", { name: "Billing cycle" }), { target: { value: "annual" } })
        fireEvent.change(screen.getByRole("combobox", { name: "Dedicated indexing server" }), { target: { value: "US" } })
        fireEvent.change(screen.getByRole("textbox", { name: "Email to reply to" }), { target: { value: "buyer@example.com" } })
        fireEvent.click(screen.getByRole("button", { name: "Request a quote" }))
        expect(await screen.findByText(/We have your request/)).toBeTruthy()
        fireEvent.change(screen.getByRole("combobox", { name: "Dedicated indexing server" }), { target: { value: "EU" } })
        expect(screen.queryByText(/We have your request/)).toBeNull()
        expect(screen.getByRole("button", { name: "Request a quote" })).toBeTruthy()
    })

    it("goes back to the normal flow when the choices come back under the limit", () => {
        render(<OrganizationBillingPanel organization={capped()} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("combobox", { name: "Billing cycle" }), { target: { value: "annual" } })
        fireEvent.change(screen.getByRole("combobox", { name: "Dedicated indexing server" }), { target: { value: "US" } })
        expect(screen.queryByRole("button", { name: "Preview invoice" })).toBeNull()
        fireEvent.change(screen.getByRole("combobox", { name: "Dedicated indexing server" }), { target: { value: "none" } })
        expect(screen.getByRole("button", { name: "Preview invoice" })).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Request a quote" })).toBeNull()
    })

    it("an order exactly at the limit still goes to payment", () => {
        // $79 + 5 x $12 = $139 monthly; set the limit to exactly that.
        render(<OrganizationBillingPanel organization={capped("TRIALING", { orderLimitCents: 13900 })} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "25" } })
        expect(screen.getByRole("button", { name: "Preview invoice" })).toBeTruthy()
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "26" } })
        expect(screen.queryByRole("button", { name: "Preview invoice" })).toBeNull()
    })

    it("with no limit in the summary, nothing changes", () => {
        render(<OrganizationBillingPanel organization={organization()} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("combobox", { name: "Billing cycle" }), { target: { value: "annual" } })
        fireEvent.change(screen.getByRole("combobox", { name: "Dedicated indexing server" }), { target: { value: "APAC" } })
        expect(screen.getByRole("button", { name: "Preview invoice" })).toBeTruthy()
    })

    it("shows the quote form when only the server knows the order is too big", async () => {
        api.billingPreview.mockResolvedValueOnce({ kind: "over-limit", message: "Over the limit." })
        render(<OrganizationBillingPanel organization={organization()} onRefresh={vi.fn()} />)
        fireEvent.click(screen.getByRole("button", { name: "Preview invoice" }))
        expect(await screen.findByRole("button", { name: "Request a quote" })).toBeTruthy()
        expect(screen.queryByRole("alert")).toBeNull()
        // Changing the choices clears it.
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "24" } })
        expect(await screen.findByRole("button", { name: "Preview invoice" })).toBeTruthy()
    })

    it("an active plan asking for more than the limit gets a quote form; shrinking or staying under does not", () => {
        // 10 people monthly with a US server is $79 + $120 + $299 = $498/month; limit $600.
        const active = () => capped("ACTIVE", { orderLimitCents: 60000, billingCycle: "monthly", seatLimit: 20, dedicatedServerRegion: "US" })
        const { unmount } = render(<OrganizationBillingPanel organization={active()} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "40" } })
        expect(screen.getByRole("button", { name: "Request a quote" })).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Preview change" })).toBeNull()
        unmount()

        render(<OrganizationBillingPanel organization={active()} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "25" } })
        expect(screen.getByRole("button", { name: "Preview change" })).toBeTruthy()
        expect(screen.queryByRole("button", { name: "Request a quote" })).toBeNull()
    })

    it("a plan already above the limit (set up by hand) can still shrink without a quote", () => {
        render(<OrganizationBillingPanel organization={capped("ACTIVE", { orderLimitCents: 10000, billingCycle: "monthly", seatLimit: 50 })} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("spinbutton", { name: "People" }), { target: { value: "50" } })
        expect(screen.getByRole("button", { name: "Preview change" })).toBeTruthy()
    })

    it("a quote request that fails shows the reason and keeps what was typed", async () => {
        api.quote.mockResolvedValueOnce({ kind: "error", message: "Only the owner can ask." })
        render(<OrganizationBillingPanel organization={capped()} onRefresh={vi.fn()} />)
        fireEvent.change(screen.getByRole("combobox", { name: "Billing cycle" }), { target: { value: "annual" } })
        fireEvent.change(screen.getByRole("combobox", { name: "Dedicated indexing server" }), { target: { value: "EU" } })
        fireEvent.change(screen.getByRole("textbox", { name: "Email to reply to" }), { target: { value: "buyer@example.com" } })
        fireEvent.click(screen.getByRole("button", { name: "Request a quote" }))
        expect(await screen.findByText("Only the owner can ask.")).toBeTruthy()
        expect((screen.getByRole("textbox", { name: "Email to reply to" }) as HTMLInputElement).value).toBe("buyer@example.com")
    })
})
