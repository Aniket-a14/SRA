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

describe("OrgPortalShell", () => {
    it("renders organization navigation in the app's sidebar layout", () => {
        const { container } = render(
            <OrgPortalShell organization={org} organizations={[org]} title="Teams & projects">
                <div>Org Content Body</div>
            </OrgPortalShell>
        );

        expect(container.querySelector('[data-org-portal="true"]')).not.toBeNull();
        expect(screen.getByText("SRA")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Switch organization" })).toHaveTextContent("Acme Bio");
        expect(screen.getByRole("heading", { level: 1, name: "Teams & projects" })).toBeInTheDocument();
        for (const [name, href] of [
            ["Overview", "/org/acme-bio"],
            ["Documents", "/org/acme-bio/documents"],
            ["Document suites", "/org/acme-bio/suites"],
            ["Templates", "/org/acme-bio/templates"],
            ["Import", "/org/acme-bio/import"],
            ["Members", "/org/acme-bio/members"],
            ["Policies & audit", "/org/acme-bio/policies"],
        ]) {
            expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
        }
        expect(screen.getByRole("link", { name: "Teams & projects" })).toHaveAttribute("aria-current", "page");
        // Overview matches exactly, so it is not also lit on a child route.
        expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
        // An organization session has no way into the personal or team studio.
        expect(screen.queryByRole("link", { name: /Studio/i })).toBeNull();
        expect(container.querySelector('a[href="/projects"]')).toBeNull();
        expect(screen.getByRole("button", { name: "New suite" })).toBeInTheDocument();
        // The Studio's own workspace switcher stays out of organization mode.
        expect(screen.queryByTestId("workspace-switcher")).toBeNull();
    });

    it("hides New suite from roles that cannot create documents", () => {
        const auditor = {
            ...org,
            myRole: "AUDITOR" as const,
            capabilities: { ...org.capabilities, canCreateDocuments: false },
        };
        render(
            <OrgPortalShell organization={auditor} organizations={[auditor]}>
                <div />
            </OrgPortalShell>
        );
        expect(screen.queryByRole("button", { name: "New suite" })).toBeNull();
    });

    it("offers only the directory when no organization is selected", () => {
        render(
            <OrgPortalShell>
                <div />
            </OrgPortalShell>
        );
        expect(screen.getByRole("link", { name: "All organizations" })).toHaveAttribute("href", "/org");
        expect(screen.queryByRole("link", { name: "Members" })).toBeNull();
    });
});
