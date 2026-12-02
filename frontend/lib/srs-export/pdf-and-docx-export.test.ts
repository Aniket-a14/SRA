import { describe, it, expect, vi, afterEach } from "vitest";
import { exportSrsToPdf, computePdfImageBounds, pngDimensionsFromDataUrl } from "./pdf-export";
import { exportSrsToLatex, escapeLatex } from "./latex-export";
import { generateSrsDocx } from "./generator";
import { coerceText, prose } from "./blocks";
import { ieee830Fixture, iso29148Fixture, volereFixture, agilePrdFixture } from "./__fixtures__/comprehensive-fixture";
import type { AnalysisResult } from "@/types/analysis";
import JSZip from "jszip";

const ONE_PIXEL_PNG =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

describe("LaTeX Unicode escaping & diagram figures", () => {
    it("converts Unicode punctuation and math symbols into pdflatex/tectonic-safe macros", () => {
        const escaped = escapeLatex("Latency — under ≤ 50ms → “fast” & reliable… 10× ± 2°");
        expect(escaped).toContain("---");
        expect(escaped).toContain("\\ensuremath{\\le}");
        expect(escaped).toContain("\\ensuremath{\\rightarrow}");
        expect(escaped).toContain("\\ldots{}");
        expect(escaped).toContain("\\&");
        expect(escaped).not.toContain("—");
        expect(escaped).not.toContain("→");
    });

    it("embeds figure graphics when diagramFiles are supplied", () => {
        const { tex } = exportSrsToLatex(ieee830Fixture, "Payment Gateway", "ieee830", new Date("2026-09-14T00:00:00Z"), {
            diagramFiles: { flowchart: "diagrams/flowchart.png" },
        });
        expect(tex).toContain("\\includegraphics");
        expect(tex).toContain("diagrams/flowchart.png");
    });
});

describe("exportSrsToPdf across all 4 SRS formats", () => {
    const realFetch = globalThis.fetch;
    afterEach(() => {
        globalThis.fetch = realFetch;
        vi.restoreAllMocks();
    });

    it.each([
        ["ieee830", ieee830Fixture, "Payment_Gateway_IEEE830.pdf"],
        ["iso29148", iso29148Fixture, "Fleet_Telemetry_ISO29148.pdf"],
        ["volere", volereFixture, "Volere_Spec_VOLERE.pdf"],
        ["agile-prd", agilePrdFixture, "Agile_Spec_AGILE-PRD.pdf"],
    ] as const)("compiles %s LaTeX to PDF via /analyze/export-pdf", async (formatId, fixture, expectedName) => {
        const title = expectedName.split(`_${formatId.toUpperCase()}`)[0].replace(/_/g, " ");
        let sentBody: { tex?: string; filename?: string; assets?: Record<string, string> } = {};
        const mockAuthFetch = vi.fn(async (_url: string, init?: RequestInit) => {
            sentBody = JSON.parse(String(init?.body || "{}"));
            return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), {
                status: 200,
                headers: { "Content-Type": "application/pdf" },
            });
        });

        const { blob, filename, tex } = await exportSrsToPdf(fixture, title, formatId, {
            token: "jwt-token",
            authFetch: mockAuthFetch,
            images: { flowchart: ONE_PIXEL_PNG },
            generatedAt: new Date("2026-09-14T00:00:00Z"),
        });

        expect(mockAuthFetch).toHaveBeenCalledTimes(1);
        expect(filename).toBe(expectedName);
        expect(blob.type).toBe("application/pdf");
        if (formatId !== "agile-prd") {
            expect(tex).toContain("\\includegraphics");
        }
        expect(sentBody.assets).toEqual({ "diagrams/flowchart.png": ONE_PIXEL_PNG });
    });

    it("surfaces backend compile errors clearly", async () => {
        const mockAuthFetch = vi.fn(async () =>
            new Response(JSON.stringify({ message: "LaTeX compilation failed" }), { status: 422 })
        );
        await expect(
            exportSrsToPdf(ieee830Fixture, "Bad Doc", "ieee830", {
                token: "jwt-token",
                authFetch: mockAuthFetch,
                images: {},
            })
        ).rejects.toThrow(/LaTeX compilation failed/);
    });
});

