import { describe, it, expect } from "vitest"
import { exportSrsToMarkdown } from "./markdown-export"
import { exportSrsToTypst } from "./typst-export"
import { exportSrsToLatex } from "./latex-export"
import { generateSrsDocx } from "./generator"
import { normalizeDfdLevels, type DFDInput } from "../dfd-mermaid"
import type { AnalysisResult } from "@/types/analysis"

const dynamicDoc = {
    projectTitle: "Orbital Telemetry",
    introduction: { purpose: "Monitor satellite links." },
    appendices: {
        analysisModels: {
            dataFlowDiagram: {
                caption: "Telemetry Data Flows",
                levels: [
                    {
                        level: 0,
                        title: "Context Diagram (Level 0)",
                        nodes: [
                            { id: "EE1", type: "external_entity", label: "Ground Station" },
                            { id: "P0", type: "process", label: "Telemetry Core" },
                        ],
                        flows: [{ from: "EE1", to: "P0", label: "Downlink Packet" }],
                    },
                    {
                        level: 1,
                        title: "Level 1 Decomposition",
                        nodes: [
                            { id: "P1", type: "process", label: "Decode Frame" },
                            { id: "D1", type: "data_store", label: "Packet Archive" },
                        ],
                        flows: [{ from: "P1", to: "D1", label: "Persist Telemetry" }],
                    },
                ],
            },
            additionalDiagrams: [
                {
                    type: "C4Context",
                    title: "Ground Control Context",
                    appliesTo: "ARCH-01",
                    rationale: "Best expresses external transceiver boundary",
                    code: 'C4Context\n  Person(op, "Flight Operator")\n  System(core, "Orbital Telemetry")\n  Rel(op, core, "Monitors")',
                    caption: "High-level C4 system boundary",
                },
                {
                    type: "stateDiagram-v2",
                    title: "Link Acquisition State",
                    appliesTo: "REQ-04",
                    code: "stateDiagram-v2\n  [*] --> Standby\n  Standby --> Locked: Lock Signal",
                    caption: "Transceiver state lifecycle",
                },
            ],
        },
        tbdList: [],
    },
} as unknown as AnalysisResult

describe("Dynamic Mermaid 12 & DFD Export Pipeline", () => {
    it("exports DFDs and dynamic additionalDiagrams with type & caption across Markdown, Typst, LaTeX, and DOCX", async () => {
        const md = exportSrsToMarkdown(dynamicDoc, "Orbital Telemetry", "ieee830").text
        expect(md).toContain("Data Flow Diagram — Level 0 (Context)")
        expect(md).toContain("Ground Control Context (ARCH-01)")
        expect(md).toContain("**Type:** C4 Context")
        expect(md).toContain("stateDiagram-v2")

        const typ = exportSrsToTypst(dynamicDoc, "Orbital Telemetry", "ieee830").typ
        expect(typ).toContain("== Data Flow Diagram --- Level 0 (Context)")
        expect(typ).toContain("== Ground Control Context (ARCH-01)")
        expect(typ).toContain('#raw("C4Context')
        expect(typ).toContain('#raw("stateDiagram-v2')

        const tex = exportSrsToLatex(dynamicDoc, "Orbital Telemetry", "ieee830").tex
        expect(tex).toContain("Ground Control Context")
        expect(tex).toContain("C4Context")

        const docxBlob = await generateSrsDocx(dynamicDoc, "Orbital Telemetry", "ieee830", {})
        expect(docxBlob.size).toBeGreaterThan(1000)
    })

    it("compiles Level 1 <= 8 nodes as LR with editorial palette and preserves custom mermaidCode", () => {
        const normalized = normalizeDfdLevels(dynamicDoc.appendices.analysisModels.dataFlowDiagram as DFDInput | string)
        expect(normalized[1].direction).toBe("LR")
        expect(normalized[1].mermaidCode).toContain("flowchart LR")
        expect(normalized[1].mermaidCode).toContain("stroke:#1f1e1b")

        const withCustom = normalizeDfdLevels({
            levels: [
                {
                    level: 1,
                    nodes: [
                        { id: "P1", type: "process", label: "Decode" },
                        { id: "D1", type: "data_store", label: "Store" },
                    ],
                    flows: [{ from: "P1", to: "D1", label: "Save" }],
                    mermaidCode: "flowchart LR\n  P1([Custom Decode]) --> D1[(Custom DB)]",
                },
            ],
        })
        expect(withCustom[0].mermaidCode).toContain("Custom Decode")
    })
})
