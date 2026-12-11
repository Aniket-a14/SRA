import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { IndexingChoiceCard } from "@/components/indexing-choice-card"

const authFetch = vi.fn()
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => authFetch }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const state = (over: Record<string, unknown> = {}) => ({
    provider: null,
    keyMissing: false,
    ownKeyAllowed: true,
    options: [
        { provider: "GEMINI", keyAvailable: true },
        { provider: "OPENAI", keyAvailable: false },
    ],
    ...over,
})
const reply = (body: unknown, ok = true) => ({ ok, json: async () => ({ data: body }) })

beforeEach(() => {
    authFetch.mockReset()
    process.env.NEXT_PUBLIC_BACKEND_URL = "http://api.test"
})

describe("search indexing choice", () => {
    it("on the free plan, keeps own-key choices closed and says which plans have them, shared stays open", async () => {
        authFetch.mockResolvedValue(reply(state({ ownKeyAllowed: false })))
        render(<IndexingChoiceCard />)
        expect(await screen.findByRole("radio", { name: /Shared indexing/ })).not.toBeDisabled()
        expect(screen.getByRole("radio", { name: /My Gemini key/ })).toBeDisabled()
        expect(screen.getByRole("radio", { name: /My OpenAI key/ })).toBeDisabled()
        expect(screen.getAllByText(/Pro and Team can index with their own key/)).toHaveLength(2)
    })

    it("a lapsed plan keeps the choice it already made selectable so it can be left", async () => {
        authFetch.mockResolvedValue(reply(state({ ownKeyAllowed: false, provider: "GEMINI" })))
        render(<IndexingChoiceCard />)
        expect(await screen.findByRole("radio", { name: /My Gemini key/ })).toBeChecked()
        expect(screen.getByRole("radio", { name: /Shared indexing/ })).not.toBeDisabled()
    })

    it("defaults to the shared indexing, says where text goes, and disables a provider with no key", async () => {
        authFetch.mockResolvedValue(reply(state()))
        render(<IndexingChoiceCard />)
        const shared = await screen.findByRole("radio", { name: /Shared indexing/ })
        expect(shared).toBeChecked()
        expect(screen.getByText(/sent to Cloudflare/)).toBeInTheDocument()
        expect(screen.getByRole("radio", { name: /My OpenAI key/ })).toBeDisabled()
        expect(screen.getByText(/Add your OpenAI key above first/)).toBeInTheDocument()
        expect(screen.getByText(/Google may use it to improve its products/)).toBeInTheDocument()
    })

    it("switches to the user's Gemini key with a PUT and shows the new choice", async () => {
        authFetch.mockResolvedValueOnce(reply(state()))
        authFetch.mockResolvedValueOnce(reply(state({ provider: "GEMINI" })))
        render(<IndexingChoiceCard />)
        fireEvent.click(await screen.findByRole("radio", { name: /My Gemini key/ }))
        await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2))
        const [url, init] = authFetch.mock.calls[1]
        expect(url).toBe("http://api.test/settings/indexing")
        expect(init.method).toBe("PUT")
        expect(JSON.parse(init.body)).toEqual({ provider: "GEMINI" })
        await waitFor(() => expect(screen.getByRole("radio", { name: /My Gemini key/ })).toBeChecked())
    })

    it("goes back to shared indexing by sending null", async () => {
        authFetch.mockResolvedValueOnce(reply(state({ provider: "GEMINI" })))
        authFetch.mockResolvedValueOnce(reply(state()))
        render(<IndexingChoiceCard />)
        fireEvent.click(await screen.findByRole("radio", { name: /Shared indexing/ }))
        await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2))
        expect(JSON.parse(authFetch.mock.calls[1][1].body)).toEqual({ provider: null })
    })

    it("keeps the old choice and does not claim success when the key cannot embed", async () => {
        authFetch.mockResolvedValueOnce(reply(state()))
        authFetch.mockResolvedValueOnce({ ok: false, json: async () => ({ message: "Your Gemini key could not create search vectors" }) })
        render(<IndexingChoiceCard />)
        fireEvent.click(await screen.findByRole("radio", { name: /My Gemini key/ }))
        await waitFor(() => expect(authFetch).toHaveBeenCalledTimes(2))
        expect(screen.getByRole("radio", { name: /Shared indexing/ })).toBeChecked()
    })

    it("warns when the chosen provider's key was removed", async () => {
        authFetch.mockResolvedValue(reply(state({ provider: "GEMINI", keyMissing: true, options: [{ provider: "GEMINI", keyAvailable: false }, { provider: "OPENAI", keyAvailable: false }] })))
        render(<IndexingChoiceCard />)
        expect(await screen.findByRole("alert")).toHaveTextContent("Your Gemini key was removed, so search is keyword-only")
    })
})
