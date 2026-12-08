import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/auth/login/page";

const login = vi.fn();
const toastError = vi.fn();
let memberships: { slug: string }[] = [];
const calls: string[] = [];

vi.mock("next/navigation", () => ({
    useSearchParams: () => new URLSearchParams("mode=org"),
    useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ login }) }));
vi.mock("sonner", () => ({ toast: { error: (...args: unknown[]) => toastError(...args), success: vi.fn() } }));

const submit = () => {
    const { container } = render(<LoginPage />);
    const form = container.querySelector('input[type="password"]')!.closest("form")!;
    fireEvent.change(form.querySelector('input[type="email"]')!, { target: { value: "ada@example.com" } });
    fireEvent.change(form.querySelector('input[type="password"]')!, { target: { value: "Password-123456" } });
    fireEvent.submit(form);
};

describe("Organization sign-in tab", () => {
    beforeEach(() => {
        memberships = [];
        calls.length = 0;
        login.mockClear();
        toastError.mockClear();
        vi.stubGlobal("fetch", vi.fn(async (url: string) => {
            calls.push(String(url));
            const body = String(url).includes("/organizations")
                ? { success: true, data: { organizations: memberships } }
                : { token: "t", user: { id: "u1", email: "ada@example.com", name: "Ada" } };
            return new Response(JSON.stringify(body), { status: 200 });
        }));
    });
    afterEach(() => vi.unstubAllGlobals());

    it("refuses an account that belongs to no organization and ends the session it opened", async () => {
        submit();
        await waitFor(() => expect(toastError).toHaveBeenCalled());
        expect(toastError.mock.calls[0][0]).toMatch(/not part of an organization/);
        expect(calls.some((url) => url.endsWith("/logout"))).toBe(true);
        expect(login).not.toHaveBeenCalled();
        expect(screen.getAllByRole("tab").length).toBeGreaterThan(0);
    });

    it("signs a member in to the organization portal", async () => {
        memberships = [{ slug: "acme" }];
        submit();
        await waitFor(() => expect(login).toHaveBeenCalled());
        expect(login.mock.calls[0][2]).toBe("/org");
    });
});
