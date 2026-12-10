import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SuiteNewForm } from "./suite-new-form";
import type { PlanUsage } from "@/lib/plan-usage";

const mocks = vi.hoisted(() => ({
    usage: null as PlanUsage | null,
    authFetch: vi.fn(),
}));

vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => mocks.authFetch }));
vi.mock("@/lib/plan-usage", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/plan-usage")>();
    return { ...actual, usePlanUsage: () => ({ usage: mocks.usage, loading: false, refresh: vi.fn() }) };
});

const planUsage = (over: Partial<PlanUsage>): PlanUsage => ({
    plan: "PERSONAL", unlimited: false, limit: 3, used: 0, remaining: 3, resetsAt: null, ...over,
});

describe("SuiteNewForm plan gate", () => {
    beforeEach(() => {
        mocks.authFetch.mockReset();
        mocks.authFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: { blueprints: [] } }) });
    });

    it("tells a Personal account suites are on Pro and does not let it submit", async () => {
        mocks.usage = planUsage({});
        render(<SuiteNewForm cancelHref="/suites" onCreated={vi.fn()} />);
        expect(screen.getByText("Document suites are on Pro, Team and Organization.")).toBeTruthy();
        expect(screen.getByRole("link", { name: "See Pro" }).getAttribute("href")).toBe("/settings/upgrade?plan=pro");
        const submit = screen.getByRole("button", { name: /Generate Suite with AI/ }) as HTMLButtonElement;
        expect(submit.disabled).toBe(true);
        fireEvent.submit(submit.closest("form")!);
        await waitFor(() => expect(mocks.authFetch).not.toHaveBeenCalledWith(expect.stringContaining("generate-chain"), expect.anything()));
    });

    it("shows nothing for Pro, and nothing while the plan is still loading", () => {
        mocks.usage = planUsage({ plan: "PRO", unlimited: true, limit: null, used: null, remaining: null });
        const { unmount } = render(<SuiteNewForm cancelHref="/suites" onCreated={vi.fn()} />);
        expect(screen.queryByText("Document suites are on Pro, Team and Organization.")).toBeNull();
        expect((screen.getByRole("button", { name: /Generate Suite with AI/ }) as HTMLButtonElement).disabled).toBe(false);
        unmount();

        mocks.usage = null;
        render(<SuiteNewForm cancelHref="/suites" onCreated={vi.fn()} />);
        expect(screen.queryByText("Document suites are on Pro, Team and Organization.")).toBeNull();
    });

    it("leaves the decision to the server inside an organization or a shared team", () => {
        mocks.usage = planUsage({});
        const org = render(<SuiteNewForm organizationId="org-1" cancelHref="/o" onCreated={vi.fn()} />);
        expect(screen.queryByText("Document suites are on Pro, Team and Organization.")).toBeNull();
        org.unmount();
        render(<SuiteNewForm initialTeamId="t1" teams={[{ id: "t1", name: "T" }]} cancelHref="/suites" onCreated={vi.fn()} />);
        expect(screen.queryByText("Document suites are on Pro, Team and Organization.")).toBeNull();
    });
});
