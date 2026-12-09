import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OrgModeGate } from "@/components/org/org-mode-gate";
import { readAccountMode, writeAccountMode } from "@/lib/account-mode";

const replace = vi.fn();
const router = { replace, push: vi.fn() };
let pathname = "/org/acme";
let token: string | null = "t";
let isSuperAdmin = false;
let orgCount: number | undefined = undefined;
let memberships: { slug: string }[] = [];
const authFetch = vi.fn(async () =>
    new Response(JSON.stringify({ success: true, data: { organizations: memberships } }), { status: 200 })
);

vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => router }));
vi.mock("@/lib/auth-context", () => ({
    useAuth: () => ({ token, isLoading: false, user: { id: "u1", capabilities: { isSuperAdmin, orgCount } } }),
}));
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => authFetch }));

const page = () => render(<OrgModeGate><div>Organization page</div></OrgModeGate>);

describe("OrgModeGate", () => {
    beforeEach(() => {
        window.localStorage.clear();
        replace.mockClear();
        authFetch.mockClear();
        pathname = "/org/acme";
        token = "t";
        isSuperAdmin = false;
        orgCount = undefined;
        memberships = [{ slug: "acme" }];
    });

    it("opens for an organization session that has a membership", async () => {
        writeAccountMode("organization");
        page();
        expect(await screen.findByText("Organization page")).toBeInTheDocument();
        expect(replace).not.toHaveBeenCalled();
    });

    it("allows a dual-workspace account starting from studio mode when it holds org membership", async () => {
        writeAccountMode("studio");
        page();
        expect(await screen.findByText("Organization page")).toBeInTheDocument();
        expect(readAccountMode()).toBe("organization");
        expect(replace).not.toHaveBeenCalled();
    });

    it("turns away an account that belongs to no organization", async () => {
        writeAccountMode("organization");
        memberships = [];
        page();
        await waitFor(() => expect(replace).toHaveBeenCalledWith("/projects"));
        expect(readAccountMode()).toBe("studio");
        expect(screen.queryByText("Organization page")).toBeNull();
    });

    it("leaves the invite and /org directory open so users can create or join an organization", () => {
        writeAccountMode("studio");
        pathname = "/org/invite";
        const { unmount } = page();
        expect(screen.getByText("Organization page")).toBeInTheDocument();
        expect(replace).not.toHaveBeenCalled();
        unmount();

        pathname = "/org";
        memberships = [];
        page();
        expect(screen.getByText("Organization page")).toBeInTheDocument();
        expect(replace).not.toHaveBeenCalled();
    });

    it("lets a Super Admin open /org routes even before creating an organization", () => {
        isSuperAdmin = true;
        memberships = [];
        pathname = "/org/acme";
        page();
        expect(screen.getByText("Organization page")).toBeInTheDocument();
        expect(replace).not.toHaveBeenCalled();
    });

    it("unlocks immediately without blocking on /organizations fetch when orgCount > 0", () => {
        orgCount = 1;
        memberships = [];
        pathname = "/org/acme";
        page();
        expect(screen.getByText("Organization page")).toBeInTheDocument();
        expect(authFetch).not.toHaveBeenCalled();
        expect(readAccountMode()).toBe("organization");
    });
});
