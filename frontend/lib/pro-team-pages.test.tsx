import React from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import UpgradePage from "@/app/(shell)/settings/upgrade/page"
import TeamsPage from "@/app/(shell)/teams/page"
import TeamDetailPage from "@/app/(shell)/teams/[id]/page"
import type { PlanUsage } from "@/lib/plan-usage"

const state = vi.hoisted(() => ({
    search: "plan=team&cycle=annual",
    routerReplace: vi.fn(),
    routerPush: vi.fn(),
    authFetch: vi.fn(),
    usage: {
        plan: "PERSONAL",
        unlimited: false,
        limit: 3,
        used: 0,
        remaining: 3,
        resetsAt: null,
        hasBillingPortal: false,
    } as PlanUsage | null,
    teamsData: [] as unknown[],
    teamDetail: null as unknown,
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
}))

vi.mock("next/link", () => ({
    default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
        <a href={href} {...props}>{children}</a>
    ),
}))

vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace: state.routerReplace, push: state.routerPush }),
    useSearchParams: () => new URLSearchParams(state.search),
    useParams: () => ({ id: "team-1" }),
}))

vi.mock("@/lib/auth-context", () => ({
    useAuth: () => ({
        token: "tok-1",
        user: { id: "user-1", email: "user@example.com", name: "User One" },
        isLoading: false,
    }),
}))

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => state.authFetch,
}))

vi.mock("@/lib/plan-usage", async (orig) => ({
    ...(await orig<typeof import("@/lib/plan-usage")>()),
    usePlanUsage: () => ({ usage: state.usage, loading: false, refresh: vi.fn() }),
}))

vi.mock("@/lib/workspace-context", () => ({
    useWorkspace: () => ({
        activeTeamId: null,
        isTeamsMode: false,
        selectTeamWorkspace: vi.fn(),
        setPersonalWorkspace: vi.fn(),
        refreshTeams: vi.fn(),
        refreshWorkspaceData: vi.fn(),
    }),
}))

vi.mock("swr", () => ({
    default: (key: unknown) => {
        if (Array.isArray(key) && String(key[0]).endsWith("/teams")) {
            return { data: state.teamsData, isLoading: false, error: undefined, mutate: vi.fn() }
        }
        if (Array.isArray(key) && String(key[0]).endsWith("/teams/team-1")) {
            return { data: state.teamDetail, isLoading: false, error: undefined, mutate: vi.fn() }
        }
        return { data: [], isLoading: false, error: undefined, mutate: vi.fn() }
    },
}))

vi.mock("sonner", () => ({
    toast: {
        error: state.toastError,
        success: state.toastSuccess,
        loading: vi.fn(),
        warning: vi.fn(),
    },
}))

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

