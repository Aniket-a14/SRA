import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OrgOnboardingWizard } from "@/components/org/org-onboarding-wizard";
import type { OrganizationRecord } from "@/types/organization";

const mockAuthFetch = vi.fn();

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mockAuthFetch,
}));

vi.mock("sonner", () => ({
    toast: { success: vi.fn(), error: vi.fn() },
}));

const sampleOrg: OrganizationRecord = {
    id: "org-1",
    name: "Acme Bio",
    slug: "acme-bio",
    domain: "acme-bio.com",
    ownerId: "u-1",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    myRole: "OWNER",
    capabilities: {
        canView: true,
        canViewAuditLogs: true,
        canCreateDocuments: true,
        canApproveBaselines: true,
        canManageTemplates: true,
        canManageTeams: true,
        canManageMembers: true,
        canManagePolicies: true,
        canManageKeys: true,
        canManageAdmins: true,
        canDeleteOrg: true,
    },
    policies: {
        defaultFormatId: "ieee830",
        requireOrgProviderKeys: false,
        embeddings: { mode: "lexical_only", provisioningStatus: "PENDING_DEDICATED_TEI" },
    },
};

describe("OrgOnboardingWizard", () => {
    it("walks the 6-step setup without asking for API keys and submits 24-48h intake", async () => {
        mockAuthFetch.mockResolvedValue(
            new Response(
                JSON.stringify({
                    success: true,
                    data: {
                        onboarding: {
                            onboardingStatus: "IN_PROGRESS",
                            intakeSubmittedAt: "2026-12-09T04:00:00Z",
                            estimatedReadyAt: "2026-12-11T04:00:00Z",
                        },
                    },
                }),
                { status: 201, headers: { "Content-Type": "application/json" } }
            )
        );
        const onSubmitted = vi.fn(async () => {});

        render(
            <OrgOnboardingWizard
                organization={sampleOrg}
                existingTemplates={[]}
                onSubmitted={onSubmitted}
            />
        );

        fireEvent.change(screen.getByPlaceholderText("platform-team@acme-bio.com"), {
            target: { value: "ops@acme-bio.com" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));

        expect(screen.getByText(/No API keys are entered or sent during setup intake/i)).toBeInTheDocument();
        expect(screen.queryByPlaceholderText(/Paste API key/i)).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));

        expect(screen.getByText(/SRA Dedicated Private TEI Server/i)).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));

        expect(screen.getByText(/Upload your own company templates/i)).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));

        expect(screen.getByText(/Restrict new member invites to verified/i)).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));

        fireEvent.click(screen.getByRole("button", { name: /Submit setup request/i }));

        await waitFor(() =>
            expect(mockAuthFetch).toHaveBeenCalledWith(
                expect.stringContaining("/organizations/acme-bio/onboarding"),
                expect.objectContaining({ method: "POST" })
            )
        );

        const body = JSON.parse(mockAuthFetch.mock.calls[0][1].body);
        expect(body.opsContactEmail).toBe("ops@acme-bio.com");
        expect(body.preferredProviders).toEqual(["GEMINI", "OPENAI"]);
        expect(body.apiKey).toBeUndefined();
        expect(onSubmitted).toHaveBeenCalled();
    });
});
