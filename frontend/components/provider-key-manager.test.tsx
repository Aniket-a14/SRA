import React from "react"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ProviderKeyManager } from "@/components/provider-key-manager"
import { GEMINI_KEY_URL } from "@/components/start-without-key"

const mockAuthFetch = vi.fn()
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => mockAuthFetch }))
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ token: "t", isLoading: false }) }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } })
const key = (provider: string) => ({ id: provider, provider, maskedKey: "••••1234", label: null, isActive: true, createdAt: "", updatedAt: "" })

describe("ProviderKeyManager free Gemini key help", () => {
    beforeEach(() => mockAuthFetch.mockReset())

    it("points a user with no keys to the free Gemini key", async () => {
        mockAuthFetch.mockResolvedValue(json({ data: [] }))
        render(<ProviderKeyManager />)
        const empty = await screen.findByText(/No provider keys yet/)
        expect(within(empty).getByRole("link", { name: "Google AI Studio" }).getAttribute("href")).toBe(GEMINI_KEY_URL)
    })

    it("opens Add key on Gemini with the free key link", async () => {
        mockAuthFetch.mockResolvedValue(json({ data: [] }))
        render(<ProviderKeyManager />)
        fireEvent.click(await screen.findByRole("button", { name: /Add key/ }))
        const dialog = await screen.findByRole("dialog")
        expect(within(dialog).getByRole("combobox").textContent).toContain("Gemini")
        expect(within(dialog).getByText(/No Gemini key yet\? Create one free/)).toBeTruthy()
        expect(within(dialog).getByRole("link", { name: "Google AI Studio" }).getAttribute("href")).toBe(GEMINI_KEY_URL)
        expect(within(dialog).getByLabelText("API key").getAttribute("placeholder")).toBe("AIza...")
    })

    it("opens Add key on the next provider when a Gemini key is already saved, without the Gemini help", async () => {
        mockAuthFetch.mockResolvedValue(json({ data: [key("GEMINI")] }))
        render(<ProviderKeyManager />)
        fireEvent.click(await screen.findByRole("button", { name: /Add key/ }))
        const dialog = await screen.findByRole("dialog")
        expect(within(dialog).getByRole("combobox").textContent).toContain("OpenAI")
        expect(within(dialog).queryByText(/No Gemini key yet/)).toBeNull()
    })
})
