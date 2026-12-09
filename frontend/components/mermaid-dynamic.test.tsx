import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import * as React from "react"
import * as Y from "yjs"
import { hydrateYDocFromResultJson, yDocToResultJson } from "@/lib/contracts/collab"
import { AppendicesTab } from "@/components/analysis/tabs/appendices-tab"
import { MermaidRenderer } from "@/components/mermaid-renderer"
import { getMermaidThemeConfig, MERMAID_DIAGRAM_CATALOG } from "@/lib/mermaid-theme"
import type { AnalysisResult } from "@/types/analysis"

const { mockInitialize, mockParse, mockRender, mockAuthFetch } = vi.hoisted(() => ({
    mockInitialize: vi.fn(),
    mockParse: vi.fn().mockResolvedValue(undefined),
    mockRender: vi.fn().mockResolvedValue({
        svg: '<svg viewBox="0 0 400 2400" xmlns="http://www.w3.org/2000/svg"><rect width="400" height="2400"/></svg>',
    }),
    mockAuthFetch: vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: {} }) }),
}))

vi.mock("mermaid", () => ({
    default: {
        initialize: mockInitialize,
        parse: mockParse,
        render: mockRender,
    },
}))

vi.mock("@/lib/auth-context", () => ({
    useAuth: () => ({ token: "test-token", user: { id: "u1" } }),
}))

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mockAuthFetch,
}))

vi.mock("@/components/analysis/dfd-diagram-section", () => ({
    DFDDiagramSection: () => <div data-testid="dfd-section">DFD Viewer</div>,
}))

vi.mock("@/components/diagram-editor", () => ({
    DiagramEditor: ({
        title,
        diagramType,
        syntaxExplanation,
        caption,
        initialCode,
        onSave,
        onDelete,
    }: {
        title: string
        diagramType?: string
        syntaxExplanation?: string
        caption?: string
        initialCode: string
        onSave: (code: string, opts?: { inPlace?: boolean }) => Promise<void>
        onDelete?: () => Promise<void>
    }) => (
        <div data-testid={`diagram-card-${title}`}>
            <span data-testid="diagram-type">{diagramType}</span>
            <span data-testid="diagram-explanation">{syntaxExplanation || ""}</span>
            <span data-testid="diagram-caption">{caption || ""}</span>
            <span data-testid="diagram-code">{initialCode}</span>
            <button type="button" onClick={() => onSave(`${initialCode}\n%% edited`, { inPlace: true })}>
                Save {title}
            </button>
            {onDelete && (
                <button type="button" onClick={() => onDelete()}>
                    Delete {title}
                </button>
            )}
        </div>
    ),
}))

