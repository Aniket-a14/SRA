import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, it, expect, vi } from "vitest";
import { OrgPortalShell } from "@/components/org/org-portal-shell";

vi.mock("next/navigation", () => ({
    usePathname: () => "/org/acme-bio/teams",
    useRouter: () => ({ push: vi.fn() }),
}));

vi.mock("@/lib/auth-context", () => ({
    useAuth: () => ({
        user: { id: "u1", name: "Ada Lovelace", email: "ada@acme-bio.com" },
        logout: vi.fn(),
    }),
}));

describe("OrgPortalShell (separate enterprise UI)", () => {
    it("renders isolated organization chrome cleanly separated from Studio sidebar/shell", () => {
        const org = {
            id: "org-1",
            name: "Acme Bio",
            slug: "acme-bio",
            domain: "acme-bio.com",
            ownerId: "u1",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            myRole: "OWNER" as const,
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
        };

        const { container } = render(
            <OrgPortalShell organization={org} organizations={[org]} title="Teams & Projects">
                <div>Org Content Body</div>
            </OrgPortalShell>
        );

        expect(container.querySelector('[data-org-portal="true"]')).not.toBeNull();
        expect(screen.getByText("Enterprise Control Plane")).toBeInTheDocument();
        expect(screen.getAllByText("Teams & Projects").length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText("Templates Studio").length).toBeGreaterThanOrEqual(1);
        expect(screen.getAllByText("Document Suites").length).toBeGreaterThanOrEqual(1);
        expect(screen.getByText(/Personal & Team Studio/i)).toBeInTheDocument();
        // Verify studio Multi-Format/Layer markers are NOT rendered inside OrgPortalShell
        expect(screen.queryByTestId("workspace-switcher")).toBeNull();
    });
});
