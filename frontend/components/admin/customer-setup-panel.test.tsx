import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CustomerSetupPanel } from "@/components/admin/customer-setup-panel";
import type { AdminOrgRecord, AdminOrgsOverview } from "@/lib/admin-api";

const org = (over: Partial<AdminOrgRecord> = {}): AdminOrgRecord => ({
    id: "org-uuid-1",
    orgRef: "org-uuid...",
    slug: "acme-bio",
    createdAt: "2026-12-09T01:00:00Z",
    billing: { planTier: "TRIAL", status: "TRIALING", billingCycle: null, seatLimit: 10, currentPeriodEnd: null, onboardingStatus: "NEEDS_SETUP", opsNotes: null },
    readiness: {
        hasProviderKey: false, embeddingsMode: "lexical_only", provisioningStatus: "PENDING", hasOpsManagedTei: false,
        hasPrivateTei: false, membersCount: 3, invitesCount: 0, teamsCount: 0, projectsCount: 0,
    },
    ...over,
} as AdminOrgRecord);

const overview = (orgs: AdminOrgRecord[] = [org()]): AdminOrgsOverview => ({
    checkedAt: "2026-12-10T00:00:00Z",
    callerRole: "FULL_ADMIN",
    summary: { total: orgs.length, needsSetup: 0, paidActive: 0, pastDue: 0, noProviderKeys: 0 },
    organizations: orgs,
} as AdminOrgsOverview);

function renderPanel(over: Partial<React.ComponentProps<typeof CustomerSetupPanel>> = {}) {
    const onSetupOrg = vi.fn().mockResolvedValue(null);
    const onSetupTeam = vi.fn().mockResolvedValue(null);
    render(<CustomerSetupPanel data={overview()} loading={false} callerRole="FULL_ADMIN" onSetupOrg={onSetupOrg} onSetupTeam={onSetupTeam} {...over} />);
    return { onSetupOrg, onSetupTeam };
}

const fillOrg = (people = "400", note = "Invoice 114, $9,120 a year") => {
    fireEvent.change(screen.getByLabelText("Organization"), { target: { value: "org-uuid-1" } });
    fireEvent.change(screen.getByLabelText("People"), { target: { value: people } });
    fireEvent.change(screen.getByLabelText("What was agreed"), { target: { value: note } });
};

