import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OrgOnboardingWizard } from "@/components/org/org-onboarding-wizard";
import { OrgServersForm } from "@/app/(org)/org/[slug]/settings/servers/page";
import { OrganizationBillingPanel } from "@/components/org/organization-billing-panel";
import type { OrganizationRecord } from "@/types/organization";

const mockAuthFetch = vi.fn();
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => mockAuthFetch }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useParams: () => ({ slug: "acme-bio" }) }));

const org = (billing: Partial<NonNullable<OrganizationRecord["billing"]>> = {}, policies: OrganizationRecord["policies"] = {}): OrganizationRecord => ({
    id: "org-1", name: "Acme Bio", slug: "acme-bio", domain: "acme-bio.com", ownerId: "u-1",
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), myRole: "OWNER",
    capabilities: { canView: true, canViewAuditLogs: true, canCreateDocuments: true, canApproveBaselines: true, canManageTemplates: true, canManageTeams: true, canManageMembers: true, canManagePolicies: true, canManageKeys: true, canManageAdmins: true, canDeleteOrg: true },
    policies: { defaultFormatId: "ieee830", embeddings: { mode: "lexical_only", provisioningStatus: "PENDING_DEDICATED_TEI" }, ...policies },
    billing: { planTier: "TRIAL", status: "TRIALING", seatLimit: 20, onboardingStatus: "NEEDS_SETUP", ...billing },
    _count: { members: 3, teams: 0, projects: 0, templates: 0, suites: 0, analyses: 0 },
} as OrganizationRecord);

const paid = (extra: Partial<NonNullable<OrganizationRecord["billing"]>> = {}, policies: OrganizationRecord["policies"] = {}) =>
    org({ planTier: "ORGANIZATION", status: "ACTIVE", hasBillingPortal: true, paidViaCheckout: true, onboardingStatus: "ACTIVE", billingCycle: "monthly", ...extra }, policies);

const next = () => fireEvent.click(screen.getByRole("button", { name: "Continue" }));
const toStep = (n: number) => { for (let i = 1; i < n; i += 1) next(); };
const renderWizard = (organization: OrganizationRecord) =>
    render(<OrgOnboardingWizard organization={organization} existingTemplates={[]} onSubmitted={vi.fn(async () => {})} />);

beforeEach(() => mockAuthFetch.mockReset());

describe("Setup wizard: the dedicated server is bought in Billing, not requested here", () => {
    it("does not offer it as a free choice when the plan has none, and points to Billing", () => {
        renderWizard(org());
        toStep(3);
        expect(screen.getByText("Dedicated indexing server (we run it for you)")).toBeTruthy();
        const link = screen.getByRole("link", { name: "Add it in Billing" });
        expect(link.getAttribute("href")).toBe("/org/acme-bio/settings#billing");
        expect(screen.getByText(/from \$299 a month plus a one-time \$149 setup/)).toBeTruthy();
        // The other choices are still radios; the dedicated card is not one of them.
        expect(screen.getAllByRole("radio")).toHaveLength(5);
        expect(screen.getByRole("radio", { name: /Organization Gemini Embeddings/ })).toBeTruthy();
    });

    it("shows it as included and selected when the plan has one, with its status", () => {
        renderWizard(paid({ dedicatedServerRegion: "EU", estimatedReadyAt: "2026-12-12T10:00:00Z" }));
        toStep(3);
        expect(screen.getAllByRole("radio")).toHaveLength(6);
        expect((screen.getByRole("radio", { name: /Dedicated indexing server/ }) as HTMLInputElement).checked).toBe(true);
        expect(screen.getByText(/Included in your plan\. Your dedicated indexing server in EU is being set up/)).toBeTruthy();
        expect(screen.queryByRole("link", { name: "Add it in Billing" })).toBeNull();
    });

    it("keeps an earlier request for one selectable, so nobody loses it", () => {
        const earlier = org({ intakeJson: { needsDedicatedTei: true, requestedIndexingMode: "zero_third_party_tei" } as never });
        renderWizard(earlier);
        toStep(3);
        expect(screen.getAllByRole("radio")).toHaveLength(6);
        expect(screen.queryByRole("link", { name: "Add it in Billing" })).toBeNull();
    });
});

