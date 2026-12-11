import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppSidebar } from "@/components/app-sidebar";

let pathname = "/projects";
let params: Record<string, string> = {};
let activeTeamId: string | null = null;
// What GET /settings/provider-keys returns; null leaves the request unanswered (still loading).
let providerKeys: unknown[] | null = [{ provider: "GEMINI" }];
const mockPush = vi.fn();
const mockSetPersonalWorkspace = vi.fn();

const projects = [
    { id: "p-mine", name: "My notes app" },
    { id: "p-team", name: "Team billing", teamId: "team-1" },
    { id: "p-org", name: "Org vault", organizationId: "org-1" },
];
const analyses = [
    { id: "a1", createdAt: "2026-12-01", title: "Personal spec", inputPreview: "", projectId: "p-mine" },
    { id: "a2", createdAt: "2026-12-01", title: "Team spec", inputPreview: "", projectId: "p-team" },
    { id: "a3", createdAt: "2026-12-01", title: "Org spec", inputPreview: "", projectId: "p-org" },
];

vi.mock("next/navigation", () => ({
    usePathname: () => pathname,
    useParams: () => params,
    useRouter: () => ({ push: mockPush }),
}));
vi.mock("@/components/ui/dropdown-menu", () => ({
    DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuLabel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DropdownMenuSeparator: () => <hr />,
    DropdownMenuItem: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
        <button type="button" onClick={onClick}>{children}</button>
    ),
}));
vi.mock("swr", () => ({
    default: (key: readonly [string, string] | null) => ({
        data: key?.[0].endsWith("/settings/provider-keys")
            ? (providerKeys ?? undefined)
            : key?.[0].endsWith("/projects")
                ? projects
                : { members: [{ id: "m1", role: "EDITOR", user: { name: "Grace Hopper" } }] },
    }),
}));
vi.mock("@/lib/auth-context", () => ({
    useAuth: () => ({ token: "t", user: { id: "u1", name: "Ada", email: "ada@example.com" }, logout: vi.fn() }),
}));
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => vi.fn() }));
vi.mock("@/lib/use-analyses-list", () => ({ useAnalysesList: () => ({ items: analyses }) }));
vi.mock("@/lib/use-completion-notifications", () => ({
    useCompletionNotifications: () => ({ unreadIds: [], clearUnread: vi.fn(), markRead: vi.fn() }),
}));
vi.mock("@/lib/layer-context", () => ({
    useLayer: () => ({ currentLayer: 1, setLayer: vi.fn(), isLayerLocked: () => false, maxAllowedLayer: 1, isFinalized: false }),
}));
vi.mock("@/lib/workspace-context", () => ({
    useWorkspace: () => ({
        teams: [],
        activeTeam: activeTeamId ? { id: activeTeamId, name: "Core" } : null,
        activeTeamId,
        isTeamsMode: Boolean(activeTeamId),
        setPersonalWorkspace: mockSetPersonalWorkspace,
        selectTeamWorkspace: vi.fn(),
    }),
}));

describe("AppSidebar", () => {
    beforeEach(() => {
        pathname = "/projects";
        params = {};
        activeTeamId = null;
        providerKeys = [{ provider: "GEMINI" }];
        mockPush.mockClear();
        mockSetPersonalWorkspace.mockClear();
    });

    it("keeps Settings and the AI keys page one click away, not only inside the profile menu", () => {
        render(<AppSidebar />);
        expect(screen.getByRole("link", { name: /^Settings$/ })).toHaveAttribute("href", "/settings");
        expect(screen.getByRole("link", { name: /AI keys/ })).toHaveAttribute("href", "/settings#ai-providers");
        expect(screen.queryByText("Add one")).toBeNull();
    });

    it("flags AI keys with a prompt while the account has none, and only then", () => {
        providerKeys = [];
        const view = render(<AppSidebar />);
        expect(screen.getByRole("link", { name: /AI keys.*Add one/ })).toBeInTheDocument();
        view.unmount();

        // Still loading, or a failed check: no claim that the person has no key.
        providerKeys = null;
        render(<AppSidebar />);
        expect(screen.queryByText("Add one")).toBeNull();
    });

    it("closes the mobile menu when AI keys is chosen, since a same-page hash link would leave it open", () => {
        const onNavigate = vi.fn();
        render(<AppSidebar onNavigate={onNavigate} />);
        fireEvent.click(screen.getByRole("link", { name: /AI keys/ }));
        expect(onNavigate).toHaveBeenCalledTimes(1);
    });

    it("lists only personal work in the personal workspace", () => {
        render(<AppSidebar />);
        expect(screen.getByText("My notes app")).toBeInTheDocument();
        expect(screen.getByText("Personal spec")).toBeInTheDocument();
        for (const other of ["Team billing", "Team spec", "Org vault", "Org spec", "Grace Hopper"]) {
            expect(screen.queryByText(other)).toBeNull();
        }
    });

    it("lists only the team's work, and its members, in a team workspace", () => {
        activeTeamId = "team-1";
        render(<AppSidebar />);
        expect(screen.getByText("Team billing")).toBeInTheDocument();
        expect(screen.getByText("Team spec")).toBeInTheDocument();
        expect(screen.getByText("Grace Hopper")).toBeInTheDocument();
        expect(screen.queryByText("Personal spec")).toBeNull();
        expect(screen.queryByText("My notes app")).toBeNull();
    });

    it("shows pipeline progress only while a document is open", () => {
        for (const [path, id] of [["/projects/p-mine", "p-mine"], ["/teams/team-1", "team-1"]]) {
            pathname = path;
            params = { id };
            const view = render(<AppSidebar />);
            expect(screen.queryByText("Document progress")).toBeNull();
            view.unmount();
        }
        pathname = "/analysis/a1";
        params = { id: "a1" };
        render(<AppSidebar />);
        expect(screen.getByText("Document progress")).toBeInTheDocument();
    });

    it("shows Teams in the workspace switcher on /teams and routes back to /projects when switching to Personal", () => {
        pathname = "/teams";
        activeTeamId = null;
        render(<AppSidebar />);

        expect(screen.getByTestId("workspace-switcher")).toHaveTextContent("Teams");
        fireEvent.click(screen.getByRole("button", { name: /Personal Workspace/i }));
        expect(mockSetPersonalWorkspace).toHaveBeenCalledTimes(1);
        expect(mockPush).toHaveBeenCalledWith("/projects");
    });
});
