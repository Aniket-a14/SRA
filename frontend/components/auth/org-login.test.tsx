import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/auth/login/page";

const mocks = vi.hoisted(() => ({
    searchParams: new URLSearchParams(),
    login: vi.fn(),
    authenticateWithToken: vi.fn(),
    startOAuth: vi.fn(),
}));

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    useSearchParams: () => mocks.searchParams,
    usePathname: () => "/auth/login",
}));

vi.mock("@/lib/auth-context", () => ({
    useAuth: () => ({
        user: null,
        token: null,
        login: mocks.login,
        authenticateWithToken: mocks.authenticateWithToken,
        refreshAccessToken: vi.fn(),
        logout: vi.fn(),
        isLoading: false,
    }),
}));

vi.mock("@/lib/auth-endpoints", () => ({
    authEndpoint: (name: string) => `/api/auth/${name}`,
    startOAuth: (...args: unknown[]) => mocks.startOAuth(...args),
}));

describe("LoginPage — Personal & Organization unified auth", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.searchParams = new URLSearchParams();
        window.sessionStorage.clear();
        window.history.replaceState(null, "", "/auth/login");
    });

    it("renders Personal / Team sign-in by default and switches to separate Organization Sign In and Register forms", () => {
        render(<LoginPage />);

        expect(screen.getByRole("heading", { name: "Welcome back" })).toBeTruthy();

        fireEvent.click(screen.getByRole("tab", { name: /Organization/i }));
        expect(screen.getByRole("heading", { name: "Organization Sign In" })).toBeTruthy();
        expect(screen.getByRole("tab", { name: "Organization Sign In" })).toBeTruthy();
        expect(screen.getByRole("tab", { name: "Register Organization" })).toBeTruthy();

        fireEvent.click(screen.getByRole("tab", { name: "Register Organization" }));
        expect(screen.getByRole("heading", { name: "Register Organization" })).toBeTruthy();
        expect(screen.getByLabelText("Organization Name")).toBeTruthy();
    });

    it("opens directly into Organization Register when ?mode=org&action=register is supplied and submits atomic signup", async () => {
        mocks.searchParams = new URLSearchParams("mode=org&action=register");
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    user: { id: "u-1", email: "founder@acme.io", name: "Alex Founder" },
                    token: "jwt-org-1",
                    organization: { id: "org-1", name: "Acme Biotech", slug: "acme-biotech" },
                }),
                { status: 201, headers: { "Content-Type": "application/json" } }
            )
        );
        vi.stubGlobal("fetch", fetchMock);

        render(<LoginPage />);

        fireEvent.change(screen.getByLabelText("Your Name"), { target: { value: "Alex Founder" } });
        fireEvent.change(screen.getByLabelText("Work Email"), { target: { value: "founder@acme.io" } });
        fireEvent.change(screen.getByLabelText("Password"), { target: { value: "StrongPass123!" } });
        fireEvent.change(screen.getByLabelText("Organization Name"), { target: { value: "Acme Biotech" } });
        fireEvent.change(screen.getByLabelText(/Short name/i), { target: { value: "Acme Biotech" } });
        fireEvent.change(screen.getByLabelText(/Domain/i), { target: { value: "acme.io" } });

        fireEvent.click(screen.getByRole("button", { name: "Create Organization" }));

        await waitFor(() => {
            expect(fetchMock).toHaveBeenCalledWith(
                "/api/auth/signup-organization",
                expect.objectContaining({
                    method: "POST",
                    credentials: "include",
                })
            );
            expect(mocks.login).toHaveBeenCalledWith(
                "jwt-org-1",
                { id: "u-1", email: "founder@acme.io", name: "Alex Founder" },
                "/org/acme-biotech"
            );
        });
    });

    it("routes Organization Sign In directly to /org/[slug] when slug is provided and /org when omitted", async () => {
        mocks.searchParams = new URLSearchParams("mode=org&action=login&org=medcorp");
        const fetchMock = vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    user: { id: "u-2", email: "qa@medcorp.org", name: "QA Lead" },
                    token: "jwt-org-2",
                }),
                { status: 200, headers: { "Content-Type": "application/json" } }
            )
        );
        vi.stubGlobal("fetch", fetchMock);

        render(<LoginPage />);

        const slugInput = screen.getByLabelText(/Workspace name/i) as HTMLInputElement;
        expect(slugInput.value).toBe("medcorp");

        fireEvent.change(screen.getByLabelText("Work Email"), { target: { value: "qa@medcorp.org" } });
        fireEvent.change(screen.getByLabelText("Password"), { target: { value: "Password123!" } });
        fireEvent.click(screen.getByRole("button", { name: "Sign in to Organization" }));

        await waitFor(() => {
            expect(mocks.login).toHaveBeenCalledWith(
                "jwt-org-2",
                { id: "u-2", email: "qa@medcorp.org", name: "QA Lead" },
                "/org/medcorp"
            );
        });

        fireEvent.change(slugInput, { target: { value: "" } });
        fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
        expect(window.sessionStorage.getItem("sra:postAuthNext")).toBe("/org");
        expect(mocks.startOAuth).toHaveBeenCalledWith("google");
    });
});
