import React from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { StartWithoutKey, GEMINI_KEY_URL } from "@/components/start-without-key"

const mockAuthFetch = vi.fn()
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => mockAuthFetch }))

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))

const toastError = vi.fn()
const toastSuccess = vi.fn()
vi.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: (...a: unknown[]) => toastSuccess(...a) } }))

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

describe("StartWithoutKey", () => {
    beforeEach(() => {
        mockAuthFetch.mockReset()
        push.mockReset()
        toastError.mockReset()
        toastSuccess.mockReset()
    })

    it("explains the free Gemini key in three steps with a link to Google AI Studio in a new tab", () => {
        render(<StartWithoutKey onKeySaved={vi.fn()} />)
        expect(screen.getByRole("heading", { name: "Add a free Gemini key to start writing" })).toBeTruthy()
        const link = screen.getByRole("link", { name: /Google AI Studio/ })
        expect(link.getAttribute("href")).toBe(GEMINI_KEY_URL)
        expect(GEMINI_KEY_URL).toBe("https://aistudio.google.com/app/apikey")
        expect(link.getAttribute("target")).toBe("_blank")
        expect(link.getAttribute("rel")).toContain("noopener")
        expect(screen.getAllByRole("listitem")).toHaveLength(3)
        expect(screen.getByText(/Google may use what you send to improve its products/)).toBeTruthy()
        expect(screen.getByRole("link", { name: "Settings" }).getAttribute("href")).toBe("/settings")
    })

    it("keeps Save disabled until a key is pasted", () => {
        render(<StartWithoutKey onKeySaved={vi.fn()} />)
        const save = screen.getByRole("button", { name: "Save key" }) as HTMLButtonElement
        expect(save.disabled).toBe(true)
        fireEvent.change(screen.getByLabelText("Gemini API key"), { target: { value: "   " } })
        expect(save.disabled).toBe(true)
        fireEvent.change(screen.getByLabelText("Gemini API key"), { target: { value: "AIzaTest" } })
        expect(save.disabled).toBe(false)
    })

    it("saves the trimmed key as a Gemini key and tells the page to reload keys", async () => {
        const onKeySaved = vi.fn()
        mockAuthFetch.mockResolvedValueOnce(json({ success: true, data: { provider: "GEMINI" } }))
        render(<StartWithoutKey onKeySaved={onKeySaved} />)
        const input = screen.getByLabelText("Gemini API key") as HTMLInputElement
        expect(input.type).toBe("password")
        fireEvent.change(input, { target: { value: "  AIzaTest123  " } })
        fireEvent.click(screen.getByRole("button", { name: "Save key" }))

        await waitFor(() => expect(onKeySaved).toHaveBeenCalledTimes(1))
        const [url, init] = mockAuthFetch.mock.calls[0]
        expect(String(url)).toMatch(/\/settings\/provider-keys$/)
        expect(init.method).toBe("PUT")
        expect(JSON.parse(init.body)).toEqual({ provider: "GEMINI", apiKey: "AIzaTest123" })
        expect(toastSuccess).toHaveBeenCalled()
        expect(input.value).toBe("")
    })

    it("shows the server's reason when Google rejects the key, and does not reload keys", async () => {
        const onKeySaved = vi.fn()
        mockAuthFetch.mockResolvedValueOnce(json({ success: false, message: "API key not valid" }, 400))
        render(<StartWithoutKey onKeySaved={onKeySaved} />)
        fireEvent.change(screen.getByLabelText("Gemini API key"), { target: { value: "bad" } })
        fireEvent.click(screen.getByRole("button", { name: "Save key" }))

        await waitFor(() => expect(toastError).toHaveBeenCalled())
        expect(String(toastError.mock.calls[0][0])).toMatch(/API key not valid/)
        expect(onKeySaved).not.toHaveBeenCalled()
        expect((screen.getByLabelText("Gemini API key") as HTMLInputElement).value).toBe("bad")
    })

    it("opens the sample document and goes to it", async () => {
        mockAuthFetch.mockResolvedValueOnce(json({ success: true, data: { id: "an-1", created: true } }, 201))
        render(<StartWithoutKey onKeySaved={vi.fn()} />)
        fireEvent.click(screen.getByRole("button", { name: "Open a sample document" }))

        await waitFor(() => expect(push).toHaveBeenCalledWith("/analysis/an-1"))
        const [url, init] = mockAuthFetch.mock.calls[0]
        expect(String(url)).toMatch(/\/analyze\/sample$/)
        expect(init.method).toBe("POST")
    })

    it("says so and lets the user try again when the sample cannot be opened", async () => {
        mockAuthFetch.mockResolvedValueOnce(json({ success: false, message: "Too many requests" }, 429))
        render(<StartWithoutKey onKeySaved={vi.fn()} />)
        const button = screen.getByRole("button", { name: "Open a sample document" }) as HTMLButtonElement
        fireEvent.click(button)

        await waitFor(() => expect(toastError).toHaveBeenCalled())
        expect(push).not.toHaveBeenCalled()
        await waitFor(() => expect(button.disabled).toBe(false))
    })

    it("sends one request when the sample button is clicked twice quickly", async () => {
        let resolve: (r: Response) => void = () => {}
        mockAuthFetch.mockReturnValueOnce(new Promise<Response>((r) => { resolve = r }))
        render(<StartWithoutKey onKeySaved={vi.fn()} />)
        const button = screen.getByRole("button", { name: "Open a sample document" })
        fireEvent.click(button)
        fireEvent.click(button)
        resolve(json({ data: { id: "an-2" } }))
        await waitFor(() => expect(push).toHaveBeenCalledWith("/analysis/an-2"))
        expect(mockAuthFetch).toHaveBeenCalledTimes(1)
    })
})
