import {
    Document,
    Packer,
    Paragraph,
    TextRun,
    HeadingLevel,
    AlignmentType,
    TableOfContents,
    Header,
    Footer,
    PageNumber,
} from "docx";
import type { AnalysisResult } from "@/types/analysis";
import { getAcronym } from "@/lib/utils";
import { RequirementCounter, type BuildContext } from "./types";
import { getFormatSpec, type FormatSpec } from "@/lib/formats";
import { buildSpecDoc } from "./specDoc";
import { revisionTable } from "./blocks";

/** Shared editorial document styles — Instrument Serif headings, Instrument Sans body, warm charcoal ink. */
const documentStyles = {
    default: {
        document: { run: { font: "Instrument Sans", size: 22, color: "141311" } },
        heading1: {
            run: { font: "Instrument Serif", size: 34, bold: false, color: "141311" },
            paragraph: { spacing: { before: 320, after: 140 } },
        },
        heading2: {
            run: { font: "Instrument Serif", size: 28, bold: false, color: "141311" },
            paragraph: { spacing: { before: 220, after: 100 } },
        },
        heading3: {
            run: { font: "Instrument Sans", size: 23, bold: true, color: "2A2723" },
            paragraph: { spacing: { before: 160, after: 80 } },
        },
        heading4: {
            run: { font: "Instrument Sans", size: 22, italics: true, color: "6A655D" },
            paragraph: { spacing: { before: 120, after: 60 } },
        },
    },
};

const coverParagraphs = (projectTitle: string, subtitle: string, standardName: string, category?: string): Paragraph[] => [
    new Paragraph({ spacing: { before: 1600 } }),
    new Paragraph({
        spacing: { after: 160 },
        children: [
            new TextRun({
                text: `${category ? `${category.toUpperCase()} SPECIFICATION` : "ENGINEERING SPECIFICATION"}  /  ${standardName.toUpperCase()}`,
                font: "JetBrains Mono",
                size: 18,
                color: "6A655D",
            }),
        ],
    }),
    new Paragraph({
        spacing: { after: 120 },
        children: [new TextRun({ text: projectTitle, font: "Instrument Serif", size: 56, color: "141311" })],
    }),
    new Paragraph({
        spacing: { after: 1000 },
        children: [new TextRun({ text: subtitle, font: "Instrument Sans", size: 26, color: "6A655D" })],
    }),
    new Paragraph({
        spacing: { after: 80 },
        children: [
            new TextRun({ text: "Standard: ", bold: true, font: "Instrument Sans", size: 21, color: "141311" }),
            new TextRun({ text: standardName, font: "Instrument Sans", size: 21, color: "6A655D" }),
        ],
    }),
    new Paragraph({
        spacing: { after: 80 },
        children: [
            new TextRun({ text: "Issue Date: ", bold: true, font: "Instrument Sans", size: 21, color: "141311" }),
            new TextRun({
                text: new Date().toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" }),
                font: "Instrument Sans",
                size: 21,
                color: "6A655D",
            }),
        ],
    }),
];

/**
 * Render an AnalysisResult into an editable Word (.docx) Blob using the chosen SRS format
 * template. Diagrams (`images`) are the captured PNG data URLs keyed by diagram id.
 */
export async function generateSrsDocx(
    data: AnalysisResult,
    title: string,
    formatId: string,
    images: Record<string, string> = {},
): Promise<Blob> {
    const snapshot = (data as unknown as { formatSpecSnapshot?: FormatSpec }).formatSpecSnapshot;
    const spec = getFormatSpec(formatId, snapshot?.id === formatId ? snapshot : undefined);
    const projectTitle = data.introduction?.projectName || data.projectTitle || title || "Project";
    const acronym = getAcronym(projectTitle) || "SRA";

    const ctx: BuildContext = {
        data,
        images,
        projectTitle,
        acronym,
        counters: new RequirementCounter(),
    };

    const body = buildSpecDoc(spec, ctx);

    const headerText = `${spec.coverSubtitle} · ${projectTitle}`;

    const doc = new Document({
        styles: documentStyles,
        sections: [
            // Cover page — no header/footer.
            {
                properties: { page: { margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
                children: coverParagraphs(projectTitle, spec.coverSubtitle, spec.name, spec.category),
            },
            // Body — restart page numbering, add running header + page footer, lead with a ToC.
            {
                properties: {
                    page: { margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 }, pageNumbers: { start: 1 } },
                },
                headers: {
                    default: new Header({
                        children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: headerText, italics: true, size: 18, color: "666666" })] })],
                    }),
                },
                footers: {
                    default: new Footer({
                        children: [new Paragraph({
                            alignment: AlignmentType.CENTER,
                            children: [new TextRun({ text: "Page ", size: 18, color: "666666" }), new TextRun({ children: [PageNumber.CURRENT], size: 18, color: "666666" })],
                        })],
                    }),
                },
                children: [
                    new Paragraph({ heading: HeadingLevel.HEADING_1, spacing: { after: 120 }, children: [new TextRun({ text: "Table of Contents" })] }),
                    new TableOfContents("Table of Contents", { hyperlink: true, headingStyleRange: "1-3" }),
                    new Paragraph({ heading: HeadingLevel.HEADING_1, pageBreakBefore: true, spacing: { after: 120 }, children: [new TextRun({ text: "Revision History" })] }),
                    ...revisionBlocks(data),
                    ...body,
                ],
            },
        ],
    });

    return Packer.toBlob(doc);
}

const revisionBlocks = (data: AnalysisResult) => [revisionTable(data.revisionHistory)];
