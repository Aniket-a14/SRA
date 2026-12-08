import React, { StrictMode } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AcceptOrgInvitePage from "@/app/(org)/org/invite/page";

const mocks = vi.hoisted(() => ({
    push: vi.fn(),
    authFetch: vi.fn(),
    searchParams: new URLSearchParams("token=inv-token-123"),
    auth: {
        token: "jwt-1" as string | null,
        isLoading: false,
        user: { id: "u1", name: "Ada", email: "ada@example.com" },
        logout: vi.fn(),
    },
}));

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: mocks.push }),
    useSearchParams: () => mocks.searchParams,
    usePathname: () => "/org/invite",
}));

vi.mock("@/lib/auth-context", () => ({
    useAuth: () => mocks.auth,
}));

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mocks.authFetch,
}));

describe("AcceptOrgInvitePage", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.sessionStorage.clear();
        window.history.replaceState(null, "", "/org/invite");
        mocks.searchParams = new URLSearchParams("token=inv-token-123");
        mocks.auth = {
            token: "jwt-1",
            isLoading: false,
            user: { id: "u1", name: "Ada", email: "ada@example.com" },
            logout: vi.fn(),
        };
    });

    it("completes invite acceptance without cancelling itself on status change (including under StrictMode)", async () => {
        let resolveFetch!: (res: Response) => void;
        mocks.authFetch.mockImplementation(
            () =>
                new Promise<Response>((resolve) => {
                    resolveFetch = resolve;
                })
        );

        render(
            <StrictMode>
                <AcceptOrgInvitePage />
            </StrictMode>
        );

        await waitFor(() => expect(mocks.authFetch).toHaveBeenCalledTimes(1));
        expect(screen.getByText(/Verifying invite credentials/i)).toBeInTheDocument();

        await act(async () => {
            resolveFetch(
                new Response(
                    JSON.stringify({
                        success: true,
                        data: {
                            organization: { name: "Acme Bio", slug: "acme-bio" },
                            membership: { role: "APPROVER" },
                        },
                    }),
                    { status: 200, headers: { "Content-Type": "application/json" } }
                )
            );
        });

        await waitFor(() => {
            expect(screen.getByText("Invitation Accepted")).toBeInTheDocument();
        });
        expect(screen.getByText(/Joined Acme Bio with the Approver role/i)).toBeInTheDocument();
        expect(screen.getByRole("link", { name: /Open organization/i })).toHaveAttribute(
            "href",
            "/org/acme-bio"
        );
        expect(mocks.authFetch).toHaveBeenCalledTimes(1);
    });

    it("renders the error message when invite acceptance fails", async () => {
        mocks.authFetch.mockResolvedValueOnce(
            new Response(
                JSON.stringify({ success: false, message: "This invite has expired" }),
                { status: 410, headers: { "Content-Type": "application/json" } }
            )
        );

        render(<AcceptOrgInvitePage />);

        await waitFor(() => {
            expect(screen.getByText("Invitation Error")).toBeInTheDocument();
        });
        expect(screen.getByText("This invite has expired")).toBeInTheDocument();
    });

    it("reads the token from the link fragment and removes it from the address bar", async () => {
        mocks.searchParams = new URLSearchParams();
        window.history.replaceState(null, "", "/org/invite#frag-token-456");
        mocks.authFetch.mockResolvedValue(new Response("{}", { status: 500 }));

        render(<AcceptOrgInvitePage />);

        await waitFor(() => expect(mocks.authFetch).toHaveBeenCalledTimes(1));
        expect(JSON.parse(mocks.authFetch.mock.calls[0][1].body)).toEqual({ token: "frag-token-456" });
        expect(window.location.hash).toBe("");
    });

    it("keeps the token out of the sign-in redirect URL", async () => {
        mocks.searchParams = new URLSearchParams();
        window.history.replaceState(null, "", "/org/invite#frag-token-456");
        mocks.auth = { ...mocks.auth, token: null };

        render(<AcceptOrgInvitePage />);

        await waitFor(() => expect(mocks.push).toHaveBeenCalled());
        expect(mocks.push).toHaveBeenCalledWith("/auth/login?next=%2Forg%2Finvite");
        expect(window.sessionStorage.getItem("sra:pendingOrgInvite")).toContain("frag-token-456");
    });
});