describe("Setup wizard: an organization that has paid saves, it does not submit a request", () => {
    it("asks for no contact email, saves with one button, and says nothing is waiting on us", async () => {
        mockAuthFetch.mockResolvedValue(new Response(JSON.stringify({ success: true, data: { onboarding: { saved: true, onboardingStatus: "ACTIVE", intakeSubmittedAt: null, estimatedReadyAt: null } } }), { status: 201, headers: { "Content-Type": "application/json" } }));
        renderWizard(paid());
        expect(screen.queryByPlaceholderText("platform-team@acme-bio.com")).toBeNull();
        toStep(6);
        expect(screen.getByText("Anything you want us to do by hand (optional)")).toBeTruthy();
        expect(screen.queryByRole("button", { name: /Submit setup request/i })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

        await waitFor(() => expect(mockAuthFetch).toHaveBeenCalledWith(expect.stringContaining("/organizations/acme-bio/onboarding"), expect.objectContaining({ method: "POST" })));
        const body = JSON.parse(mockAuthFetch.mock.calls[0][1].body);
        expect(body).not.toHaveProperty("opsContactEmail");
        expect(await screen.findByText(/Your preferences for .* are saved and in effect/)).toBeTruthy();
        expect(screen.getByText(/Nothing is waiting on us/)).toBeTruthy();
        expect(screen.queryByText(/24-48h turnaround/)).toBeNull();
    });

    it("names the last step Save, not Submit, once the org has paid", () => {
        renderWizard(paid());
        expect(screen.getByRole("button", { name: /Custom Details & Save/ })).toBeTruthy();
        expect(screen.queryByRole("button", { name: /Custom Details, Files & Submit/ })).toBeNull();
    });

    it("mentions a dedicated server that is still being set up after saving", async () => {
        mockAuthFetch.mockResolvedValue(new Response(JSON.stringify({ success: true, data: { onboarding: { saved: true, intakeSubmittedAt: null, estimatedReadyAt: "2026-12-12T10:00:00Z" } } }), { status: 201, headers: { "Content-Type": "application/json" } }));
        renderWizard(paid({ dedicatedServerRegion: "INDIA" }));
        toStep(6);
        fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
        expect(await screen.findByText(/dedicated indexing server in India is being set up/)).toBeTruthy();
    });

    it("a trial saves directly too: no contact email, one Save button, no 24-48h request", async () => {
        mockAuthFetch.mockResolvedValue(new Response(JSON.stringify({ success: true, data: { onboarding: { saved: true, onboardingStatus: "ACTIVE", intakeSubmittedAt: null, estimatedReadyAt: null } } }), { status: 201, headers: { "Content-Type": "application/json" } }));
        renderWizard(org());
        expect(screen.queryByPlaceholderText("platform-team@acme-bio.com")).toBeNull();
        toStep(6);
        expect(screen.queryByRole("button", { name: /Submit setup request/ })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
        await waitFor(() => expect(mockAuthFetch).toHaveBeenCalledWith(expect.stringContaining("/organizations/acme-bio/onboarding"), expect.objectContaining({ method: "POST" })));
        expect(JSON.parse(mockAuthFetch.mock.calls[0][1].body)).not.toHaveProperty("opsContactEmail");
        expect(await screen.findByText(/Nothing is waiting on us/)).toBeTruthy();
    });

    it("the 24-48h wording about SSO is gone for an organization that saves directly", () => {
        renderWizard(org());
        toStep(5);
        expect(screen.queryByText(/24-48h provisioning/)).toBeNull();
        expect(screen.getByText(/Tell us you want SSO \/ SAML/)).toBeTruthy();
    });

    it("only an organization we run by hand still needs a contact email and sends a request", async () => {
        renderWizard(org({ status: "MANUAL" }));
        expect(screen.getByPlaceholderText("platform-team@acme-bio.com")).toBeTruthy();
        toStep(6);
        expect(screen.getByRole("button", { name: /Submit setup request \(24-48h\)/ })).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: /Submit setup request/ }));
        expect(mockAuthFetch).not.toHaveBeenCalled();
    });

    it("every other state saves directly: trial, cancelled, active without a subscription, past due", () => {
        for (const billing of [{ status: "CANCELED" }, { status: "TRIALING" }, { status: "ACTIVE", paidViaCheckout: false }, { status: "PAST_DUE" }] as const) {
            const { unmount } = renderWizard(org({ ...billing }));
            expect(screen.queryByPlaceholderText("platform-team@acme-bio.com")).toBeNull();
            unmount();
        }
    });
});

