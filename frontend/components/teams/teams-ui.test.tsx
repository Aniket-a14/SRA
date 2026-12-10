import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import * as React from "react";

const mockPush = vi.fn();
const mockReplace = vi.fn();

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: mockPush, replace: mockReplace }),
    useParams: () => ({ id: "team-1" }),
    usePathname: () => "/teams/team-1",
    useSearchParams: () => new URLSearchParams(),
}));

let mockAuthState: {
    token: string | null;
    user: { id: string; email: string; name: string } | null;
    isLoading: boolean;
    logout: ReturnType<typeof vi.fn>;
} = {
    token: "tok-1",
    user: { id: "u-owner", email: "owner@example.com", name: "Owner User" },
    isLoading: false,
    logout: vi.fn(),
};

vi.mock("@/lib/auth-context", () => ({
    useAuth: () => mockAuthState,
}));

const mockFetchFn = vi.fn();
vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mockFetchFn,
    useRevalidateOnRestore: () => {},
}));

import { SWRConfig } from "swr";
import { WorkspaceProvider, useWorkspace } from "@/lib/workspace-context";
import TeamsPage from "@/app/(shell)/teams/page";
import TeamDetailPage from "@/app/(shell)/teams/[id]/page";

function WorkspaceProbe() {
    const { workspace, activeTeam, setPersonalWorkspace, selectTeamWorkspace, refreshTeams, teams } = useWorkspace();
    return (
        <div>
            <span data-testid="ws-mode">{workspace.mode}</span>
            <span data-testid="ws-name">{activeTeam?.name || "Personal"}</span>
            <span data-testid="ws-count">{teams.length}</span>
            <button type="button" onClick={() => selectTeamWorkspace("team-1")}>
                Select Team 1
            </button>
            <button type="button" onClick={() => setPersonalWorkspace()}>
                Select Personal
            </button>
            <button type="button" onClick={() => void refreshTeams()}>
                Refresh Teams
            </button>
        </div>
    );
}