describe("Upgrade, Teams, and Team error surfaces", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        state.search = "plan=team&cycle=annual"
        state.usage = {
            plan: "PERSONAL",
            unlimited: false,
            limit: 3,
            used: 0,
            remaining: 3,
            resetsAt: null,
            hasBillingPortal: false,
        }
        state.teamsData = []
        state.teamDetail = null
    })

    it("Upgrade page handles ?plan=pro&cycle=monthly and submits Pro checkout", async () => {
        state.search = "plan=pro&cycle=monthly"
        const replaceSpy = vi.fn()
        vi.stubGlobal("location", { ...window.location, replace: replaceSpy })
        state.authFetch.mockResolvedValueOnce(json(200, { data: { checkoutUrl: "https://checkout.dodopayments.com/cks_pro" } }))

        try {
            render(<UpgradePage />)
            expect(screen.getByRole("heading", { name: "Upgrade to Pro" })).toBeTruthy()
            expect(screen.queryByLabelText("Extra seats")).toBeNull()

            fireEvent.click(screen.getByRole("button", { name: /Continue to checkout/i }))

            await waitFor(() => {
                expect(state.authFetch).toHaveBeenCalledWith(
                    expect.stringContaining("/settings/billing/checkout"),
                    expect.objectContaining({
                        method: "POST",
                        body: JSON.stringify({ plan: "pro", cycle: "monthly" }),
                    })
                )
                expect(replaceSpy).toHaveBeenCalledWith("https://checkout.dodopayments.com/cks_pro")
            })
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it("Upgrade page defaults Team extra seats to 0, allows picking extra seats, and sends Pro->Team upgrade", async () => {
        state.search = "plan=team&cycle=annual"
        const replaceSpy = vi.fn()
        vi.stubGlobal("location", { ...window.location, replace: replaceSpy })
        state.authFetch.mockResolvedValueOnce(json(200, { data: { checkoutUrl: "https://checkout.dodopayments.com/cks_team" } }))

        try {
            const { rerender } = render(<UpgradePage />)
            const seatsInput = screen.getByLabelText("Extra seats") as HTMLInputElement
            expect(seatsInput.value).toBe("0")

            fireEvent.change(seatsInput, { target: { value: "3" } })
            expect(screen.getByText(/Total seats: 8/)).toBeTruthy()

            fireEvent.click(screen.getByRole("button", { name: /Continue to checkout/i }))
            await waitFor(() => {
                expect(state.authFetch).toHaveBeenCalledWith(
                    expect.stringContaining("/settings/billing/checkout"),
                    expect.objectContaining({
                        method: "POST",
                        body: JSON.stringify({ plan: "team", cycle: "annual", extraSeats: 3 }),
                    })
                )
            })

            // Active Pro user previews upgrade first and confirms before charging (no cycle preselected)
            state.usage = {
                plan: "PRO",
                unlimited: true,
                limit: null,
                used: null,
                remaining: null,
                resetsAt: null,
                hasBillingPortal: true,
            }
            state.authFetch
                .mockResolvedValueOnce(json(200, {
                    data: {
                        cycle: "monthly",
                        extraSeats: 3,
                        seatLimit: 8,
                        immediateCharge: { amount: 4200, currency: "USD", tax: 0, customerCredits: 0 },
                        nextBillingDate: "2027-01-10T00:00:00Z",
                    },
                }))
                .mockResolvedValueOnce(json(200, { data: { upgraded: true, cycle: "monthly", extraSeats: 3, paymentLink: null } }))
            rerender(<UpgradePage />)
            expect(screen.queryByRole("button", { name: /^Annual/i })).toBeNull()
            fireEvent.click(screen.getByRole("button", { name: /Review upgrade/i }))

            await waitFor(() => {
                expect(state.authFetch).toHaveBeenCalledWith(
                    expect.stringContaining("/settings/billing/upgrade/preview"),
                    expect.objectContaining({
                        method: "POST",
                        body: JSON.stringify({ extraSeats: 3 }),
                    })
                )
                expect(screen.getByText(/Due today: \$42\.00/)).toBeTruthy()
                expect(screen.getByText(/Monthly \(matches your Pro subscription\)/)).toBeTruthy()
            })

            fireEvent.click(screen.getByRole("button", { name: /Confirm upgrade/i }))

            await waitFor(() => {
                expect(state.authFetch).toHaveBeenCalledWith(
                    expect.stringContaining("/settings/billing/upgrade"),
                    expect.objectContaining({
                        method: "POST",
                        body: JSON.stringify({ extraSeats: 3 }),
                    })
                )
                expect(state.routerReplace).toHaveBeenCalledWith("/settings?billing=team&status=active")
            })
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it("Upgrade page follows https payment_link when Pro->Team upgrade returns one instead of reporting success", async () => {
        state.search = "plan=team"
        state.usage = {
            plan: "PRO",
            unlimited: true,
            limit: null,
            used: null,
            remaining: null,
            resetsAt: null,
            hasBillingPortal: true,
        }
        const replaceSpy = vi.fn()
        vi.stubGlobal("location", { ...window.location, replace: replaceSpy })
        state.authFetch
            .mockResolvedValueOnce(json(200, {
                data: {
                    cycle: "annual",
                    extraSeats: 0,
                    seatLimit: 5,
                    immediateCharge: null,
                    nextBillingDate: null,
                },
            }))
            .mockResolvedValueOnce(json(200, {
                data: {
                    upgraded: false,
                    cycle: "annual",
                    extraSeats: 0,
                    paymentLink: "https://checkout.dodopayments.com/pay_upgrade_1",
                },
            }))

        try {
            render(<UpgradePage />)
            fireEvent.click(screen.getByRole("button", { name: /Review upgrade/i }))
            await waitFor(() => {
                expect(screen.getByText(/prorated for the rest of your billing period/i)).toBeTruthy()
            })

            fireEvent.click(screen.getByRole("button", { name: /Confirm upgrade/i }))
            await waitFor(() => {
                expect(replaceSpy).toHaveBeenCalledWith("https://checkout.dodopayments.com/pay_upgrade_1")
            })
            expect(state.routerReplace).not.toHaveBeenCalled()
        } finally {
            vi.unstubAllGlobals()
        }
    })

    it("Upgrade page charges only the seat count of the price the buyer saw, even if they type while it loads", async () => {
        state.search = "plan=team"
        state.usage = { plan: "PRO", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null, hasBillingPortal: true }
        const okJson = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })
        let resolvePreview: (r: Response) => void = () => {}
        state.authFetch
            .mockImplementationOnce(() => new Promise<Response>((r) => { resolvePreview = r }))
            .mockResolvedValueOnce(okJson({ data: { upgraded: true, cycle: "monthly", extraSeats: 0, paymentLink: null } }))
        render(<UpgradePage />)
        const input = screen.getByLabelText("Extra seats") as HTMLInputElement
        fireEvent.click(screen.getByRole("button", { name: /Review upgrade/i }))

        // While the price loads, the choices are locked, and a change attempt is ignored.
        expect(input.disabled).toBe(true)
        expect((screen.getByRole("button", { name: /^Team/ }) as HTMLButtonElement).disabled).toBe(true)
        fireEvent.change(input, { target: { value: "40" } })
        expect(input.value).toBe("0")

        await act(async () => {
            resolvePreview(okJson({ data: { cycle: "monthly", extraSeats: 0, seatLimit: 5, immediateCharge: { amount: 1500, currency: "USD", tax: 0, customerCredits: 0 }, nextBillingDate: null } }))
        })
        expect(await screen.findByText(/Due today: \$15\.00/)).toBeTruthy()
        // Still locked while the price is shown
        fireEvent.change(input, { target: { value: "40" } })
        expect(input.value).toBe("0")

        fireEvent.click(screen.getByRole("button", { name: /Confirm upgrade/i }))
        await waitFor(() => expect(state.authFetch).toHaveBeenCalledTimes(2))
        expect(state.authFetch.mock.calls[1][0]).toMatch(/\/settings\/billing\/upgrade$/)
        expect(state.authFetch.mock.calls[1][1]).toMatchObject({ body: JSON.stringify({ extraSeats: 0 }) })
    })

    it("Upgrade page drops a shown price when the address changes, so Confirm cannot charge a different count", async () => {
        state.search = "plan=team&seats=0"
        state.usage = { plan: "PRO", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null, hasBillingPortal: true }
        state.authFetch.mockResolvedValueOnce(new Response(JSON.stringify({ data: { cycle: "monthly", extraSeats: 0, seatLimit: 5, immediateCharge: { amount: 1500, currency: "USD" } } }), { status: 200, headers: { "Content-Type": "application/json" } }))
        const { rerender } = render(<UpgradePage />)
        fireEvent.click(screen.getByRole("button", { name: /Review upgrade/i }))
        await screen.findByRole("button", { name: /Confirm upgrade/i })

        state.search = "plan=team&seats=40"
        rerender(<UpgradePage />)
        expect(screen.queryByRole("button", { name: /Confirm upgrade/i })).toBeNull()
        expect(screen.queryByText(/Due today/)).toBeNull()
        expect((screen.getByLabelText("Extra seats") as HTMLInputElement).value).toBe("40")
        expect(state.authFetch).toHaveBeenCalledTimes(1)
    })

    it("Upgrade page refuses a price that does not match the choice it was asked for", async () => {
        state.search = "plan=team&seats=2"
        state.usage = { plan: "PRO", unlimited: true, limit: null, used: null, remaining: null, resetsAt: null, hasBillingPortal: true }
        state.authFetch.mockResolvedValueOnce(new Response(JSON.stringify({ data: { cycle: "monthly", extraSeats: 9, seatLimit: 14, immediateCharge: { amount: 9000, currency: "USD" } } }), { status: 200, headers: { "Content-Type": "application/json" } }))
        render(<UpgradePage />)
        fireEvent.click(screen.getByRole("button", { name: /Review upgrade/i }))
        expect(await screen.findByText(/does not match your choice/)).toBeTruthy()
        expect(screen.queryByRole("button", { name: /Confirm upgrade/i })).toBeNull()
        expect(state.authFetch).toHaveBeenCalledTimes(1)
    })

    it("Teams page hides New team and links to pricing for Personal and Pro users, while Team sees New team", () => {
        for (const plan of ["PERSONAL", "PRO"] as const) {
            state.usage = {
                plan,
                unlimited: plan === "PRO",
                limit: plan === "PERSONAL" ? 3 : null,
                used: null,
                remaining: null,
                resetsAt: null,
            }
            const { unmount } = render(<TeamsPage />)
            expect(screen.queryByRole("button", { name: /New team/i })).toBeNull()
            expect(screen.getAllByText(/Shared workspaces come with the Team plan\./i).length).toBeGreaterThan(0)
            const pricingLinks = screen.getAllByRole("link", { name: /See pricing/i })
            expect(pricingLinks[0].getAttribute("href")).toBe("/pricing")
            unmount()
        }

        state.usage = {
            plan: "TEAM",
            unlimited: true,
            limit: null,
            used: null,
            remaining: null,
            resetsAt: null,
        }
        render(<TeamsPage />)
        expect(screen.getAllByRole("button", { name: /New team/i }).length).toBeGreaterThan(0)
    })

    it("Team manage page shows API invite and role-change error messages as returned", async () => {
        state.teamDetail = {
            id: "team-1",
            name: "Core Team",
            slug: "core-team",
            description: null,
            ownerId: "user-1",
            createdAt: "2026-12-01T00:00:00.000Z",
            myRole: "OWNER",
            capabilities: {
                canInviteAdmin: true,
                canInviteEditorsViewers: true,
                canManageAdmins: true,
                canManageRolesBelowOwner: true,
                canCreateProjects: true,
                canDetachAnyProject: true,
                canUpdateTeam: true,
                canDeleteTeam: true,
            },
            projects: [],
            pendingInvites: [],
            members: [
                {
                    id: "m-1",
                    teamId: "team-1",
                    userId: "user-1",
                    role: "OWNER",
                    user: { id: "user-1", name: "Owner", email: "owner@example.com" },
                },
                {
                    id: "m-2",
                    teamId: "team-1",
                    userId: "user-2",
                    role: "VIEWER",
                    user: { id: "user-2", name: "Viewer Two", email: "viewer@example.com" },
                },
            ],
        }

        render(<TeamDetailPage />)

        // 1. Invite error from backend
        const inviteErr = "All 5 seats on this Team plan are in use. Remove a member or add extra seats first."
        state.authFetch.mockResolvedValueOnce(json(402, { success: false, message: inviteErr }))
        fireEvent.click(screen.getByRole("button", { name: /Create invite link/i }))

        const alert1 = await screen.findByRole("alert")
        expect(alert1.textContent).toBe(inviteErr)

        // 2. Role change error from backend
        const roleErr = "All 5 seats on this Team plan are in use."
        state.authFetch.mockResolvedValueOnce(json(402, { success: false, message: roleErr }))
        const roleSelect = screen.getByLabelText("Role for viewer@example.com")
        fireEvent.change(roleSelect, { target: { value: "EDITOR" } })

        const alert2 = await screen.findByRole("alert")
        expect(alert2.textContent).toBe(roleErr)
    })
})
