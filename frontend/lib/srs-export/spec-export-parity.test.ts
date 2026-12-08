import { describe, expect, it } from "vitest";
import type { AnalysisResult } from "@/types/analysis";
import { resolveFormatSpec } from "@/lib/formats";
import { parseXlsxWorkbook } from "@/lib/contracts/xlsx";
import { parseDelimitedTable } from "@/lib/contracts/spreadsheet";
import { parseReqIf } from "@/lib/contracts/reqif";
import { mergeSheetRecords, reqIfToRecords, ROW_KEY_HEADER } from "@/lib/contracts/sheet";
import { exportSrsToMarkdown } from "./markdown-export";
import { exportSrsToLatex } from "./latex-export";
import { exportSrsToTypst } from "./typst-export";
import { exportSrsToExcel } from "./excel-export";
import { exportSrsToCsv } from "./csv-export";
import { exportSrsToReqIf } from "./reqif-export";

const asResult = (doc: Record<string, unknown>) => doc as unknown as AnalysisResult;

const URS = asResult({
    formatId: "urs",
    projectTitle: "Cleanroom",
    userNeeds: [
        { id: "URS-1", description: "Operators shall see room pressure.", rationale: "Safety", priority: "High" },
        { id: "URS-2", requirement: "Alarms shall be acknowledged." },
        "URS-3: Records shall be retained for ten years.",
    ],
    acceptanceCriteria: [
        { scenarioId: "AC-1", upstreamReqId: "URS-1", scenario: "Drop pressure", expectedResult: "Alarm sounds", criticality: "High" },
    ],
});

const DS = asResult({
    formatId: "ds",
    projectTitle: "Cleanroom",
    designComponents: [{ id: "DS-1", description: "A PLC samples pressure every second." }],
    dataDictionary: [{ entity: "Reading", field: "pascal", dataType: "float", constraints: "not null", retentionPolicy: "10y" }],
    securityControls: [],
    traceability: [{ sourceReqId: "FRS-1", targetReqId: "DS-1", verificationId: "TC-9", coverageStatus: "Pending", notes: "draft" }],
});

const CUSTOM = asResult({
    formatId: "acme-spec",
    projectTitle: "Custom",
    formatSpecSnapshot: {
        id: "acme-spec",
        name: "Acme Spec",
        description: "d",
        tier: "light",
        coverSubtitle: "Acme",
        requirementModel: "iso-29148",
        sections: [{ id: "acmeNeeds", number: "1", title: "Acme Needs", kind: "requirement-group", idPrefix: "AC" }],
    },
    acmeNeeds: [{ description: "Widgets shall be blue." }],
});

const IQ = asResult({
    formatId: "iq",
    projectTitle: "Skid IQ",
    hardwareSoftwareInventory: [{ component: "PLC", expectedVersion: "4.1", actualVersion: "", status: "Pending" }],
    testScripts: [
        { testId: "IQ-1", upstreamReqId: "DS-1", action: "Check supply voltage", expectedResult: "24V", passFail: "Pending", evidenceRef: "" },
    ],
    discrepancyLog: [],
});

const textExports = (doc: AnalysisResult) => ({
    markdown: exportSrsToMarkdown(doc, "T").text,
    latex: exportSrsToLatex(doc, "T").tex,
    typst: exportSrsToTypst(doc, "T").typ,
});

describe("document exporters render every section kind", () => {
    it.each(["markdown", "latex", "typst"] as const)("%s keeps URS requirement-group items", (kind) => {
        const out = textExports(URS)[kind];
        expect(out).toContain("URS-1");
        expect(out).toContain("Operators shall see room pressure.");
        expect(out).toContain("Alarms shall be acknowledged.");
        expect(out).toContain("Records shall be retained for ten years.");
        expect(out).toContain("Drop pressure");
    });

    it.each(["markdown", "latex", "typst"] as const)("%s keeps DS components, tables and the matrix", (kind) => {
        const out = textExports(DS)[kind];
        expect(out).toContain("A PLC samples pressure every second.");
        expect(out).toContain("Reading");
        expect(out).toContain("TC-9");
    });

    it.each(["markdown", "latex", "typst"] as const)("%s keeps custom-template requirements", (kind) => {
        expect(textExports(CUSTOM)[kind]).toContain("Widgets shall be blue.");
    });

    it("breaks long LaTeX tables across pages and wraps every column", () => {
        const { latex } = textExports(IQ);
        expect(latex).toContain("\\usepackage{longtable}");
        expect(latex).toContain("\\begin{longtable}");
        expect(latex).toContain("Check supply voltage");
        expect(latex).not.toMatch(/\\begin\{tabularx\}\{\\linewidth\}\{@\{\} l /);
    });
});

const reparse = async (bytes: Uint8Array) => (await parseXlsxWorkbook(bytes)).sheets;

describe("spreadsheet exporters share the merge contract", () => {
    it("CSV of a table-only document carries the rows, not just a header", () => {
        const { records } = parseDelimitedTable(exportSrsToCsv(IQ, "Skid IQ").text);
        expect(records.length).toBe(2);
        expect(JSON.stringify(records)).toContain("Check supply voltage");
        const merged = mergeSheetRecords(IQ, resolveFormatSpec(IQ as never), { rows: records });
        expect([merged.added, merged.modified]).toEqual([[], []]);
    });

    it("ReqIF of a table-only document carries the rows and merges as a no-op", () => {
        const parsed = parseReqIf(exportSrsToReqIf(IQ, "Skid IQ").xml);
        expect(JSON.stringify(parsed.requirements)).toContain("Check supply voltage");
        const merged = mergeSheetRecords(IQ, resolveFormatSpec(IQ as never), { rows: reqIfToRecords(parsed) });
        expect([merged.added, merged.modified]).toEqual([[], []]);
    });

    it.each([["URS", URS], ["DS", DS], ["IQ", IQ]] as const)("%s workbook has row keys, web tabs, and merges as a no-op", async (_n, doc) => {
        const sheets = await reparse(exportSrsToExcel(doc, "T").bytes);
        const names = sheets.map((s) => s.name);
        expect(names).toContain("Document Control");
        expect(names).toContain("Requirements");
        expect(names).toContain("_sra_meta");
        const spec = resolveFormatSpec(doc as never);
        for (const section of spec.sections.filter((s) => s.kind === "table")) {
            const sheet = sheets.find((s) => s.name === section.title.slice(0, 31));
            expect(sheet?.headers, section.title).toContain(ROW_KEY_HEADER);
        }
        const requirements = sheets.find((s) => s.name === "Requirements")!;
        const merged = mergeSheetRecords(doc, spec, {
            rows: requirements.records,
            tables: sheets.filter((s) => s !== requirements && !s.hidden),
        });
        expect([merged.added, merged.modified]).toEqual([[], []]);
    });
});
