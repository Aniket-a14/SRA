import { describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import type { SuiteDetail } from "@/components/suites/types";
import {
    buildSuiteExportLineage,
    exportCombinedSuiteDossierTex,
    exportSuiteAllPdfsZip,
} from "./suite-pdf-export";

const ONE_PIXEL_PNG_DATA_URL =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function sampleSuite(): SuiteDetail {
    return {
        id: "suite-urs-frs-dsw",
        name: "Bioreactor Telemetry Suite",
        description: "End-to-end URS, FRS, and DSW specifications for automated telemetry monitoring.",
        slots: [
            { slotKey: "urs", label: "User Requirements (URS)", category: "URS", formatId: "urs", status: "COMPLETED", analysisId: "doc-urs", analysisTitle: "Telemetry URS", version: 2 },
            { slotKey: "frs", label: "Functional Spec (FRS)", category: "FRS", formatId: "frs", status: "COMPLETED", analysisId: "doc-frs", analysisTitle: "Telemetry FRS", version: 1, upstreamSlots: ["urs"] },
            { slotKey: "dsw", label: "Design Workbook (DSW)", category: "DS", formatId: "dsw", status: "COMPLETED", analysisId: "doc-dsw", analysisTitle: "Telemetry DSW", version: 1, upstreamSlots: ["frs"] },
        ],
        documents: [
            {
                id: "doc-urs",
                title: "Telemetry URS",
                suiteSlotKey: "urs",
                documentCategory: "URS",
                version: 2,
                createdAt: "2026-06-01T10:00:00Z",
                resultJson: {
                    formatId: "urs",
                    projectTitle: "Telemetry URS",
                    overview: { purpose: "Define operator monitoring obligations.", scope: "Cleanroom sensors", regulatoryContext: ["21 CFR Part 11"] },
                    userNeeds: [
                        { id: "URS-1", description: "Capture tamper-evident sensor logs every 5 seconds.", customAttributes: { priority: "Must" } },
                    ],
                },
            },
            {
                id: "doc-frs",
                title: "Telemetry FRS",
                suiteSlotKey: "frs",
                documentCategory: "FRS",
                version: 1,
                createdAt: "2026-06-01T11:00:00Z",
                resultJson: {
                    formatId: "frs",
                    projectTitle: "Telemetry FRS",
                    overview: { purpose: "Specify automated telemetry services.", systemContext: "Ingest & store sensor data." },
                    functionalModules: [
                        {
                            name: "Ingestion Engine",
                            description: "Handles continuous stream persistence",
                            functionalRequirements: [
                                { id: "FRS-1", sourceId: "URS-1", description: "The ingestion service shall hash-chain sensor packets in UTC." },
                            ],
                        },
                    ],
                    appendices: {
                        analysisModels: {
                            flowchartDiagram: { code: "flowchart TD\nA-->B", caption: "FRS Flow" },
                        },
                    },
                },
            },
            {
                id: "doc-dsw",
                title: "Telemetry DSW",
                suiteSlotKey: "dsw",
                documentCategory: "DS",
                version: 1,
                createdAt: "2026-06-01T12:00:00Z",
                resultJson: {
                    formatId: "dsw",
                    projectTitle: "Telemetry DSW",
                    workbookControl: { purpose: "Hardware & schema design spec.", architectureDrivers: "Event-driven partition tables" },
                    componentDesign: [
                        { id: "DSW-1", sourceId: "FRS-1", description: "PostgreSQL partitioned telemetry table with SHA-256 chain index." },
                    ],
                },
            },
        ],
        traces: [
            {
                id: "tr-1",
                upstreamAnalysisId: "doc-urs",
                upstreamReqId: "URS-1",
                downstreamAnalysisId: "doc-frs",
                downstreamReqId: "FRS-1",
                relationType: "DERIVES",
                isSuspect: false,
            },
            {
                id: "tr-2",
                upstreamAnalysisId: "doc-frs",
                upstreamReqId: "FRS-1",
                downstreamAnalysisId: "doc-dsw",
                downstreamReqId: "DSW-1",
                relationType: "DESIGNED_BY",
                isSuspect: true,
            },
        ],
        suspectCount: 1,
    };
}

describe("suite-pdf-export", () => {
    it("buildSuiteExportLineage filters traces to the requested document while preserving full suite roster", () => {
        const suite = sampleSuite();
        const lineage = buildSuiteExportLineage(suite, "urs", "doc-urs");
        expect(lineage.suiteName).toBe("Bioreactor Telemetry Suite");
        expect(lineage.slotKey).toBe("urs");
        expect(lineage.connectedDocs).toHaveLength(3);
        expect(lineage.traces).toEqual([
            { upstreamReqId: "URS-1", downstreamReqId: "FRS-1", relationType: "DERIVES" },
        ]);
    });

    it("exportCombinedSuiteDossierTex emits hyperlinked Master RTM, unique targets, and prefix-isolated assets", () => {
        const suite = sampleSuite();
        const { tex, filename, assets } = exportCombinedSuiteDossierTex(suite, {
            organizationName: "Acme Pharma",
            confidentialityLabel: "GXP VALIDATED",
            imagesBySlot: {
                urs: { flowchart: ONE_PIXEL_PNG_DATA_URL },
                frs: { flowchart: ONE_PIXEL_PNG_DATA_URL },
            },
        });

        expect(filename).toBe("bioreactor-telemetry-suite-master-dossier.tex");
        expect(tex).toContain("Master Cross-Document Traceability Matrix");
        expect(tex).toContain("\\hyperlink{URS-1}{\\texttt{URS-1}}");
        expect(tex).toContain("\\hyperlink{FRS-1}{\\texttt{FRS-1}}");
        expect(tex).toContain("\\hypertarget{URS-1}{}");
        expect(tex).toContain("\\hypertarget{FRS-1}{}");
        expect(tex).toContain("\\hypertarget{DSW-1}{}");
        expect(tex).toContain("Part 1: User Requirements (URS)");
        expect(tex).toContain("Part 2: Functional Spec (FRS)");
        expect(tex).toContain("Part 3: Design Workbook (DSW)");
        expect(tex).not.toContain("Prepared with Smart Requirements Analyzer");
        // Both slots keep isolated asset keys so one never overwrites the other
        expect(assets["diagrams/urs_flowchart.png"]).toBe(ONE_PIXEL_PNG_DATA_URL);
        expect(assets["diagrams/frs_flowchart.png"]).toBe(ONE_PIXEL_PNG_DATA_URL);
        expect(tex).toContain("diagrams/frs_flowchart.png");
    });

    it("exportSuiteAllPdfsZip bundles synchronized individual PDFs, LaTeX sources, Cross_Doc_RTM.xlsx, and manifest", async () => {
        const suite = sampleSuite();
        const fakeFetch = vi.fn(async (_url, init) => {
            const body = JSON.parse(String(init?.body || "{}"));
            expect(body.tex).toContain("CONNECTED SUITE DOCUMENTS");
            return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]), {
                status: 200,
                headers: { "Content-Type": "application/pdf" },
            });
        });

        const { blob, filename, fileCount } = await exportSuiteAllPdfsZip(suite, {
            token: "tok-1",
            authFetch: fakeFetch,
            organizationName: "Acme Pharma",
            imagesBySlot: { urs: {}, frs: {}, dsw: {} },
        });

        expect(filename).toBe("bioreactor-telemetry-suite-all-pdfs.zip");
        expect(fileCount).toBe(3);
        expect(fakeFetch).toHaveBeenCalledTimes(3);

        const ab = await blob.arrayBuffer();
        const loaded = await JSZip.loadAsync(ab);
        const names = Object.keys(loaded.files);
        expect(names.some((n) => n.startsWith("pdfs/01_URS_") && n.endsWith(".pdf"))).toBe(true);
        expect(names.some((n) => n.startsWith("pdfs/02_FRS_") && n.endsWith(".pdf"))).toBe(true);
        expect(names.some((n) => n.startsWith("pdfs/03_DSW_") && n.endsWith(".pdf"))).toBe(true);
        expect(names).toContain("Cross_Doc_RTM.xlsx");
        expect(names).toContain("suite-manifest.json");

        const manifestRaw = await loaded.file("suite-manifest.json")!.async("string");
        const manifest = JSON.parse(manifestRaw);
        expect(manifest.documents).toHaveLength(3);
        expect(manifest.traces).toHaveLength(2);
    });
});
