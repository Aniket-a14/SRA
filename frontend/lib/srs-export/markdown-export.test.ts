import { describe, it, expect } from "vitest"
import { exportSrsToMarkdown, escapeTableCell } from "./markdown-export"
import type { AnalysisResult } from "@/types/analysis"

describe("exportSrsToMarkdown", () => {
    it("generates markdown with IEEE format headers and requirements", () => {
        const mockAnalysis = {
            projectTitle: "Payment Gateway",
            introduction: {
                purpose: "Provide a secure payment processing infrastructure.",
                documentConventions: "IEEE 830-1998 standard conventions.",
            },
            systemFeatures: [
                {
                    name: "Credit Card Processing",
                    description: "Processes Visa and Mastercard transactions.",
                    functionalRequirements: [
                        "The system shall validate the 16-digit card number using Luhn algorithm.",
                        "The system shall verify CVV with the card issuing network."
                    ]
                }
            ],
            appendices: {
                analysisModels: {
                    flowchartDiagram: "graph TD\n  A[Start] --> B[Process]"
                }
            }
        } as unknown as AnalysisResult

        const { text, filename } = exportSrsToMarkdown(mockAnalysis, "Payment Gateway", "ieee830")

        expect(filename).toBe("Payment_Gateway_IEEE830.md")
        expect(text).toContain("# Payment Gateway")
        expect(text).toContain("## 1. Introduction")
        expect(text).toContain("### 1.1 Purpose")
        expect(text).toContain("Provide a secure payment processing infrastructure.")
        expect(text).toContain("## 4. System Features")
        expect(text).toContain("### 4.1 Credit Card Processing")
        expect(text).toContain("- **FR-1.1:** The system shall validate the 16-digit card number")
        expect(text).toContain("```mermaid\ngraph TD\n  A[Start] --> B[Process]\n```")
    })

    it("exports additionalDiagrams inside markdown diagram blocks", () => {
        const mockAnalysis = {
            projectTitle: "RailPulse",
            formatId: "volere",
            appendices: {
                analysisModels: {
                    flowchartDiagram: { code: "flowchart TD\n  A --> B" },
                    additionalDiagrams: [
                        { type: "stateDiagram-v2", title: "Refund Lifecycle", appliesTo: "Refunds", code: "stateDiagram-v2\n  [*] --> PENDING\n  PENDING --> REFUNDED" }
                    ]
                }
            }
        } as unknown as AnalysisResult

        const { text, filename } = exportSrsToMarkdown(mockAnalysis, "RailPulse", "volere")

        expect(filename).toBe("RailPulse_VOLERE.md")
        expect(text).toContain("### Refund Lifecycle (Refunds)")
        expect(text).toContain("```mermaid\nstateDiagram-v2\n  [*] --> PENDING\n  PENDING --> REFUNDED\n```")
    })
})

describe("escapeTableCell", () => {
    it("escapes pipes and flattens newlines", () => {
        expect(escapeTableCell("a|b\nc")).toBe("a\\|b c")
    })

    it("escapes backslashes first so a trailing backslash cannot break out of its cell", () => {
        expect(escapeTableCell("path\\")).toBe("path\\\\")
        expect(escapeTableCell("x\\|y")).toBe("x\\\\\\|y")
    })

    it("renders empty values as nothing", () => {
        expect(escapeTableCell(null)).toBe("")
        expect(escapeTableCell(undefined)).toBe("")
    })
})