describe("Servers & indexing: shows the dedicated server, or where to get one", () => {
    const refresh = vi.fn(async () => {});

    it("says the server's state when the plan has one", () => {
        render(<OrgServersForm organization={paid({ dedicatedServerRegion: "EU", estimatedReadyAt: "2026-12-12T10:00:00Z" })} refresh={refresh} />);
        const card = screen.getByRole("status", { name: "Dedicated indexing server" });
        expect(card.textContent).toMatch(/Dedicated indexing server: EU\./);
        expect(card.textContent).toMatch(/being set up/);
    });

    it("says it is in use once ops have saved its address and the org uses private indexing", () => {
        const ready = paid({ dedicatedServerRegion: "EU" }, { embeddings: { mode: "zero_third_party_tei", provisioningStatus: "ACTIVE", opsManagedTeiUrl: "https://eu.indexing.example.com" } });
        render(<OrgServersForm organization={ready} refresh={refresh} />);
        expect(screen.getByRole("status", { name: "Dedicated indexing server" }).textContent).toMatch(/set up and in use/);
    });

    it("says it is ready but not in use when the org chose another way to index", () => {
        const ready = paid({ dedicatedServerRegion: "US" }, { embeddings: { mode: "org_byok_openai", provisioningStatus: "ACTIVE", opsManagedTeiUrl: "https://us.indexing.example.com" } });
        render(<OrgServersForm organization={ready} refresh={refresh} />);
        expect(screen.getByRole("status", { name: "Dedicated indexing server" }).textContent).toMatch(/Choose "Private indexing server" under Servers & indexing to use it/);
    });

    it("points to Billing when there is none, and says running your own is free", () => {
        render(<OrgServersForm organization={org()} refresh={refresh} />);
        expect(screen.getByRole("link", { name: "Billing" }).getAttribute("href")).toBe("/org/acme-bio/settings#billing");
        expect(screen.getByText(/Running your own is free/)).toBeTruthy();
        expect(screen.queryByRole("status", { name: "Dedicated indexing server" })).toBeNull();
    });
});

describe("Billing: the server add-on explains itself and links to where it is used", () => {
    it("tells someone who runs their own server they do not need to buy one", () => {
        render(<OrganizationBillingPanel organization={org()} onRefresh={vi.fn()} />);
        expect(screen.getByRole("combobox", { name: "Dedicated indexing server" })).toBeTruthy();
        expect(screen.queryByRole("combobox", { name: /embedding/i })).toBeNull();
        expect(screen.getByText(/Already have your own\? You do not need this/)).toBeTruthy();
        expect(screen.getByRole("link", { name: "Servers & indexing" }).getAttribute("href")).toBe("/org/acme-bio/settings/servers");
    });

    it("shows the server's state on an active plan, with a link to manage indexing", () => {
        render(<OrganizationBillingPanel organization={paid({ dedicatedServerRegion: "APAC", seatLimit: 20 })} onRefresh={vi.fn()} />);
        expect(screen.getByText(/dedicated indexing server in Asia-Pacific is being set up/)).toBeTruthy();
        expect(screen.getByRole("link", { name: "Manage indexing" }).getAttribute("href")).toBe("/org/acme-bio/settings/servers");
    });

    it("says nothing about a server when the plan has none", () => {
        render(<OrganizationBillingPanel organization={paid()} onRefresh={vi.fn()} />);
        expect(screen.queryByRole("link", { name: "Manage indexing" })).toBeNull();
    });
});

