import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, test, vi } from "vitest"
import NewAnalysisPage from "@/app/(shell)/analysis/new/page"

const mocks = vi.hoisted(() => ({
    fetch: vi.fn(),
    ingest: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    push: vi.fn(),
}))

vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: mocks.push }),
    useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ token: "test-token" }) }))
vi.mock("@/lib/workspace-context", () => ({
    useWorkspace: () => ({ teams: [], refreshWorkspaceData: async () => {} }),
}))
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => mocks.fetch }))
vi.mock("@/lib/model-quota", async () => {
    const actual = await vi.importActual<typeof import("@/lib/model-quota")>("@/lib/model-quota")
    return { ...actual, useModelQuota: () => ({ quota: {} }) }
})
vi.mock("@/lib/notifications", () => ({ requestNotificationPermission: vi.fn() }))
vi.mock("@/lib/analysis-api", () => ({
    ingestBriefFile: mocks.ingest,
    runValidation: vi.fn().mockResolvedValue({}),
}))
vi.mock("sonner", () => ({
    toast: { error: mocks.error, success: mocks.success, loading: vi.fn(), warning: vi.fn() },
}))

function upload(container: HTMLElement, name: string) {
    const input = container.querySelector('input[type="file"]')!
    const file = new File(["brief"], name, { type: "text/plain" })
    Object.defineProperty(file, "arrayBuffer", {
        value: async () => new TextEncoder().encode("brief").buffer,
    })
    fireEvent.change(input, { target: { files: [file] } })
}

describe("new analysis composer brief attachments", () => {
    beforeEach(() => {
        vi.resetAllMocks()
        mocks.fetch.mockImplementation(async (url: string) => ({
            ok: true,
            json: async () => url.endsWith("/settings/provider-keys")
                ? [{ provider: "GEMINI", isActive: true, availableModels: [{ id: "test-model", label: "Test model" }] }]
                : { status: "draft", id: "draft-1" },
        }))
    })

    test("removes edited attachment requirements and submits unrelated notes and attachments", async () => {
        mocks.ingest.mockResolvedValueOnce({ artifactId: "remove-me", promptReadyText: "Original requirement" })
        mocks.ingest.mockResolvedValueOnce({ artifactId: "keep-me", promptReadyText: "Keep this requirement" })
        const { container } = render(<NewAnalysisPage />)
        const notes = screen.getByPlaceholderText("Describe what the system should do…")
        fireEvent.change(notes, { target: { value: "Original requirement\n\nMy own notes" } })

        upload(container, "first.txt")
        const remove = await screen.findByRole("button", { name: "Remove first.txt" })
        const editor = screen.getByRole("textbox", { name: "first.txt" })
        expect(editor).toHaveValue("Original requirement")
        fireEvent.change(editor, { target: { value: "Edited requirement" } })
        upload(container, "second.txt")
        await screen.findByRole("button", { name: "Remove second.txt" })
        fireEvent.click(remove)

        fireEvent.click(screen.getByRole("button", { name: "Start analysis" }))
        await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/analysis/draft-1"))
        const request = mocks.fetch.mock.calls.find(([url]) => url.endsWith("/analyze"))?.[1]
        const body = JSON.parse(request.body)
        expect(body.text).toBe("Original requirement\n\nMy own notes\n\nKeep this requirement")
        expect(body.srsData.details.fullDescription.content).toBe(body.text)
        expect(body.artifactIds).toEqual(["keep-me"])
    })

    test("counts the derived filename title before accepting an oversized brief", async () => {
        mocks.ingest.mockResolvedValue({ artifactId: "oversized", promptReadyText: "x".repeat(49_900) })
        const { container } = render(<NewAnalysisPage />)
        const title = screen.getByPlaceholderText("Name your project (optional)")
        fireEvent.change(title, { target: { value: "   " } })
        const filename = `${"y".repeat(90)}.txt`
        upload(container, filename)

        await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining("50,000-character generation limit")))
        expect(screen.queryByRole("button", { name: `Remove ${filename}` })).not.toBeInTheDocument()
        expect(title).toHaveValue("   ")
        expect(screen.getByPlaceholderText("Describe what the system should do…")).toHaveValue("")
    })

    test("uses the latest committed title when ingestion finishes", async () => {
        let finishUpload!: (artifact: { artifactId: string; promptReadyText: string }) => void
        mocks.ingest.mockReturnValue(new Promise(resolve => { finishUpload = resolve }))
        const { container } = render(<NewAnalysisPage />)
        const title = screen.getByPlaceholderText("Name your project (optional)")
        upload(container, `${"y".repeat(90)}.txt`)
        await waitFor(() => expect(mocks.ingest).toHaveBeenCalledOnce())

        fireEvent.change(title, { target: { value: "  Short title  " } })
        await act(async () => finishUpload({ artifactId: "within-limit", promptReadyText: "x".repeat(49_910) }))

        expect(mocks.success).toHaveBeenCalledOnce()
        expect(title).toHaveValue("  Short title  ")
        fireEvent.click(screen.getByRole("button", { name: "Start analysis" }))
        await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/analysis/draft-1"))
        const request = mocks.fetch.mock.calls.find(([url]) => url.endsWith("/analyze"))?.[1]
        expect(JSON.parse(request.body).srsData.details.projectName.content).toBe("Short title")
    })

    test("blocks submission and preserves text when edited brief exceeds 50,000 characters", async () => {
        mocks.ingest.mockResolvedValueOnce({ artifactId: "short-art", promptReadyText: "Short initial attachment" })
        const { container } = render(<NewAnalysisPage />)
        upload(container, "brief.txt")
        await screen.findByRole("button", { name: "Remove brief.txt" })

        const notes = screen.getByPlaceholderText("Describe what the system should do…")
        const hugeNotes = "a".repeat(50_010)
        fireEvent.change(notes, { target: { value: hugeNotes } })

        fireEvent.click(screen.getByRole("button", { name: "Start analysis" }))

        expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining("50,000-character generation limit"))
        expect(mocks.fetch.mock.calls.filter(([url]) => url.endsWith("/analyze"))).toHaveLength(0)
        expect(notes).toHaveValue(hugeNotes)
    })

    test("displays the exact server 402 error message when starting an analysis is refused", async () => {
        const refusal = "All 5 seats on this Team plan are in use."
        mocks.fetch.mockImplementation(async (url: string) => {
            if (url.endsWith("/settings/provider-keys")) {
                return {
                    ok: true,
                    json: async () => [{ provider: "GEMINI", isActive: true, availableModels: [{ id: "test-model", label: "Test model" }] }],
                }
            }
            return {
                ok: false,
                status: 402,
                statusText: "Payment Required",
                json: async () => ({ success: false, message: refusal }),
            }
        })

        render(<NewAnalysisPage />)
        const notes = screen.getByPlaceholderText("Describe what the system should do…")
        fireEvent.change(notes, { target: { value: "Design an aerospace flight controller" } })
        const submitBtn = screen.getByRole("button", { name: "Start analysis" })
        await waitFor(() => expect(submitBtn).not.toBeDisabled())
        fireEvent.click(submitBtn)

        const alert = await screen.findByRole("alert")
        expect(alert.textContent).toContain(refusal)
        expect(mocks.error).toHaveBeenCalledWith(refusal, expect.anything())
    })
})