describe("Set up for this customer: Organization", () => {
    it("reviews, then sets a manual plan with exactly what was entered", async () => {
        const { onSetupOrg } = renderPanel();
        fillOrg();
        fireEvent.change(screen.getByLabelText("Dedicated indexing server"), { target: { value: "EU" } });
        fireEvent.click(screen.getByRole("button", { name: "Review" }))
        const review = screen.getByLabelText("Review organization setup");
        expect(review.textContent).toMatch(/acme-bio/);
        expect(review.textContent).toMatch(/400 people, billed annual/);
        expect(review.textContent).toMatch(/Dedicated server in EU, setup still to do/);
        expect(review.textContent).toMatch(/never renews or expires on its own/);
        expect(onSetupOrg).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole("button", { name: "Confirm set up" }));
        await waitFor(() => expect(onSetupOrg).toHaveBeenCalledTimes(1));
        expect(onSetupOrg).toHaveBeenCalledWith("org-uuid-1", {
            planTier: "ORGANIZATION", status: "MANUAL", seatLimit: 400, billingCycle: "annual",
            dedicatedServerRegion: "EU", onboardingStatus: "IN_PROGRESS", dedicatedServerReady: false, opsNotes: "Invoice 114, $9,120 a year",
        });
        expect(await screen.findByText("Organization set up. It now shows as a manual plan.")).toBeTruthy();
    });

    it("marks onboarding active when there is no server, or when the server is already set up", async () => {
        const { onSetupOrg } = renderPanel();
        fillOrg("50");
        fireEvent.click(screen.getByRole("button", { name: "Review" }));
        fireEvent.click(screen.getByRole("button", { name: "Confirm set up" }));
        await waitFor(() => expect(onSetupOrg).toHaveBeenCalledTimes(1));
        expect(onSetupOrg.mock.calls[0][1]).toMatchObject({ dedicatedServerRegion: null, onboardingStatus: "ACTIVE" });

        fillOrg("60");
        fireEvent.change(screen.getByLabelText("Dedicated indexing server"), { target: { value: "INDIA" } });
        fireEvent.click(screen.getByLabelText("The server is already set up"));
        fireEvent.click(screen.getByRole("button", { name: "Review" }));
        fireEvent.click(screen.getByRole("button", { name: "Confirm set up" }));
        await waitFor(() => expect(onSetupOrg).toHaveBeenCalledTimes(2));
        // Ticked: the customer's pages show the server as set up, and an earlier mark is only removed by sending false.
        expect(onSetupOrg.mock.calls[1][1]).toMatchObject({ dedicatedServerRegion: "INDIA", onboardingStatus: "ACTIVE", dedicatedServerReady: true });
        expect(onSetupOrg.mock.calls[0][1]).not.toHaveProperty("dedicatedServerReady");
    });

    it("sends a confirmation email only when ticked, to the address typed, and needs a valid address", async () => {
        const { onSetupOrg } = renderPanel();
        fillOrg("50");
        expect(screen.queryByLabelText("Confirmation email")).toBeNull();
        fireEvent.click(screen.getByLabelText("Email the customer a confirmation"));
        const review = screen.getByRole("button", { name: "Review" }) as HTMLButtonElement;
        expect(review.disabled).toBe(true);
        fireEvent.change(screen.getByLabelText("Confirmation email"), { target: { value: " Owner@Acme.test " } });
        expect(review.disabled).toBe(false);
        fireEvent.click(review);
        expect(screen.getByLabelText("Review organization setup").textContent).toMatch(/Confirmation email to owner@acme\.test/);
        fireEvent.click(screen.getByRole("button", { name: "Confirm set up" }));
        await waitFor(() => expect(onSetupOrg).toHaveBeenCalledTimes(1));
        expect(onSetupOrg.mock.calls[0][1]).toMatchObject({ confirmationEmail: "owner@acme.test" });
    });

    it("does not let you review without an organization, a valid people count and a note, or below the current members", () => {
        renderPanel();
        const review = screen.getByRole("button", { name: "Review" }) as HTMLButtonElement;
        expect(review.disabled).toBe(true);
        fireEvent.change(screen.getByLabelText("Organization"), { target: { value: "org-uuid-1" } });
        fireEvent.change(screen.getByLabelText("People"), { target: { value: "2" } });
        fireEvent.change(screen.getByLabelText("What was agreed"), { target: { value: "x" } });
        expect(review.disabled).toBe(true);
        expect(screen.getByRole("alert").textContent).toMatch(/already has 3 members/);
        fireEvent.change(screen.getByLabelText("People"), { target: { value: "20000" } });
        expect(review.disabled).toBe(true);
        fireEvent.change(screen.getByLabelText("People"), { target: { value: "3" } });
        expect(review.disabled).toBe(false);
        fireEvent.change(screen.getByLabelText("What was agreed"), { target: { value: "  " } });
        expect(review.disabled).toBe(true);
    });

    it("goes back to edit, and shows the warning when a live Dodo subscription must be cancelled", async () => {
        const { onSetupOrg } = renderPanel();
        onSetupOrg.mockResolvedValueOnce("This organization still has Dodo subscription sub_9. Cancel it in Dodo.");
        fillOrg();
        fireEvent.click(screen.getByRole("button", { name: "Review" }));
        fireEvent.click(screen.getByRole("button", { name: "Back" }));
        expect(screen.queryByLabelText("Review organization setup")).toBeNull();
        expect((screen.getByLabelText("People") as HTMLInputElement).value).toBe("400");
        fireEvent.click(screen.getByRole("button", { name: "Review" }));
        fireEvent.click(screen.getByRole("button", { name: "Confirm set up" }));
        expect((await screen.findAllByRole("alert")).some((el) => /sub_9/.test(el.textContent || ""))).toBe(true);
    });

    it("keeps the form and its values when the server refuses", async () => {
        const { onSetupOrg } = renderPanel();
        onSetupOrg.mockRejectedValueOnce(new Error("Organization not found"));
        fillOrg();
        fireEvent.click(screen.getByRole("button", { name: "Review" }));
        fireEvent.click(screen.getByRole("button", { name: "Confirm set up" }));
        await waitFor(() => expect(onSetupOrg).toHaveBeenCalled());
        expect(screen.getByLabelText("Review organization setup")).toBeTruthy();
        expect(screen.queryByText(/It now shows as a manual plan/)).toBeNull();
    });
});

