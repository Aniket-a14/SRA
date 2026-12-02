import fs from "node:fs"
import path from "node:path"
import { render, screen, fireEvent } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import DFDViewer, { type DFDInput } from "./DFDViewer"

vi.mock("@/components/mermaid-renderer", () => ({
    MermaidRenderer: ({ chart, title, isExport }: { chart: string; title?: string; isExport?: boolean }) => (
        <div data-testid="mermaid-renderer" data-export={String(Boolean(isExport))} data-title={title}>
            <pre>{chart}</pre>
        </div>
    ),
}))

const sampleDfd: DFDInput = {
    levels: [
        {
            level: 0,
            title: "Context Diagram (Level 0)",
            nodes: [
                { id: "EE1", type: "external_entity", label: "Customer" },
                { id: "P0", type: "process", label: "Commerce Platform" },
            ],
            flows: [{ from: "EE1", to: "P0", label: "Order" }],
        },
        {
            level: 1,
            title: "Process Decomposition (Level 1)",
            nodes: [
                { id: "P1", type: "process", label: "Checkout" },
                { id: "D1", type: "data_store", label: "Orders" },
            ],
            flows: [{ from: "P1", to: "D1", label: "Write" }],
        },
        {
            level: 2,
            parentProcessId: "P1",
            title: "Sub-Process Decomposition (P1)",
            nodes: [
                { id: "P1.1", type: "process", label: "Charge Card" },
                { id: "D1", type: "data_store", label: "Payments" },
            ],
            flows: [{ from: "P1.1", to: "D1", label: "Receipt" }],
        },
    ],
}

describe("DFDViewer (Mermaid multi-level)", () => {
    it("does not import @xyflow/react", () => {
        const src = fs.readFileSync(path.join(__dirname, "DFDViewer.tsx"), "utf8")
        expect(src).not.toContain("@xyflow/react")
    })

    it("renders all levels by default and switches between individual Level 0, 1, 2 tabs", () => {
        render(<DFDViewer data={sampleDfd} />)

        expect(screen.getAllByTestId("mermaid-renderer")).toHaveLength(3)
        expect(screen.getByText("All Levels (3)")).toBeInTheDocument()
        expect(screen.getByRole("button", { name: /Level 2 \(P1\)/i })).toBeInTheDocument()

        fireEvent.click(screen.getByRole("button", { name: /Level 2 \(P1\)/i }))
        const rendered = screen.getAllByTestId("mermaid-renderer")
        expect(rendered).toHaveLength(1)
        expect(rendered[0].textContent).toContain('P1_1(["P1.1: Charge Card"]):::processNode')
    })

    it("recompiles flowchart direction when switching between LR and TB", () => {
        render(<DFDViewer data={sampleDfd} />)

        fireEvent.click(screen.getByRole("button", { name: /^Level 0$/i }))
        expect(screen.getByTestId("mermaid-renderer").textContent).toContain("flowchart LR")

        fireEvent.click(screen.getByRole("button", { name: "TB" }))
        expect(screen.getByTestId("mermaid-renderer").textContent).toContain("flowchart TB")
    })

    it("renders clean static Mermaid blocks in export mode", () => {
        render(<DFDViewer data={sampleDfd} isExport />)

        const rendered = screen.getAllByTestId("mermaid-renderer")
        expect(rendered).toHaveLength(3)
        rendered.forEach((node) => {
            expect(node.getAttribute("data-export")).toBe("true")
        })
    })
})
