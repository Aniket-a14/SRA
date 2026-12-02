import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { DFDGenerationDialog } from "./dfd-generation-dialog"

const mockGenerateDFD = vi.fn()
const mockToastSuccess = vi.fn()
const mockToastError = vi.fn()

vi.mock("@/lib/auth-context", () => ({
    useAuth: () => ({ token: "test-jwt" }),
}))

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => fetch,
}))

vi.mock("@/lib/default-provider", () => ({
    resolveDefaultProviderSettings: vi.fn(async () => ({ modelProvider: "GEMINI" })),
}))

vi.mock("@/lib/analysis-api", () => ({
    generateDFD: (...args: unknown[]) => mockGenerateDFD(...args),
}))

vi.mock("sonner", () => ({
    toast: {
        success: (...args: unknown[]) => mockToastSuccess(...args),
        error: (...args: unknown[]) => mockToastError(...args),
    },
}))

vi.mock("@/components/mermaid-renderer", () => ({
    MermaidRenderer: ({ chart, title }: { chart: string; title?: string }) => (
        <div data-testid="mermaid-renderer" data-title={title}>
            <pre>{chart}</pre>
        </div>
    ),
}))

describe("DFDGenerationDialog", () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it("passes depth, direction, and focusProcess to generateDFD and allows saving to specification", async () => {
        const generated = {
            renderer: "mermaid",
            levels: [
                {
                    level: 0,
                    title: "Context Diagram (Level 0)",
                    nodes: [
                        { id: "EE1", type: "external_entity", label: "Merchant" },
                        { id: "P0", type: "process", label: "Billing Core" },
                    ],
                    flows: [{ from: "EE1", to: "P0", label: "Invoice" }],
                },
                {
                    level: 1,
                    title: "Level 1",
                    nodes: [
                        { id: "P1", type: "process", label: "Payment Settlement" },
                        { id: "D1", type: "data_store", label: "Ledger" },
                    ],
                    flows: [{ from: "P1", to: "D1", label: "Record" }],
                },
                {
                    level: 2,
                    parentProcessId: "P1",
                    title: "Level 2 (P1)",
                    nodes: [
                        { id: "P1.1", type: "process", label: "Capture Funds" },
                        { id: "D1", type: "data_store", label: "Ledger" },
                    ],
                    flows: [{ from: "P1.1", to: "D1", label: "Entry" }],
                },
            ],
        }
        mockGenerateDFD.mockResolvedValueOnce(generated)
        const onSave = vi.fn().mockResolvedValue(undefined)

        render(
            <DFDGenerationDialog
                projectName="Billing Core"
                description="Handles billing and payouts"
                open
                onOpenChange={vi.fn()}
                canSave
                onSave={onSave}
                trigger={null}
            />
        )

        fireEvent.click(screen.getByRole("button", { name: "L0–L3" }))
        fireEvent.click(screen.getByRole("button", { name: "Top → Bottom (TB)" }))
        fireEvent.change(screen.getByLabelText(/Focus Process/i), {
            target: { value: "Payment Settlement" },
        })
        fireEvent.click(screen.getByRole("button", { name: /Generate Multi-Level DFD/i }))

        await waitFor(() => {
            expect(mockGenerateDFD).toHaveBeenCalledTimes(1)
        })

        expect(mockGenerateDFD.mock.calls[0][1]).toMatchObject({
            projectName: "Billing Core",
            description: "Handles billing and payouts",
            maxLevel: 3,
            direction: "TB",
            focusProcess: "Payment Settlement",
        })

        expect(await screen.findAllByTestId("mermaid-renderer")).toHaveLength(3)

        fireEvent.click(screen.getByRole("button", { name: /Save to Specification/i }))
        await waitFor(() => {
            expect(onSave).toHaveBeenCalledWith(generated)
        })
        expect(screen.getByRole("button", { name: /Saved to Spec/i })).toBeInTheDocument()
    })
})
