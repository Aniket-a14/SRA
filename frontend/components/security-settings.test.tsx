import { describe, expect, it, vi, beforeEach } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { SecuritySettings } from "@/components/security-settings"
import { groupSessions, type Session } from "@/lib/session-groups"

const mockAuthFetch = vi.fn()
const mockLogout = vi.fn()

vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => mockAuthFetch }))
vi.mock("@/lib/auth-context", () => ({
    useAuth: () => ({ token: "t", isLoading: false, logout: mockLogout }),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"

const session = (id: string, over: Partial<Session> = {}): Session => ({
    id,
    userAgent: CHROME,
    ipAddress: "203.0.113.5",
    location: "Unknown Location",
    lastUsedAt: "2026-12-01T10:00:00.000Z",
    createdAt: "2026-12-01T10:00:00.000Z",
    expiresAt: "2026-12-08T10:00:00.000Z",
    ...over,
})

const serve = (sessions: Session[]) => {
    mockAuthFetch.mockImplementation(async (url: string) => ({
        ok: true,
        json: async () => (url.endsWith("/revoke") ? { revoked: 1 } : sessions),
    }))
}

const revokedIds = () => mockAuthFetch.mock.calls
    .filter(([url]) => String(url).endsWith("/auth/sessions/revoke"))
    .flatMap(([, init]) => JSON.parse(init.body).sessionIds as string[])

const confirm = async () => {
    const dialog = await screen.findByRole("alertdialog")
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }))
}

beforeEach(() => {
    mockAuthFetch.mockReset()
    mockLogout.mockReset()
})

describe("groupSessions", () => {
    it("folds repeat sign-ins, keeps the newest time, and puts this device first", () => {
        const groups = groupSessions([
            session("other", { ipAddress: "198.51.100.1", lastUsedAt: "2026-12-05T00:00:00.000Z" }),
            session("a", { lastUsedAt: "2026-12-02T00:00:00.000Z" }),
            session("b", { lastUsedAt: "2026-12-03T00:00:00.000Z", isCurrent: true }),
        ])

        expect(groups).toHaveLength(2)
        expect(groups[0].isCurrent).toBe(true)
        expect(groups[0].sessions.map((s) => s.id)).toEqual(["a", "b"])
        expect(groups[0].lastUsedAt).toBe("2026-12-03T00:00:00.000Z")
    })
})

describe("SecuritySettings", () => {
    it("shows one entry per device with its sign-in count", async () => {
        serve([session("a", { isCurrent: true }), session("b"), session("c")])
        render(<SecuritySettings />)

        expect(await screen.findAllByTestId("session-device")).toHaveLength(1)
        expect(screen.getByText("· 3 sign-ins")).toBeInTheDocument()
        expect(screen.queryByText(/Unknown Location/)).not.toBeInTheDocument()
    })

    it("ends the older sign-ins on this device without signing you out", async () => {
        serve([session("a", { isCurrent: true }), session("b"), session("c")])
        render(<SecuritySettings />)

        fireEvent.click(await screen.findByRole("button", { name: "Sign out older sign-ins" }))
        await confirm()

        await waitFor(() => expect(revokedIds()).toEqual(["b", "c"]))
        expect(mockLogout).not.toHaveBeenCalled()
    })

    it("signs out everywhere else in one request", async () => {
        serve([session("a", { isCurrent: true }), session("b"), session("c", { ipAddress: "198.51.100.1" })])
        render(<SecuritySettings />)

        fireEvent.click(await screen.findByRole("button", { name: "Sign out everywhere else" }))
        await confirm()

        await waitFor(() => expect(revokedIds()).toEqual(["b", "c"]))
        expect(mockAuthFetch.mock.calls.filter(([url]) => String(url).endsWith("/revoke"))).toHaveLength(1)
        expect(mockLogout).not.toHaveBeenCalled()
    })

    it("signs you out when you revoke the only session you are on", async () => {
        serve([session("a", { isCurrent: true })])
        render(<SecuritySettings />)

        fireEvent.click(await screen.findByRole("button", { name: "Revoke" }))
        await confirm()

        await waitFor(() => expect(mockLogout).toHaveBeenCalled())
        expect(screen.queryByRole("button", { name: "Sign out everywhere else" })).not.toBeInTheDocument()
    })

    it("shows five devices until asked for the rest", async () => {
        serve(Array.from({ length: 8 }, (_, i) => session(`s${i}`, { ipAddress: `198.51.100.${i}` })))
        render(<SecuritySettings />)

        expect(await screen.findAllByTestId("session-device")).toHaveLength(5)
        fireEvent.click(screen.getByRole("button", { name: "Show 3 more" }))
        expect(screen.getAllByTestId("session-device")).toHaveLength(8)
    })
})
