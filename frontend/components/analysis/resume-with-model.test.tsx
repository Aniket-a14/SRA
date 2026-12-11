import { describe, expect, it, vi, beforeEach } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { ResumeWithModel } from "./resume-with-model"

const fixture = vi.hoisted(() => ({
    keys: [] as { provider: string, isActive: boolean, availableModels?: { id: string, label: string }[] | null }[],
    quota: {} as Record<string, Partial<import("@/lib/model-quota").ModelQuota>>,
    fetch: vi.fn(),
}))
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ token: "test" }) }))
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => fixture.fetch }))
vi.mock("@/lib/model-quota", async () => {
    const actual = await vi.importActual<typeof import("@/lib/model-quota")>("@/lib/model-quota")
    return {
        ...actual,
        useModelQuota: () => ({ quota: fixture.quota }),
    }
})
vi.mock("@/components/ui/select", () => ({
    Select: ({ value, onValueChange, children }: {value: string, onValueChange: (value: string) => void, children: React.ReactNode}) =>
        <select aria-label="Resume with a different model" value={value} onChange={e => onValueChange(e.target.value)}>{children}</select>,
    SelectTrigger: ({ children }: {children: React.ReactNode}) => children,
    SelectValue: () => <option value="">Select</option>,
    SelectContent: ({ children }: {children: React.ReactNode}) => children,
    SelectItem: ({ value, disabled, children }: {value: string, disabled: boolean, children: React.ReactNode}) =>
        <option value={value} disabled={disabled}>{children}</option>,
}))

beforeEach(() => {
    fixture.keys = []
    fixture.quota = {}
    fixture.fetch.mockReset().mockImplementation(async () => ({ ok: true, json: async () => ({ data: fixture.keys }) }))
})

describe("ResumeWithModel", () => {
    it("shows no remaining-count note for a model with quota, but keeps the exhausted line", async () => {
        fixture.keys = [{ provider: "GEMINI", isActive: true, availableModels: [
            { id: "fresh", label: "Fresh model" },
            { id: "spent", label: "Spent model" },
        ] }]
        fixture.quota = {
            "GEMINI:fresh": { provider: "GEMINI", modelName: "fresh", source: "PROVIDER", requestLimit: 20, requestsRemaining: 20, requestsUsed: 0, isExhausted: false },
            "GEMINI:spent": { provider: "GEMINI", modelName: "spent", source: "PROVIDER", requestLimit: 20, requestsRemaining: 0, requestsUsed: 20, isExhausted: true, resetsAt: null },
        }
        render(<ResumeWithModel currentProvider="GEMINI" currentModel="old" onResume={vi.fn()} />)
        await screen.findByRole("option", { name: /Fresh model/ })
        expect(screen.queryByText(/requests left/)).not.toBeInTheDocument()
        expect(screen.queryByText(/of 20/)).not.toBeInTheDocument()
        expect(screen.getByRole("option", { name: /Spent model/ })).toBeDisabled()
        expect(screen.getByText("No quota left")).toBeInTheDocument()
    })

    it("allows the only replacement model when the previous model is exhausted", async () => {
        fixture.keys = [{ provider: "GEMINI", isActive: true, availableModels: [{ id: "new", label: "Replacement" }] }]
        fixture.quota = { "GEMINI:old": { provider: "GEMINI", modelName: "old", isExhausted: true } }
        const onResume = vi.fn()
        render(<ResumeWithModel currentProvider="google" currentModel="old" onResume={onResume} />)
        const select = await screen.findByRole("combobox", { name: "Resume with a different model" })
        expect(screen.getByRole("button", { name: "Resume from where it stopped" })).toBeDisabled()
        fireEvent.change(select, { target: { value: "GEMINI:new" } })
        fireEvent.click(screen.getByRole("button", { name: "Resume with Replacement" }))
        expect(onResume).toHaveBeenCalledWith({ modelProvider: "GEMINI", modelName: "new" })
    })

    it("uses provider and model together when providers have the same model ID", async () => {
        fixture.keys = [
            { provider: "OPENAI", isActive: true, availableModels: [{ id: "shared", label: "OpenAI shared" }] },
            { provider: "GROK", isActive: true, availableModels: [{ id: "shared", label: "Grok shared" }] },
        ]
        const onResume = vi.fn()
        render(<ResumeWithModel currentProvider="OPENAI" currentModel="shared" onResume={onResume} />)
        await waitFor(() => expect(screen.getByRole("option", { name: "Grok shared" })).toBeInTheDocument())
        fireEvent.change(screen.getByRole("combobox"), { target: { value: "GROK:shared" } })
        fireEvent.click(screen.getByRole("button", { name: "Resume with Grok shared" }))
        expect(onResume).toHaveBeenCalledWith({ modelProvider: "GROK", modelName: "shared" })
    })

    it("allows same-model retry if key discovery fails", async () => {
        fixture.fetch.mockResolvedValue({ ok: false })
        render(<ResumeWithModel currentProvider="GEMINI" currentModel="old" onResume={vi.fn()} />)
        await waitFor(() => expect(fixture.fetch).toHaveBeenCalled())
        expect(screen.getByRole("button", { name: "Resume from where it stopped" })).toBeEnabled()
    })

    it("retains same-model retry when the active provider key has no cached discovery list", async () => {
        fixture.keys = [{ provider: "OPENAI", isActive: true, availableModels: null }]
        const onResume = vi.fn()
        render(<ResumeWithModel currentProvider="OPENAI" currentModel="gpt-5" onResume={onResume} />)
        await waitFor(() => expect(fixture.fetch).toHaveBeenCalled())
        const resumeButton = screen.getByRole("button", { name: "Resume from where it stopped" })
        await waitFor(() => expect(resumeButton).toBeEnabled())
        fireEvent.click(resumeButton)
        expect(onResume).toHaveBeenCalledWith(undefined)
    })

    it("guides the user to settings and disables resume when no active provider keys exist", async () => {
        fixture.keys = []
        render(<ResumeWithModel currentProvider="OPENAI" currentModel="gpt-5" onResume={vi.fn()} />)
        await waitFor(() => expect(screen.getByText(/Add an active provider key in Settings/i)).toBeInTheDocument())
        expect(screen.getByRole("button", { name: "Resume from where it stopped" })).toBeDisabled()
        expect(screen.queryByRole("combobox")).not.toBeInTheDocument()
    })

    it("prompts to choose an available model when discovery excludes the previous model", async () => {
        fixture.keys = [{ provider: "OPENAI", isActive: true, availableModels: [{ id: "gpt-5-mini", label: "GPT-5 Mini" }] }]
        render(<ResumeWithModel currentProvider="OPENAI" currentModel="gpt-5" onResume={vi.fn()} />)
        await waitFor(() => expect(screen.getByText("The previous model is unavailable. Choose an available model.")).toBeInTheDocument())
        expect(screen.getByRole("button", { name: "Resume from where it stopped" })).toBeDisabled()
    })
})