describe("Editorial Mermaid Theme, Viewport Bounds & Dynamic Appendices Studio", () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it("provides all 20 Mermaid 12 diagram types and SRA warm editorial theme tokens", () => {
        expect(MERMAID_DIAGRAM_CATALOG.length).toBeGreaterThanOrEqual(20)
        expect(MERMAID_DIAGRAM_CATALOG.map((d) => d.type)).toEqual(
            expect.arrayContaining(["C4Context", "C4Container", "gitGraph", "pie", "requirementDiagram", "stateDiagram-v2"])
        )

        const light = getMermaidThemeConfig({ dark: false, isExport: false })
        expect(light.theme).toBe("base")
        const vars = light.themeVariables as Record<string, string>
        expect(vars.primaryColor).toBe("#f3f1ec")
        expect(vars.primaryBorderColor).toBe("#1f1e1b")
    })

    it("renders MermaidRenderer with bounded max-h viewport, editorial theme, and fullscreen expand control", async () => {
        render(
            <MermaidRenderer
                chart={"flowchart TD\n  A[Start] --> B[End]"}
                title="Tall Flow"
                variant="card"
            />
        )

        await waitFor(() => {
            expect(mockInitialize).toHaveBeenCalled()
            expect(mockRender).toHaveBeenCalled()
        })

        const initArgs = mockInitialize.mock.calls[0][0]
        expect(initArgs.theme).toBe("base")
        expect(await screen.findByRole("button", { name: /Expand diagram/i })).toBeInTheDocument()
        expect(screen.getByRole("button", { name: /Download PNG/i })).toBeInTheDocument()

        // Light mode viewport never relies on Tailwind OS dark:bg-[#191815] override
        expect(document.querySelector(".dark\\:bg-\\[\\#191815\\]")).toBeNull()

        // Opening Expand dialog renders SVG immediately inside Radix DialogPortal host
        fireEvent.click(screen.getByRole("button", { name: /Expand diagram/i }))
        const host = await screen.findByTestId("expanded-svg-host")
        await waitFor(() => {
            expect(host.querySelector("svg")).not.toBeNull()
        })
    })

    it("syncs AppendicesTab additions/edits into Yjs collabDoc, preserves diagram objects, and passes distinct syntaxExplanation", async () => {
        const fixture = {
            formatId: "ieee830",
            projectTitle: "Fleet Sync",
            appendices: {
                analysisModels: {
                    flowchartDiagram: {
                        syntaxExplanation: "Canonical workflow notes",
                        code: "flowchart LR\n  A --> B",
                        caption: "Primary flow",
                    },
                    additionalDiagrams: [
                        {
                            type: "C4Context",
                            title: "Platform Boundary",
                            appliesTo: "FR-1",
                            rationale: "Highlights external actors",
                            syntaxExplanation: "C4 boundary diagram syntax notes",
                            code: 'C4Context\n  Person(u, "User")',
                            caption: "C4 boundary caption",
                        },
                    ],
                },
                tbdList: [],
            },
        } as unknown as AnalysisResult

        const yDoc = hydrateYDocFromResultJson(new Y.Doc(), fixture as unknown as Record<string, unknown>, "ieee830")
        const onFlushCollab = vi.fn().mockResolvedValue({ contentRevision: 2 })

        render(
            <AppendicesTab
                appendices={fixture.appendices}
                glossary={[]}
                analysisId="a-1"
                srsContent="{}"
                canEdit={true}
                collabDoc={yDoc}
                onFlushCollab={onFlushCollab}
            />
        )

        // Verifies the syntaxExplanation vs caption mixup bug stays fixed
        const addCard = await screen.findByTestId("diagram-card-Platform Boundary")
        expect(addCard).toHaveTextContent("C4 boundary diagram syntax notes")
        expect(addCard).toHaveTextContent("C4 boundary caption")

        // Saving canonical diagram updates Yjs collabDoc without clobbering caption/syntaxExplanation object
        fireEvent.click(await screen.findByRole("button", { name: "Save Flowchart" }))
        await waitFor(() => {
            expect(onFlushCollab).toHaveBeenCalledTimes(1)
        })
        expect(mockAuthFetch).not.toHaveBeenCalled()

        const roundTripped = yDocToResultJson(yDoc, fixture as unknown as Record<string, unknown>, "ieee830")
        const savedFlow = (roundTripped.appendices as AnalysisResult["appendices"]).analysisModels.flowchartDiagram
        expect(typeof savedFlow).toBe("object")
        expect((savedFlow as { caption?: string }).caption).toBe("Primary flow")
        expect((savedFlow as { code?: string }).code).toContain("%% edited")

        // Adding a new dynamic diagram (e.g. gitGraph) persists via collabDoc
        fireEvent.change(screen.getByLabelText("Select Mermaid diagram type"), { target: { value: "gitGraph" } })
        fireEvent.change(screen.getByLabelText("New diagram title"), { target: { value: "Release Branching" } })
        fireEvent.click(screen.getByRole("button", { name: /Add Diagram/i }))
        await waitFor(() => {
            expect(onFlushCollab).toHaveBeenCalledTimes(2)
        })
        const afterAdd = yDocToResultJson(yDoc, fixture as unknown as Record<string, unknown>, "ieee830")
        const list = (afterAdd.appendices as AnalysisResult["appendices"]).analysisModels.additionalDiagrams || []
        expect(list.some((d) => d.type === "gitGraph" && d.title === "Release Branching")).toBe(true)
    })
})
