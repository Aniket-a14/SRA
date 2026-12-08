import { describe, it, expect } from "vitest";
import { parseXlsxWorkbook } from "@/lib/contracts/xlsx";
import { parseDelimitedTable } from "@/lib/contracts/spreadsheet";
import { parseReqIf } from "@/lib/contracts/reqif";
import {
    exportSrsToExcel,
    exportSrsToCsv,
    exportSrsToReqIf,
    exportSrsToMarkdown,
    exportSrsToLatex,
    exportSrsToTypst,
} from "./index";
import type { AnalysisResult } from "@/types/analysis";

describe("Multi-format Convergence: Excel, CSV/TSV, ReqIF & Custom Tables", () => {
    const sampleCustomDoc = {
        formatId: "pharma-iq",
        formatSpecSnapshot: {
            id: "pharma-iq",
            name: "Pharma IQ Checklist",
            description: "Custom installation qualification template",
            tier: "light" as const,
            category: "IQ" as const,
            coverSubtitle: "Installation Qualification",
            requirementModel: "iso-29148" as const,
            customAttributes: [
                { id: "gampCategory", label: "GAMP Category", type: "enum" as const, enumValues: ["Cat 1", "Cat 4", "Cat 5"] },
            ],
            sections: [
                {
                    id: "overview",
                    number: "1",
                    title: "Overview",
                    kind: "prose" as const,
                },
                {
                    id: "iqReqs",
                    number: "2",
                    title: "IQ Requirements",
                    kind: "feature-list" as const,
                    requirementModel: "iso-29148" as const,
                },
                {
                    id: "iqTable",
                    number: "3",
                    title: "Hardware Verification",
                    kind: "table" as const,
                    columns: [
                        { id: "stepId", label: "Step ID", type: "text" as const, required: true },
                        { id: "result", label: "Result", type: "enum" as const, enumValues: ["Pass", "Fail"] },
                    ],
                },
                {
                    id: "rtmLinks",
                    number: "4",
                    title: "IQ Traceability",
                    kind: "traceability-matrix" as const,
                },
            ],
        },
        projectTitle: "Bioreactor PLC",
        overview: "Cleanroom controller qualification.",
        iqReqs: [
            {
                name: "Controller Firmware",
                description: "Firmware integrity check",
                functionalRequirements: [
                    {
                        id: "IQ-1",
                        description: "=SUM(1,2) controller firmware shall verify SHA-256 on boot.",
                        rationale: "GxP integrity",
                        verificationMethod: "Test",
                        priority: "High",
                        source: "URS-1",
                        customAttributes: { gampCategory: "Cat 4" },
                    },
                ],
            },
        ],
        iqTable: [
            { stepId: "STEP-1", result: "Pass" },
        ],
        rtmLinks: [
            { sourceReqId: "URS-1", targetReqId: "IQ-1", verificationId: "STEP-1", coverageStatus: "Covered", notes: "Verified" },
        ],
    } as unknown as AnalysisResult;

    it("exports multi-sheet .xlsx with Document Control, Requirements, table sheets, RTM, _sra_meta, and formula escaping", async () => {
        const { bytes, filename } = exportSrsToExcel(sampleCustomDoc, "Bioreactor PLC");
        expect(filename).toBe("Bioreactor_PLC_PHARMA-IQ.xlsx");

        const parsed = await parseXlsxWorkbook(bytes);
        const sheetNames = parsed.sheets.map((s) => s.name);
        expect(sheetNames).toEqual([
            "Document Control",
            "Requirements",
            "Hardware Verification",
            "Traceability Matrix",
            "_sra_meta",
        ]);
        const metaSheet = parsed.sheets.find((s) => s.name === "_sra_meta");
        expect(metaSheet?.hidden).toBe(true);
        const reqSheet = parsed.sheets.find((s) => s.name === "Requirements");
        expect(reqSheet?.records[0]["Requirement ID"]).toBe("IQ-1");
        expect(reqSheet?.records[0].Description).toBe("=SUM(1,2) controller firmware shall verify SHA-256 on boot.");
        expect(reqSheet?.records[0]["GAMP Category"]).toBe("Cat 4");
    });

    it("exports RFC-4180 CSV & TSV with formula protection and clean round-trip parsing", () => {
        const csv = exportSrsToCsv(sampleCustomDoc, "Bioreactor PLC");
        expect(csv.filename).toBe("Bioreactor_PLC_PHARMA-IQ.csv");
        expect(csv.text).toContain("'=SUM(1,2)");
        const parsedCsv = parseDelimitedTable(csv.text);
        expect(parsedCsv.records[0]["Requirement ID"]).toBe("IQ-1");

        const tsv = exportSrsToCsv(sampleCustomDoc, "Bioreactor PLC", undefined, { delimiter: "\t" });
        expect(tsv.filename).toBe("Bioreactor_PLC_PHARMA-IQ.tsv");
        const parsedTsv = parseDelimitedTable(tsv.text);
        expect(parsedTsv.records[0]["Requirement ID"]).toBe("IQ-1");
    });

    it("exports ReqIF 1.2 XML and renders table + traceability-matrix across Markdown, LaTeX, and Typst", () => {
        const reqif = exportSrsToReqIf(sampleCustomDoc, "Bioreactor PLC");
        expect(reqif.filename).toBe("Bioreactor_PLC_PHARMA-IQ.reqif");
        const parsed = parseReqIf(reqif.xml);
        expect(parsed.requirements[0].reqId).toBe("IQ-1");
        expect(parsed.requirements[0].attributes["GAMP Category"]).toBe("Cat 4"); // keyed by label, which merge reads back

        const md = exportSrsToMarkdown(sampleCustomDoc, "Bioreactor PLC");
        expect(md.text).toContain("| Step ID | Result |");
        expect(md.text).toContain("| STEP-1 | Pass |");
        expect(md.text).toContain("| URS-1 | IQ-1 | STEP-1 | Covered | Verified |");

        const tex = exportSrsToLatex(sampleCustomDoc, "Bioreactor PLC");
        expect(tex.tex).toContain("\\textbf{Step ID} & \\textbf{Result}");
        expect(tex.tex).toContain("URS-1 & IQ-1 & STEP-1 & Covered & Verified");

        const typ = exportSrsToTypst(sampleCustomDoc, "Bioreactor PLC");
        expect(typ.typ).toContain("[*Step ID*], [*Result*]");
        expect(typ.typ).toContain("[URS-1], [IQ-1], [STEP-1], [Covered], [Verified]");
    });
});
