import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SharedKnowledgeCard } from "@/components/shared-knowledge-card"

const authFetch = vi.fn()
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => authFetch }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const state = (over: Record<string, unknown> = {}) => ({ contribute: true, contributeLocked: false, use: true, contributeBlockedBy: null, ...over })
const reply = (body: unknown, ok = true) => ({ ok, json: async () => ({ data: body }) })

beforeEach(() => {
    authFetch.mockReset()
    process.env.NEXT_PUBLIC_BACKEND_URL = "http://api.test"
})

describe("shared knowledge card", () => {
    it("shows both switches as saved and no warning when sharing is effective", async () => {
        authFetch.mockResolvedValue(reply(state()))
        render(<SharedKnowledgeCard />)
        expect(await screen.findByRole("checkbox", { name: /Share what I finalize/ })).toBeChecked()
        expect(screen.getByRole("checkbox", { name: /learn from shared knowledge/ })).toBeChecked()
        expect(screen.queryByRole("note")).toBeNull()
    })

    it("locks sharing on for the free plan and says Pro can turn it off", async () => {
        authFetch.mockResolvedValue(reply(state({ contributeLocked: true })))
        render(<SharedKnowledgeCard />)
        const box = await screen.findByRole("checkbox", { name: /Share what I finalize/ })
        expect(box).toBeChecked()
        expect(box).toBeDisabled()
        expect(screen.getByText(/Always on for the free plan. Pro can turn it off/)).toBeInTheDocument()
    })

    it("turning sharing off sends only that field", async () => {
        authFetch.mockResolvedValueOnce(reply(state()))
        authFetch.mockResolvedValueOnce(reply(state({ contribute: false })))
        render(<SharedKnowledgeCard />)
        fireEvent.click(await screen.findByRole("checkbox", { name: /Share what I finalize/ }))
        await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2))
        const [url, init] = authFetch.mock.calls[1]
        expect(url).toBe("http://api.test/settings/shared-knowledge")
        expect(init.method).toBe("PUT")
        expect(JSON.parse(init.body)).toEqual({ contribute: false })
        await waitFor(() => expect(screen.getByRole("checkbox", { name: /Share what I finalize/ })).not.toBeChecked())
    })

    it("turning reading off sends only that field", async () => {
        authFetch.mockResolvedValueOnce(reply(state()))
        authFetch.mockResolvedValueOnce(reply(state({ use: false })))
        render(<SharedKnowledgeCard />)
        fireEvent.click(await screen.findByRole("checkbox", { name: /learn from shared knowledge/ }))
        await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2))
        expect(JSON.parse(authFetch.mock.calls[1][1].body)).toEqual({ use: false })
    })

    it.each([
        ["plan", /Team documents stay inside your team/],
        ["workspace", /belong to a team or organization/],
        ["own_key_indexing", /uses your own key/],
    ])("says why sharing has no effect when blocked by %s", async (blocker, text) => {
        authFetch.mockResolvedValue(reply(state({ contributeBlockedBy: blocker })))
        render(<SharedKnowledgeCard />)
        expect(await screen.findByRole("note")).toHaveTextContent(text)
    })

    it("keeps the old value and does not claim success when the save fails", async () => {
        authFetch.mockResolvedValueOnce(reply(state()))
        authFetch.mockResolvedValueOnce({ ok: false, json: async () => ({ message: "nope" }) })
        render(<SharedKnowledgeCard />)
        fireEvent.click(await screen.findByRole("checkbox", { name: /Share what I finalize/ }))
        await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2))
        await waitFor(() => expect(screen.getByRole("checkbox", { name: /Share what I finalize/ })).toBeChecked())
    })
})
