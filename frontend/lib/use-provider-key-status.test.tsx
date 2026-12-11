import React from "react"
import { act, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { useProviderKeyStatus } from "@/lib/use-provider-key-status"

let swrState: { data?: unknown; error?: unknown } = {}
const mutate = vi.fn()
let lastKey: unknown = null

vi.mock("swr", () => ({
    default: (key: unknown) => {
        lastKey = key
        return { ...swrState, mutate }
    },
}))
let token: string | null = "t"
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ token }) }))
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => vi.fn() }))

function Probe() {
    const { status, refresh } = useProviderKeyStatus()
    return <button type="button" onClick={refresh}>{status}</button>
}

describe("useProviderKeyStatus", () => {
    beforeEach(() => {
        swrState = {}
        token = "t"
        lastKey = null
        mutate.mockClear()
    })

    it("is loading until the list arrives", () => {
        render(<Probe />)
        expect(screen.getByRole("button").textContent).toBe("loading")
    })

    it("says none for an empty list and has for a saved key", () => {
        swrState = { data: [] }
        const view = render(<Probe />)
        expect(screen.getByRole("button").textContent).toBe("none")
        view.unmount()
        swrState = { data: [{ provider: "GEMINI" }] }
        render(<Probe />)
        expect(screen.getByRole("button").textContent).toBe("has")
    })

    it("keeps a failed check apart from none, so nobody with a key is told they have none", () => {
        swrState = { error: new Error("boom") }
        render(<Probe />)
        expect(screen.getByRole("button").textContent).toBe("error")
    })

    it("asks for nothing without a session, and refresh revalidates", () => {
        token = null
        const view = render(<Probe />)
        expect(lastKey).toBeNull()
        view.unmount()
        token = "t"
        render(<Probe />)
        expect(String((lastKey as string[])[0])).toMatch(/\/settings\/provider-keys$/)
        act(() => screen.getByRole("button").click())
        expect(mutate).toHaveBeenCalledTimes(1)
    })
})
