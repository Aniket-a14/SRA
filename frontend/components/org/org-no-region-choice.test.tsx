import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OrgOnboardingWizard } from "@/components/org/org-onboarding-wizard";
import { OrgGeneralSettingsForm } from "@/app/(org)/org/[slug]/settings/page";
import type { OrganizationRecord } from "@/types/organization";

const mockAuthFetch = vi.fn();
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => mockAuthFetch }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useParams: () => ({ slug: "acme-bio" }) }));

const org = (policies: OrganizationRecord["policies"] = {}): OrganizationRecord => ({
    id: "org-1", name: "Acme Bio", slug: "acme-bio", domain: "acme-bio.com", ownerId: "u-1",
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), myRole: "OWNER",
    capabilities: { canView: true, canViewAuditLogs: true, canCreateDocuments: true, canApproveBaselines: true, canManageTemplates: true, canManageTeams: true, canManageMembers: true, canManagePolicies: true, canManageKeys: true, canManageAdmins: true, canDeleteOrg: true },
    policies: { defaultFormatId: "ieee830", embeddings: { mode: "lexical_only", provisioningStatus: "PENDING_DEDICATED_TEI" }, ...policies },
    billing: { planTier: "ORGANIZATION", status: "ACTIVE", seatLimit: 10, onboardingStatus: "ACTIVE" },
    _count: { members: 3, teams: 0, projects: 0, templates: 0, suites: 0, analyses: 0 },
} as OrganizationRecord);

beforeEach(() => mockAuthFetch.mockReset());

describe("Region is not a choice anywhere in an organization's setup", () => {
    it("the setup wizard does not ask for it and does not send one, even for an organization that has one saved", async () => {
        mockAuthFetch.mockResolvedValue(new Response(JSON.stringify({ success: true, data: { onboarding: { saved: true, onboardingStatus: "ACTIVE", intakeSubmittedAt: null, estimatedReadyAt: null } } }), { status: 201, headers: { "Content-Type": "application/json" } }));
        render(<OrgOnboardingWizard organization={org({ region: "EU" })} existingTemplates={[]} onSubmitted={vi.fn(async () => {})} />);
        expect(screen.queryByLabelText("Deployment region")).toBeNull();
        expect(screen.queryByText(/data region/i)).toBeNull();
        for (let i = 1; i < 6; i += 1) fireEvent.click(screen.getByRole("button", { name: "Continue" }));
        expect(screen.queryByText(/Organization: Acme Bio \(/)).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
        await waitFor(() => expect(mockAuthFetch).toHaveBeenCalled());
        expect(JSON.parse(mockAuthFetch.mock.calls[0][1].body)).not.toHaveProperty("region");
    });

    it("Settings does not show the field and does not send one when the profile is saved", async () => {
        mockAuthFetch.mockResolvedValue(new Response(JSON.stringify({ success: true, data: {} }), { status: 200, headers: { "Content-Type": "application/json" } }));
        render(<OrgGeneralSettingsForm organization={org({ region: "EU" })} refresh={vi.fn(async () => {})} />);
        expect(screen.queryByLabelText("Region")).toBeNull();
        expect(screen.getByLabelText(/Default requirement ID prefix/i)).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
        await waitFor(() => expect(mockAuthFetch).toHaveBeenCalled());
        const body = JSON.parse(mockAuthFetch.mock.calls[0][1].body);
        expect(body.policies).not.toHaveProperty("region");
        expect(body.policies).toHaveProperty("complianceProfile");
    });
});
