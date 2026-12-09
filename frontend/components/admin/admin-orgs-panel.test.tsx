import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OrgsPanel } from "@/components/admin/orgs-panel";
import type { AdminOrgsOverview } from "@/lib/admin-api";

const sampleOverview: AdminOrgsOverview = {
    checkedAt: "2026-12-09T03:30:00Z",
    callerRole: "FULL_ADMIN",
    summary: {
        total: 1,
        needsSetup: 1,
        paidActive: 1,
        pastDue: 0,
        noProviderKeys: 1,
    },
    organizations: [
        {
            id: "org-uuid-1",
            orgRef: "org-uuid...",
            slug: "acme-bio",
            createdAt: "2026-12-09T01:00:00Z",
            billing: {
                planTier: "ORGANIZATION",
                status: "ACTIVE",
                billingCycle: "monthly",
                seatLimit: 25,
                currentPeriodEnd: null,
                onboardingStatus: "NEEDS_SETUP",
                opsNotes: null,
            },
            readiness: {
                hasProviderKey: false,
                embeddingsMode: "lexical_only",
                provisioningStatus: "PENDING_DEDICATED_TEI",
                hasOpsManagedTei: false,
                hasPrivateTei: false,
                membersCount: 3,
                invitesCount: 1,
                teamsCount: 1,
                projectsCount: 2,
            },
        },
    ],
};

describe("Super Admin OrgsPanel (Zero-Content)", () => {
    it("renders readiness booleans read-only for VIEWER and enables setup actions for FULL_ADMIN", async () => {
        const onUpdateBilling = vi.fn(async () => {});
        const onProvisionTei = vi.fn(async () => {});
        const onCreateSetupInvite = vi.fn(async () => "https://sra.test/org/invite#tok_123");

        const { rerender } = render(
            <OrgsPanel
                data={sampleOverview}
                loading={false}
                callerRole="VIEWER"
                onUpdateBilling={onUpdateBilling}
                onProvisionTei={onProvisionTei}
                onCreateSetupInvite={onCreateSetupInvite}
            />
        );

        expect(screen.getByText("acme-bio")).toBeInTheDocument();
        expect(screen.getByText("4 / 25")).toBeInTheDocument();
        expect(screen.getByText("Read-only")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Configure" })).toBeNull();

        rerender(
            <OrgsPanel
                data={sampleOverview}
                loading={false}
                callerRole="FULL_ADMIN"
                onUpdateBilling={onUpdateBilling}
                onProvisionTei={onProvisionTei}
                onCreateSetupInvite={onCreateSetupInvite}
            />
        );

        fireEvent.click(screen.getByRole("button", { name: "Configure" }));
        fireEvent.change(screen.getByLabelText("Seat limit"), { target: { value: "40" } });
        fireEvent.click(screen.getByRole("button", { name: /Save plan & onboarding/i }));

        await waitFor(() =>
            expect(onUpdateBilling).toHaveBeenCalledWith("org-uuid-1", expect.objectContaining({ seatLimit: 40 }))
        );

        fireEvent.change(screen.getByLabelText("Admin recipient email"), { target: { value: "lead@acme.com" } });
        fireEvent.click(screen.getByRole("button", { name: /Generate link/i }));

        await waitFor(() => expect(onCreateSetupInvite).toHaveBeenCalledWith("org-uuid-1", "lead@acme.com"));
        expect(await screen.findByText("https://sra.test/org/invite#tok_123")).toBeInTheDocument();
    });
});
