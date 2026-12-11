import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { OrgOnboardingWizard, SSO_REQUEST_LABEL } from "@/components/org/org-onboarding-wizard";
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
    // An organization we run by hand: the one kind that still sends a 24-48h request. Every other
    // organization saves directly (see org-one-place-per-job.test.tsx).
    billing: { planTier: "ORGANIZATION", status: "MANUAL", seatLimit: 10, onboardingStatus: "NEEDS_SETUP" },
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

        expect(screen.getByText(/Dedicated indexing server \(we run it for you\)/i)).toBeInTheDocument();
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

    it("reveals Custom compliance input, multi-category prefixes, other providers, custom indexing, and uploads multiple reference files", async () => {
        const onSubmitted = vi.fn().mockResolvedValue(undefined);
        mockAuthFetch.mockImplementation(async (url: string) => {
            if (String(url).includes("/onboarding/files")) {
                return new Response(
                    JSON.stringify({
                        success: true,
                        data: {
                            file: {
                                id: "art-ref-1",
                                artifactId: "art-ref-1",
                                filename: "custom-sop.md",
                                byteSize: 420,
                                excerpt: "Dual sign-off required",
                            },
                        },
                    }),
                    { status: 201, headers: { "Content-Type": "application/json" } }
                );
            }
            return new Response(
                JSON.stringify({
                    success: true,
                    data: {
                        onboarding: {
                            onboardingStatus: "IN_PROGRESS",
                            intakeSubmittedAt: "2026-12-09T03:00:00Z",
                            estimatedReadyAt: "2026-12-11T03:00:00Z",
                        },
                    },
                }),
                { status: 201, headers: { "Content-Type": "application/json" } }
            );
        });

        render(
            <OrgOnboardingWizard
                organization={sampleOrg}
                existingTemplates={[]}
                onSubmitted={onSubmitted}
            />
        );

        fireEvent.change(screen.getByPlaceholderText("platform-team@acme-bio.com"), {
            target: { value: "custom-ops@acme-bio.com" },
        });
        fireEvent.change(screen.getByLabelText("Compliance profile"), {
            target: { value: "Custom" },
        });
        fireEvent.change(screen.getByPlaceholderText(/DO-178C Level A/i), {
            target: { value: "DO-178C Level A" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Configure per-category prefixes/i }));
        fireEvent.change(screen.getByLabelText("URS prefix"), { target: { value: "AV-URS" } });
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));

        fireEvent.click(screen.getByRole("button", { name: "AWS Bedrock" }));
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));

        fireEvent.click(screen.getByLabelText(/Other \/ Custom Vector DB or Search Engine/i));
        fireEvent.change(screen.getByPlaceholderText(/Qdrant Cloud VPC/i), {
            target: { value: "Qdrant VPC" },
        });
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));

        fireEvent.click(screen.getByRole("button", { name: /Dual \/ 2-stage sign-off/i }));
        fireEvent.click(screen.getByRole("button", { name: "Continue" }));

        const fileInput = document.querySelector('input[type="file"][multiple]') as HTMLInputElement;
        const refFile = new File(["# SOP\nDual sign-off"], "custom-sop.md", { type: "text/markdown" });
        // Mock FileReader cleanly in jsdom if needed
        fireEvent.change(fileInput, { target: { files: [refFile] } });
        await waitFor(() => expect(screen.getByText("custom-sop.md")).toBeInTheDocument());

        fireEvent.change(screen.getByPlaceholderText(/Tell us anything else we should tailor/i), {
            target: { value: "Custom watermark & weekly compliance archive" },
        });
        fireEvent.click(screen.getByRole("button", { name: /Submit setup request/i }));

        await waitFor(() =>
            expect(mockAuthFetch).toHaveBeenCalledWith(
                expect.stringContaining("/organizations/acme-bio/onboarding"),
                expect.objectContaining({ method: "POST" })
            )
        );
        const onboardingCall = mockAuthFetch.mock.calls.find(([url]) => String(url).endsWith("/organizations/acme-bio/onboarding"));
        const payload = JSON.parse(onboardingCall![1].body);
        expect(payload.complianceProfile).toBe("Custom");
        expect(payload.customComplianceProfile).toBe("DO-178C Level A");
        expect(payload.idPrefixesByCategory).toEqual({ URS: "AV-URS" });
        expect(payload.otherProviders).toContain("AWS Bedrock");
        expect(payload.indexingMode).toBe("custom");
        expect(payload.customIndexingProvider).toBe("Qdrant VPC");
        expect(payload.customSecurityApprovals).toContain("Dual / 2-stage sign-off");
        expect(payload.customSetupNotes).toContain("weekly compliance archive");
        expect(payload.referenceFiles).toHaveLength(1);
    });

    it("does not promise to set up SSO or an IP allowlist, which are collected and not enforced yet", () => {
        expect(SSO_REQUEST_LABEL).toMatch(/not available yet/i);
        expect(SSO_REQUEST_LABEL).not.toMatch(/setup during|24-48h|provisioning/i);
    });
});