describe("Set up for this customer: Team", () => {
    const openTeam = () => fireEvent.click(screen.getByRole("tab", { name: "Team (one person)" }));

    it("sets a dated Team plan with the end of the chosen day, lower-cased email and the note", async () => {
        const { onSetupTeam } = renderPanel();
        openTeam();
        fireEvent.change(screen.getByLabelText("Account email"), { target: { value: "  Buyer@Company.com " } });
        fireEvent.change(screen.getByLabelText("Extra people"), { target: { value: "30" } });
        fireEvent.change(screen.getByLabelText("Paid through"), { target: { value: "2027-12-14" } });
        fireEvent.change(screen.getByLabelText("What was agreed"), { target: { value: "Invoice 77, $3,348 a year" } });
        fireEvent.click(screen.getByRole("button", { name: "Review" }));
        const review = screen.getByLabelText("Review team setup");
        expect(review.textContent).toMatch(/buyer@company\.com/);
        expect(review.textContent).toMatch(/35 people \(5 included, plus 30\)/);
        expect(review.textContent).toMatch(/Active until 14 Dec 2027, with 2 days of grace/);
        fireEvent.click(screen.getByRole("button", { name: "Confirm set up" }));
        await waitFor(() => expect(onSetupTeam).toHaveBeenCalledWith({
            email: "buyer@company.com", plan: "TEAM", teamExtraSeats: 30,
            planPeriodEnd: "2027-12-14T23:59:59.000Z", note: "Invoice 77, $3,348 a year",
        }));
        expect(await screen.findByText("Team set up for buyer@company.com.")).toBeTruthy();
    });

    it("sends no end date only when asked, and needs a date otherwise", async () => {
        const { onSetupTeam } = renderPanel();
        openTeam();
        fireEvent.change(screen.getByLabelText("Account email"), { target: { value: "a@b.co" } });
        fireEvent.change(screen.getByLabelText("What was agreed"), { target: { value: "comped" } });
        const review = screen.getByRole("button", { name: "Review" }) as HTMLButtonElement;
        expect(review.disabled).toBe(true);
        fireEvent.click(screen.getByLabelText("No end date (never expires)"));
        expect(review.disabled).toBe(false);
        fireEvent.click(review);
        expect(screen.getByLabelText("Review team setup").textContent).toMatch(/No end date/);
        fireEvent.click(screen.getByRole("button", { name: "Confirm set up" }));
        await waitFor(() => expect(onSetupTeam).toHaveBeenCalled());
        expect(onSetupTeam.mock.calls[0][0]).toMatchObject({ planPeriodEnd: null, teamExtraSeats: 0 });
    });

    it("refuses a bad email, more than 50 extra people (and says to use an Organization), and an empty note", () => {
        renderPanel();
        openTeam();
        const review = screen.getByRole("button", { name: "Review" }) as HTMLButtonElement;
        fireEvent.click(screen.getByLabelText("No end date (never expires)"));
        fireEvent.change(screen.getByLabelText("What was agreed"), { target: { value: "ok" } });
        fireEvent.change(screen.getByLabelText("Account email"), { target: { value: "not-an-email" } });
        expect(review.disabled).toBe(true);
        fireEvent.change(screen.getByLabelText("Account email"), { target: { value: "a@b.co" } });
        expect(review.disabled).toBe(false);
        fireEvent.change(screen.getByLabelText("Extra people"), { target: { value: "51" } });
        expect(review.disabled).toBe(true);
        expect(screen.getByRole("alert").textContent).toMatch(/set up an Organization instead/);
        fireEvent.change(screen.getByLabelText("Extra people"), { target: { value: "50" } });
        fireEvent.change(screen.getByLabelText("What was agreed"), { target: { value: "" } });
        expect(review.disabled).toBe(true);
    });

    it("shows the Dodo warning returned for an open-ended grant", async () => {
        const { onSetupTeam } = renderPanel();
        onSetupTeam.mockResolvedValueOnce("This account still has Dodo subscription sub_2. Cancel it in Dodo.");
        openTeam();
        fireEvent.change(screen.getByLabelText("Account email"), { target: { value: "a@b.co" } });
        fireEvent.change(screen.getByLabelText("What was agreed"), { target: { value: "comped" } });
        fireEvent.click(screen.getByLabelText("No end date (never expires)"));
        fireEvent.click(screen.getByRole("button", { name: "Review" }));
        fireEvent.click(screen.getByRole("button", { name: "Confirm set up" }));
        expect((await screen.findAllByRole("alert")).some((el) => /sub_2/.test(el.textContent || ""))).toBe(true);
    });
});

describe("Set up for this customer: Team confirmation", () => {
    it("asks the server to email the account only when ticked", async () => {
        const { onSetupTeam } = renderPanel();
        fireEvent.click(screen.getByRole("tab", { name: "Team (one person)" }));
        fireEvent.change(screen.getByLabelText("Account email"), { target: { value: "a@b.co" } });
        fireEvent.change(screen.getByLabelText("Paid through"), { target: { value: "2027-12-14" } });
        fireEvent.change(screen.getByLabelText("What was agreed"), { target: { value: "Invoice 9" } });
        fireEvent.click(screen.getByLabelText("Email the customer a confirmation (to the account email)"));
        fireEvent.click(screen.getByRole("button", { name: "Review" }));
        expect(screen.getByLabelText("Review team setup").textContent).toMatch(/Confirmation email to a@b\.co/);
        fireEvent.click(screen.getByRole("button", { name: "Confirm set up" }));
        await waitFor(() => expect(onSetupTeam).toHaveBeenCalledWith(expect.objectContaining({ email: "a@b.co", notifyCustomer: true })));
    });
});

describe("Set up for this customer: access", () => {
    it("lets a viewer read the page but never submit", () => {
        renderPanel({ callerRole: "VIEWER" });
        expect(screen.getByText(/Only a full admin can set up a customer/)).toBeTruthy();
        fillOrg();
        expect((screen.getByRole("button", { name: "Review" }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("tells the admin nothing here collects money", () => {
        renderPanel();
        expect(screen.getByText(/Nothing here collects money/)).toBeTruthy();
    });

    it("shows a loading state before the organizations arrive", () => {
        renderPanel({ data: null, loading: true });
        expect(screen.getByRole("status")).toBeTruthy();
    });
});