describe("Word (.docx) resilient coercion on non-string LLM output", () => {
    const malformedAnalysis = {
        projectTitle: "Resilience Check",
        introduction: {
            purpose: { content: "Object-wrapped purpose prose" },
            documentConventions: 42,
            intendedAudience: ["Engineering", { content: "QA" }],
            references: [{ description: "IEEE 830" }, { title: "RFC 9110" }],
        },
        overallDescription: {
            productFunctions: [{ text: "Route dispatch" }],
            userClassesAndCharacteristics: [{ name: "Dispatcher", description: { content: "Assigns routes" } }],
        },
        systemFeatures: [
            {
                name: { content: "Dispatch Engine" },
                description: { content: "Matches drivers to routes" },
                stimulusResponseSequences: [{ content: "Stimulus: Dispatch created Response: Driver notified" }],
                functionalRequirements: [{ id: "FR-1", description: { content: "Shall dispatch within 2s" }, rationale: { content: "SLA" } }],
            },
        ],
        glossary: [{ term: "SLA", definition: { content: "Service Level Agreement" } }],
        revisionHistory: [{ version: 1, date: "2026-01-01", description: { content: "Init" }, author: "SRA" }],
    } as unknown as AnalysisResult;

    it.each(["ieee830", "iso29148", "volere", "agile-prd"])(
        "generates a valid .docx Blob for format %s without throwing on object-shaped fields",
        async (formatId) => {
            const blob = await generateSrsDocx(malformedAnalysis, "Resilience Check", formatId, {});
            expect(blob).toBeInstanceOf(Blob);
            expect(blob.size).toBeGreaterThan(1000);
        }
    );

    it("coerces arrays of object items in prose without dropping descriptions", () => {
        const coerced = coerceText([{ description: "Alpha" }, { description: "Beta" }]);
        expect(coerced).toBe("Alpha\nBeta");
        const blocks = prose([{ description: "Alpha" }, { description: "Beta" }]);
        expect(blocks).toHaveLength(1);
    });

    it("preserves { text } description inside RequirementShell in .docx", async () => {
        const isoWithTextObj = {
            projectTitle: "Crypto Check",
            systemFunctions: [
                {
                    name: "Transport Security",
                    description: "TLS termination",
                    functionalRequirements: [
                        { id: "REQ-9", description: { text: "Encrypt traffic" }, rationale: { summary: "Compliance" } },
                    ],
                },
            ],
        } as unknown as AnalysisResult;

        const blob = await generateSrsDocx(isoWithTextObj, "Crypto Check", "iso29148", {});
        const zip = await JSZip.loadAsync(await blob.arrayBuffer());
        const docXml = await zip.file("word/document.xml")?.async("string");
        expect(docXml).toContain("Encrypt traffic");
        expect(docXml).toContain("Compliance");
    });

    it("aligns additionalDiagrams indices with capture sequence when empty entries precede valid ones", () => {
        const dataWithEmptyDiagram = {
            ...ieee830Fixture,
            appendices: {
                analysisModels: {
                    additionalDiagrams: [
                        { type: "flowchart", title: "Empty Ghost", caption: "Should be skipped", code: "   " },
                        { type: "sequenceDiagram", title: "Real Auth Flow", caption: "Valid sequence", code: "sequenceDiagram\nUser->>API: Login" },
                    ],
                },
            },
        } as unknown as AnalysisResult;

        const { tex } = exportSrsToLatex(dataWithEmptyDiagram, "Diagram Check", "ieee830", new Date("2026-09-14T00:00:00Z"), {
            diagramFiles: { "additional-0": "diagrams/additional-0.png" },
        });
        expect(tex).toContain("\\subsection{Real Auth Flow}");
        expect(tex).toContain("diagrams/additional-0.png");
        expect(tex).not.toContain("Empty Ghost");
    });

    it("clamps PDF diagram bounds so images are neither too large nor too small", () => {
        const tiny = computePdfImageBounds(240, 160);
        expect(tiny.widthIn).toBeGreaterThanOrEqual(3.1);
        expect(tiny.widthIn).toBeLessThanOrEqual(5.9);

        const ultraWide = computePdfImageBounds(3200, 900);
        expect(ultraWide.widthIn).toBeLessThanOrEqual(5.9);
        expect(ultraWide.heightIn).toBeGreaterThanOrEqual(1.6);

        const tall = computePdfImageBounds(600, 1600);
        expect(tall.heightIn).toBeLessThanOrEqual(4.4);
        expect(tall.widthIn).toBeLessThanOrEqual(5.9);

        expect(pngDimensionsFromDataUrl(ONE_PIXEL_PNG)).toEqual({ width: 1, height: 1 });
    });

    it("wraps oversized unbroken glossary terms in LaTeX tables so Tectonic never hits Dimension too large", () => {
        const degenerate = {
            ...ieee830Fixture,
            glossary: [{ term: "ActionItemIdStringMap".repeat(40), definition: "**LongTokenValueWithoutSpaces".repeat(2) + "**" }],
        } as unknown as AnalysisResult;

        const { tex } = exportSrsToLatex(degenerate, "Glossary Check", "ieee830", new Date("2026-09-14T00:00:00Z"));
        expect(tex).toContain("p{0.28\\linewidth}");
        expect(tex).toContain("\\hspace{0pt}");
    });

    it("falls back to compiled DFD Mermaid source in LaTeX and DOCX when captured PNGs are absent and strips comment newlines", async () => {
        const dfdDoc = {
            ...ieee830Fixture,
            appendices: {
                ...ieee830Fixture.appendices,
                analysisModels: {
                    ...ieee830Fixture.appendices?.analysisModels,
                    dataFlowDiagram: {
                        levels: [
                            {
                                level: 0,
                                nodes: [
                                    { id: "EE1", type: "external_entity", label: "User" },
                                    { id: "P0", type: "process", label: "Core" },
                                ],
                                flows: [{ from: "EE1", to: "P0", label: "Pay" }],
                            },
                        ],
                    },
                },
            },
        } as unknown as AnalysisResult;

        const { tex } = exportSrsToLatex(dfdDoc, "Line1\n\\input{/etc/passwd}", "ieee830", new Date("2026-09-14T00:00:00Z"));
        expect(tex).toContain("Data Flow Diagram --- Level 0 (Context)");
        expect(tex).toContain("EE1 -->|\"Pay\"| P0");
        expect(tex).not.toContain("\n\\input{/etc/passwd}");

        const blob = await generateSrsDocx(dfdDoc, "DFD Check", "ieee830");
        const zip = await JSZip.loadAsync(await blob.arrayBuffer());
        const docXml = await zip.file("word/document.xml")?.async("string");
        expect(docXml).toContain("Data Flow Diagram — Level 0 (Context)");
        expect(docXml).toContain("EE1 --&gt;");
    });
});