describe("Teams Mode Frontend UI & WorkspaceContext", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.localStorage.clear();
        mockAuthState = {
            token: "tok-1",
            user: { id: "u-owner", email: "owner@example.com", name: "Owner User" },
            isLoading: false,
            logout: vi.fn(),
        };
    });

    it("switches between Personal and Team workspaces, persists per user, and falls back when membership is removed", async () => {
        let serverTeams = [
            {
                id: "team-1",
                name: "Platform Guild",
                slug: "platform-guild-1",
                ownerId: "u-owner",
                myRole: "OWNER",
                capabilities: {
                    canView: true,
                    canCreateProjects: true,
                    canAttachProjects: true,
                    canDetachProjects: true,
                    canUpdateTeam: true,
                    canInviteEditorsViewers: true,
                    canInviteAdmin: true,
                    canManageRolesBelowOwner: true,
                    canManageAdmins: true,
                    canDeleteTeam: true,
                },
                createdAt: "2026-11-30T10:00:00.000Z",
                updatedAt: "2026-11-30T10:00:00.000Z",
            },
        ];

        mockFetchFn.mockImplementation(async (url: string) => {
            if (url.endsWith("/teams")) {
                return new Response(JSON.stringify({ success: true, data: serverTeams }), { status: 200 });
            }
            return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
        });

        render(
            <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
                <WorkspaceProvider>
                    <WorkspaceProbe />
                </WorkspaceProvider>
            </SWRConfig>,
        );

        await waitFor(() => expect(screen.getByTestId("ws-count").textContent).toBe("1"));
        expect(screen.getByTestId("ws-mode").textContent).toBe("personal");

        fireEvent.click(screen.getByRole("button", { name: "Select Team 1" }));
        expect(screen.getByTestId("ws-mode").textContent).toBe("team");
        expect(screen.getByTestId("ws-name").textContent).toBe("Platform Guild");
        expect(window.localStorage.getItem("sra:workspace:u-owner")).toContain("team-1");

        // Remove membership and trigger revalidation -> reverts cleanly to Personal
        serverTeams = [];
        fireEvent.click(screen.getByRole("button", { name: "Refresh Teams" }));

        await waitFor(() => expect(screen.getByTestId("ws-mode").textContent).toBe("personal"));
        expect(screen.getByTestId("ws-name").textContent).toBe("Personal");
    });

    it("renders /teams directory and creates a new team workspace", async () => {
        let teams = [
            {
                id: "team-1",
                name: "Payments Core",
                slug: "payments-core-1",
                description: "Checkout specs",
                ownerId: "u-owner",
                myRole: "OWNER",
                capabilities: {
                    canView: true,
                    canCreateProjects: true,
                    canAttachProjects: true,
                    canDetachProjects: true,
                    canUpdateTeam: true,
                    canInviteEditorsViewers: true,
                    canInviteAdmin: true,
                    canManageRolesBelowOwner: true,
                    canManageAdmins: true,
                    canDeleteTeam: true,
                },
                _count: { members: 2, projects: 1 },
                createdAt: "2026-11-30T10:00:00.000Z",
                updatedAt: "2026-11-30T10:00:00.000Z",
            },
        ];

        mockFetchFn.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.endsWith("/settings/plan")) {
                return new Response(JSON.stringify({
                    success: true,
                    data: { plan: "TEAM", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null },
                }), { status: 200 });
            }
            if (url.endsWith("/teams") && (!init?.method || init.method === "GET")) {
                return new Response(JSON.stringify({ success: true, data: teams }), { status: 200 });
            }
            if (url.endsWith("/teams") && init?.method === "POST") {
                const payload = JSON.parse(String(init.body || "{}"));
                const created = {
                    ...teams[0],
                    id: "team-2",
                    name: payload.name,
                    description: payload.description || null,
                    slug: "secops-1",
                    _count: { members: 1, projects: 0 },
                };
                teams = [created, ...teams];
                return new Response(JSON.stringify({ success: true, data: created }), { status: 201 });
            }
            return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
        });

        render(
            <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
                <WorkspaceProvider>
                    <TeamsPage />
                </WorkspaceProvider>
            </SWRConfig>,
        );

        await waitFor(() => expect(screen.getByText("Payments Core")).toBeInTheDocument());

        fireEvent.click(screen.getByRole("button", { name: /New team/i }));
        fireEvent.change(screen.getByPlaceholderText(/Team name/i), { target: { value: "SecOps Team" } });
        fireEvent.click(screen.getByRole("button", { name: "Create team" }));

        await waitFor(() => expect(screen.getByText("SecOps Team")).toBeInTheDocument());
    });

    it("gates TeamDetailPage ADMIN invite option and renders project attach/invite links cleanly", async () => {
        const detail = {
            id: "team-1",
            name: "Core Team",
            slug: "core-team-1",
            description: "Platform specs",
            ownerId: "u-owner",
            myRole: "ADMIN",
            capabilities: {
                canView: true,
                canCreateProjects: true,
                canAttachProjects: true,
                canDetachProjects: true,
                canUpdateTeam: true,
                canInviteEditorsViewers: true,
                canInviteAdmin: false,
                canManageRolesBelowOwner: true,
                canManageAdmins: false,
                canDeleteTeam: false,
            },
            owner: { id: "u-owner", name: "Owner", email: "owner@example.com" },
            members: [
                {
                    id: "tm-1",
                    userId: "u-owner",
                    role: "OWNER",
                    createdAt: "2026-11-30T10:00:00.000Z",
                    user: { id: "u-owner", name: "Owner", email: "owner@example.com" },
                },
                {
                    id: "tm-2",
                    userId: "u-editor",
                    role: "EDITOR",
                    createdAt: "2026-11-30T10:00:00.000Z",
                    user: { id: "u-editor", name: "Editor User", email: "editor@example.com" },
                },
            ],
            projects: [],
            pendingInvites: [],
            createdAt: "2026-11-30T10:00:00.000Z",
            updatedAt: "2026-11-30T10:00:00.000Z",
        };

        mockFetchFn.mockImplementation(async (url: string, init?: RequestInit) => {
            if (url.endsWith("/teams/team-1")) {
                return new Response(JSON.stringify({ success: true, data: detail }), { status: 200 });
            }
            if (url.endsWith("/teams/team-1/invites") && init?.method === "POST") {
                return new Response(
                    JSON.stringify({
                        success: true,
                        data: {
                            invite: { id: "inv-1", role: "EDITOR", expiresAt: "2026-12-07T00:00:00Z", createdAt: "2026-11-30T00:00:00Z" },
                            inviteUrl: "https://app.example.com/teams/invite#teamSecretToken123",
                        },
                    }),
                    { status: 201 },
                );
            }
            if (url.endsWith("/projects")) {
                return new Response(
                    JSON.stringify({
                        success: true,
                        data: [
                            {
                                id: "p-personal",
                                name: "Personal App",
                                userId: "u-owner",
                                teamId: null,
                                myRole: "OWNER",
                                capabilities: { canMoveProject: true },
                                createdAt: "2026-11-30T00:00:00Z",
                                updatedAt: "2026-11-30T00:00:00Z",
                            },
                        ],
                    }),
                    { status: 200 },
                );
            }
            return new Response(JSON.stringify({ success: true, data: [] }), { status: 200 });
        });

        render(
            <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
                <WorkspaceProvider>
                    <TeamDetailPage />
                </WorkspaceProvider>
            </SWRConfig>,
        );

        await waitFor(() => expect(screen.getByText("Core Team")).toBeInTheDocument());

        // ADMIN role cannot invite ADMIN or delete team
        const roleSelect = screen.getByLabelText("Invite role") as HTMLSelectElement;
        expect(Array.from(roleSelect.options).map((o) => o.value)).toEqual(["EDITOR", "VIEWER"]);
        expect(screen.queryByLabelText("Delete team")).toBeNull();

        fireEvent.click(screen.getByRole("button", { name: "Create invite link" }));
        await waitFor(() =>
            expect(screen.getByText("https://app.example.com/teams/invite#teamSecretToken123")).toBeInTheDocument(),
        );
    });
});
