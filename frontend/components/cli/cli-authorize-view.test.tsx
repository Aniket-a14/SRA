import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CliAuthorizeView } from "@/components/cli/cli-authorize-view"

const CHALLENGE = "a".repeat(43)
const STATE = "0123456789abcdef0123456789abcdef"
const GOOD = `port=41234&state=${STATE}&challenge=${CHALLENGE}&name=sra-cli%20on%20laptop&scopes=read,write&days=90`

const replace = vi.fn()
const authFetch = vi.fn()
const logout = vi.fn()
let search = GOOD
let auth: { token: string | null; user: { email: string } | null; isLoading: boolean }
let assign: ReturnType<typeof vi.fn>

vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace }),
    useSearchParams: () => new URLSearchParams(search),
}))
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ ...auth, logout }) }))
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => authFetch }))

beforeEach(() => {
    search = GOOD
    auth = { token: "jwt", user: { email: "me@example.com" }, isLoading: false }
    replace.mockReset()
    logout.mockReset()
    authFetch.mockReset().mockResolvedValue(new Response(JSON.stringify({ code: "one-time-code" }), { status: 201 }))
    assign = vi.fn()
    Object.defineProperty(window, "location", {
        configurable: true,
        value: { pathname: "/cli/authorize", search: `?${GOOD}`, assign },
    })
    window.sessionStorage.clear()
})
afterEach(() => vi.restoreAllMocks())

describe("CliAuthorizeView", () => {
    it("says who, what and for how long, in plain words, before anything happens", () => {
        render(<CliAuthorizeView />)
        expect(screen.getByRole("heading", { name: "Sign in to the SRA command line?" })).toBeInTheDocument()
        expect(screen.getByText("me@example.com")).toBeInTheDocument()
        expect(screen.getByText("sra-cli on laptop")).toBeInTheDocument()
        expect(screen.getByText(/See your projects, documents and analyses/)).toBeInTheDocument()
        expect(screen.queryByText(/Delete projects/)).not.toBeInTheDocument()
        expect(authFetch).not.toHaveBeenCalled()
    })

    it("spells out admin access when the command asks for it", () => {
        search = GOOD.replace("read,write", "read,write,admin")
        render(<CliAuthorizeView />)
        expect(screen.getByText(/Delete projects, send invites/)).toBeInTheDocument()
    })

    it("approves with the challenge only, then returns the browser to the command's own port with the code", async () => {
        render(<CliAuthorizeView />)
        fireEvent.click(screen.getByRole("button", { name: "Approve" }))

        await waitFor(() => expect(assign).toHaveBeenCalled())
        const [url, init] = authFetch.mock.calls[0]
        expect(String(url)).toMatch(/\/auth\/cli\/authorize$/)
        expect(JSON.parse(init.body)).toEqual({ challenge: CHALLENGE, name: "sra-cli on laptop", scopes: ["read", "write"], expiresInDays: 90 })
        expect(init.body).not.toContain(STATE)

        const target = new URL(assign.mock.calls[0][0])
        expect(target.origin).toBe("http://127.0.0.1:41234")
        expect(target.searchParams.get("code")).toBe("one-time-code")
        expect(target.searchParams.get("state")).toBe(STATE)
        expect(screen.getByRole("heading", { name: "Approved" })).toBeInTheDocument()
    })

    it("tells the terminal when the person cancels, and sends no approval", () => {
        render(<CliAuthorizeView />)
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

        expect(authFetch).not.toHaveBeenCalled()
        const target = new URL(assign.mock.calls[0][0])
        expect(target.searchParams.get("error")).toBe("access_denied")
        expect(target.searchParams.has("code")).toBe(false)
        expect(screen.getByRole("heading", { name: "Not approved" })).toBeInTheDocument()
    })

    it("shows the reason and stays put when the platform refuses", async () => {
        authFetch.mockResolvedValue(new Response(JSON.stringify({ message: "Missing required API key scope" }), { status: 403 }))
        render(<CliAuthorizeView />)
        fireEvent.click(screen.getByRole("button", { name: "Approve" }))

        expect(await screen.findByRole("alert")).toHaveTextContent(/scope/i)
        expect(assign).not.toHaveBeenCalled()
        expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled()
    })

    it("sends someone who is signed out through sign-in and back to this exact link", () => {
        auth = { token: null, user: null, isLoading: false }
        render(<CliAuthorizeView />)

        const here = `/cli/authorize?${GOOD}`
        expect(replace).toHaveBeenCalledWith(`/auth/login?next=${encodeURIComponent(here)}`)
        expect(window.sessionStorage.getItem("sra:postAuthNext")).toBe(here)
        expect(authFetch).not.toHaveBeenCalled()
    })

    it("does not redirect while the session is still loading", () => {
        auth = { token: null, user: null, isLoading: true }
        render(<CliAuthorizeView />)
        expect(replace).not.toHaveBeenCalled()
    })

    it.each([
        ["no port", GOOD.replace("port=41234&", "")],
        ["a port outside the range", GOOD.replace("41234", "22")],
        ["an unknown scope", GOOD.replace("read,write", "root")],
    ])("refuses a link with %s and offers no approve button", (_label, bad) => {
        search = bad
        render(<CliAuthorizeView />)
        expect(screen.getByRole("heading", { name: "This link is not valid" })).toBeInTheDocument()
        expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument()
        expect(replace).not.toHaveBeenCalled()
    })

    it("signs out from the page when it is the wrong account", () => {
        render(<CliAuthorizeView />)
        fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
        expect(logout).toHaveBeenCalled()
    })
})
