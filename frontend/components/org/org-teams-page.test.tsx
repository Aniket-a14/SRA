import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import OrgTeamsAndProjectsPage from "@/app/(org)/org/[slug]/teams/page";

const mocks = vi.hoisted(() => ({
    push: vi.fn(),
    authFetch: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
    auth: {
        token: "jwt-1" as string | null,
        isLoading: false,
        user: {
            id: "u1",
            name: "Aniket",
            email: "aniketsahaworkspace@gmail.com",
            capabilities: { isSuperAdmin: true, hasPersonalWorkspace: true },
        },
        logout: vi.fn(),
    },
}));

vi.mock("next/navigation", () => ({
    useParams: () => ({ slug: "abc-1207" }),
    useRouter: () => ({ push: mocks.push, replace: mocks.push }),
    usePathname: () => "/org/abc-1207/teams",
}));

vi.mock("@/lib/auth-context", () => ({
    useAuth: () => mocks.auth,
}));

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mocks.authFetch,
}));

vi.mock("sonner", () => ({
    toast: {
        error: mocks.toastError,
        success: mocks.toastSuccess,
        info: vi.fn(),
    },
}));

const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });

const orgFixture = {
    id: "org-1",
    name: "ABC",
    slug: "abc-1207",
    myRole: "OWNER",
    teams: [],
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

describe("OrgTeamsAndProjectsPage", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("surfaces inline validation when Create is clicked empty and immediately lists newly created projects without flashing a full-page loader", async () => {
        const projectsList: Array<Record<string, unknown>> = [];
        mocks.authFetch.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.endsWith("/api/v1/organizations/abc-1207")) {
                return jsonResponse({ data: { organization: orgFixture } });
            }
            if (url.endsWith("/api/v1/organizations")) {
                return jsonResponse({ data: { organizations: [orgFixture] } });
            }
            if (url.endsWith("/api/v1/organizations/abc-1207/attachable-teams")) {
                return jsonResponse({ data: { teams: [] } });
            }
            if (url.endsWith("/api/v1/organizations/abc-1207/projects") && (!init?.method || init.method === "GET")) {
                return jsonResponse({ data: { projects: projectsList } });
            }
            if (url.endsWith("/api/v1/organizations/abc-1207/projects") && init?.method === "POST") {
                const body = JSON.parse(String(init.body || "{}"));
                const created = {
                    id: "proj-1",
                    name: body.name,
                    teamId: body.teamId || null,
                    team: null,
                    _count: { analyses: 0, members: 0 },
                };
                projectsList.unshift(created);
                return jsonResponse({ data: { project: created } }, 201);
            }
            return jsonResponse({});
        });

        render(<OrgTeamsAndProjectsPage />);

        const projectInput = await screen.findByLabelText("New project name");
        const createButtons = screen.getAllByRole("button", { name: /^Create$/i });
        const createProjectBtn = createButtons[1];
        expect(createProjectBtn).not.toBeDisabled();

        // Clicking Create before entering a project name explains what is missing instead of silently ignoring the click.
        fireEvent.click(createProjectBtn);
        expect(await screen.findByText("Enter a project name first")).toBeInTheDocument();
        expect(mocks.toastError).toHaveBeenCalledWith("Enter a project name first");

        fireEvent.change(projectInput, { target: { value: "LIMS v3 Validation" } });
        fireEvent.click(createProjectBtn);

        await waitFor(() => {
            expect(mocks.toastSuccess).toHaveBeenCalledWith("Organization project created");
        });
        expect(screen.getByText("LIMS v3 Validation")).toBeInTheDocument();
        expect(screen.queryByRole("status")).toBeNull();
    });
});