describe("Review fixes: the paid rule is the same for every role, and the copy fits each plan", () => {
    it("lets an ADMIN of a paid organization (who has no billing portal) save the wizard directly too", () => {
        const asAdmin = paid({ hasBillingPortal: false })
        asAdmin.myRole = "ADMIN"
        renderWizard(asAdmin)
        expect(screen.queryByPlaceholderText("platform-team@acme-bio.com")).toBeNull()
        toStep(6)
        expect(screen.getByRole("button", { name: "Save settings" })).toBeTruthy()
    })

    it("shows a past-due paid organization's plan, not the checkout form, to someone who is not the owner", () => {
        const asAdmin = org({ status: "PAST_DUE", hasBillingPortal: false, paidViaCheckout: true })
        asAdmin.myRole = "ADMIN"
        render(<OrganizationBillingPanel organization={asAdmin} onRefresh={vi.fn()} />)
        expect(screen.queryByRole("button", { name: "Preview invoice" })).toBeNull()
        expect(screen.getByText("Only the Organization owner can manage billing.")).toBeTruthy()
    })

    it("does not say a cancelled plan still has its server", () => {
        render(<OrgServersForm organization={org({ status: "CANCELED", dedicatedServerRegion: "EU", paidViaCheckout: false })} refresh={vi.fn(async () => {})} />)
        expect(screen.queryByRole("status", { name: "Dedicated indexing server" })).toBeNull()
    })

    it("tells an organization we run by hand to contact us, instead of sending them to a Billing page with no purchase", () => {
        const manual = org({ status: "MANUAL", paidViaCheckout: false, hasBillingPortal: false })
        const wizard = renderWizard(manual)
        toStep(3)
        expect(screen.getByText(/Your plan is managed by our team, so contact us to add one/)).toBeTruthy()
        expect(screen.queryByRole("link", { name: "Add it in Billing" })).toBeNull()
        wizard.unmount()
        render(<OrgServersForm organization={manual} refresh={vi.fn(async () => {})} />)
        expect(screen.getByText(/Your plan is managed by our team, so contact us to add one/)).toBeTruthy()
        expect(screen.queryByRole("link", { name: "Billing" })).toBeNull()
    })

    it("shows an annual subscriber yearly server prices when changing the plan", () => {
        render(<OrganizationBillingPanel organization={paid({ billingCycle: "annual" })} onRefresh={vi.fn()} />)
        const options = Array.from(screen.getByRole("combobox", { name: "Dedicated indexing server" }).querySelectorAll("option")).map((o) => o.textContent)
        expect(options).toContain("US ($2,990.00/year)")
        expect(options.join(" ")).not.toMatch(/\/month/)
    })

    it("does the same when changing an active plan: typing is never clamped, and Preview change waits for a valid number", () => {
        render(<OrganizationBillingPanel organization={paid({ seatLimit: 20 })} onRefresh={vi.fn()} />)
        const input = screen.getByRole("spinbutton", { name: "People" }) as HTMLInputElement
        const preview = screen.getByRole("button", { name: "Preview change" }) as HTMLButtonElement
        fireEvent.change(input, { target: { value: "1" } })
        expect(input.value).toBe("1")
        expect(screen.getByRole("alert").textContent).toMatch(/At least 20: the base plan includes 20 people/)
        expect(preview.disabled).toBe(true)
        fireEvent.change(input, { target: { value: "22" } })
        expect(input.value).toBe("22")
        expect(preview.disabled).toBe(false)
    })

    it("lets you type 22 into People without it jumping to the minimum, and waits for a valid number before pricing", () => {
        render(<OrganizationBillingPanel organization={org()} onRefresh={vi.fn()} />)
        const input = screen.getByRole("spinbutton", { name: "People" }) as HTMLInputElement
        const preview = screen.getByRole("button", { name: "Preview invoice" }) as HTMLButtonElement
        fireEvent.change(input, { target: { value: "1" } })
        expect(input.value).toBe("1")
        expect(screen.getByRole("alert").textContent).toMatch(/At least 20: the base plan includes 20 people/)
        expect(preview.disabled).toBe(true)
        fireEvent.change(input, { target: { value: "22" } })
        expect(input.value).toBe("22")
        expect(screen.queryByRole("alert")).toBeNull()
        expect(preview.disabled).toBe(false)
        fireEvent.change(input, { target: { value: "" } })
        expect(input.value).toBe("")
        expect(preview.disabled).toBe(true)
        fireEvent.change(input, { target: { value: "10001" } })
        expect(screen.getByRole("alert").textContent).toMatch(/At most 10,000/)
        expect(preview.disabled).toBe(true)
    })
})
