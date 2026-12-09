import {
    Paragraph,
    TextRun,
    HeadingLevel,
    Table,
    TableRow,
    TableCell,
    WidthType,
    AlignmentType,
    ImageRun,
    BorderStyle,
} from "docx";
import type { AnalysisResult, Requirement, GlossaryItem, RevisionHistoryItem, UserCharacteristic } from "@/types/analysis";
import type { DocBlock, RequirementCounter } from "./types";
import { toStr } from "./section-walker";
import { resolveAnalysisModels } from "../mermaid-config";

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

export const coerceText = (value: unknown): string => {
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (Array.isArray(value)) {
        return value.map((item) => coerceText(item)).filter(Boolean).join("\n");
    }
    const viaWalker = toStr(value);
    if (viaWalker) return viaWalker;
    if (value && typeof value === "object") {
        const obj = value as Record<string, unknown>;
        for (const key of ["description", "text", "summary", "title", "name", "value"]) {
            if (typeof obj[key] === "string" && obj[key]) return obj[key] as string;
        }
        try {
            return JSON.stringify(value);
        } catch {
            return "";
        }
    }
    return "";
};

const clean = (text?: unknown): string => coerceText(text).replace(/\s+/g, " ").trim();

/** Strip leading bullets/numbering and any pre-existing requirement ID prefix. */
export const normalizeItem = (text: unknown): string => {
    let out = clean(text);
    out = out.replace(/^\s*(?:[-•\d.)]+\s*|\*(?!\*)\s*)/, "");
    out = out.replace(/^[A-Z]+-[A-Z]+-\d+\s*:?\s*/, "");
    return out.trim();
};

/** Parse bold, italic, and inline code markdown spans into docx TextRuns. */
export const richRuns = (text: unknown, opts: { size?: number } = {}): TextRun[] => {
    const size = opts.size;
    const parts = clean(text).split(/(\*\*.*?\*\*|`[^`]+`|\*[^*]+\*)/g).filter(Boolean);
    if (parts.length === 0) return [new TextRun({ text: "", size })];
    return parts.map((part) => {
        if (part.startsWith("**") && part.endsWith("**")) {
            return new TextRun({ text: part.slice(2, -2), bold: true, size });
        }
        if (part.startsWith("`") && part.endsWith("`")) {
            return new TextRun({ text: part.slice(1, -1), font: "JetBrains Mono", size: size ? Math.max(16, size - 2) : 20, color: "2A2723" });
        }
        if (part.startsWith("*") && part.endsWith("*")) {
            return new TextRun({ text: part.slice(1, -1), italics: true, size });
        }
        return new TextRun({ text: part, size });
    });
};

// ---------------------------------------------------------------------------
// Structural blocks
// ---------------------------------------------------------------------------

const HEADING_LEVELS = [
    HeadingLevel.HEADING_1,
    HeadingLevel.HEADING_2,
    HeadingLevel.HEADING_3,
    HeadingLevel.HEADING_4,
];

export const heading = (numberOrTitle: string, title?: string, level = 1, pageBreak = false): Paragraph => {
    const text = title ? `${numberOrTitle}  ${title}` : numberOrTitle;
    return new Paragraph({
        heading: HEADING_LEVELS[Math.min(level, HEADING_LEVELS.length) - 1],
        pageBreakBefore: pageBreak,
        spacing: { before: level === 1 ? 260 : 180, after: 120 },
        children: [new TextRun({ text })],
    });
};

export const paragraph = (text?: unknown): Paragraph =>
    new Paragraph({ spacing: { after: 160, line: 276 }, alignment: AlignmentType.JUSTIFIED, children: richRuns(text) });

/** Simple prose paragraph, or a graceful placeholder when the field is empty. */
export const prose = (text?: unknown): Paragraph[] => {
    const c = clean(text);
    if (!c) return [new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: "Not specified.", italics: true, color: "808080" })] })];
    return [paragraph(c)];
};

export const bulletList = (items?: unknown[]): Paragraph[] => {
    const list = Array.isArray(items) ? items : [];
    const normalized = list
        .map((item) => {
            const raw = item && typeof item === "object" && "description" in item
                ? (item as Requirement).description
                : item;
            return normalizeItem(clean(raw));
        })
        .filter(Boolean);
    if (normalized.length === 0) {
        return [new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: "None specified.", italics: true, color: "808080" })] })];
    }
    return normalized.map((text) => new Paragraph({
        bullet: { level: 0 },
        spacing: { after: 80 },
        children: richRuns(text),
    }));
};

const CATEGORY_PREFIX: Record<string, string> = {
    functional: "FR",
    performance: "PR",
    safety: "SR",
    security: "SE",
    quality: "QA",
    business: "BR",
    other: "OR",
};

/** Numbered "ACRONYM-FR-1: The system shall…" requirement list with bold IDs. */
export const requirementList = (
    items: (string | Requirement)[] | undefined,
    category: keyof typeof CATEGORY_PREFIX,
    acronym: string,
    counters: RequirementCounter,
): Paragraph[] => {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) {
        return [new Paragraph({ spacing: { after: 120 }, children: [new TextRun({ text: "None specified.", italics: true, color: "808080" })] })];
    }
    const prefix = CATEGORY_PREFIX[category];
    return list.map((item) => {
        const raw = item && typeof item === "object" && "description" in item ? item.description : item;
        const text = normalizeItem(clean(raw));
        const n = counters.next(category);
        const id = `${acronym}-${prefix}-${n}`;
        return new Paragraph({
            spacing: { after: 100 },
            indent: { left: 360 },
            children: [new TextRun({ text: `${id}: `, bold: true }), ...richRuns(text)],
        });
    });
};

/** Stimulus/Response sequences with the two keywords bolded. */
export const stimulusResponseList = (items?: unknown[]): Paragraph[] => {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) return [];
    const out: Paragraph[] = [];
    for (const raw of list) {
        const text = clean(raw);
        if (!text) continue;
        const m = text.match(/Stimulus:(.*?)Response:(.*)/i);
        if (m) {
            out.push(new Paragraph({
                spacing: { after: 40 }, indent: { left: 360 },
                children: [new TextRun({ text: "Stimulus: ", bold: true }), ...richRuns(m[1].trim())],
            }));
            out.push(new Paragraph({
                spacing: { after: 120 }, indent: { left: 360 },
                children: [new TextRun({ text: "Response: ", bold: true }), ...richRuns(m[2].trim())],
            }));
        } else {
            out.push(new Paragraph({ bullet: { level: 0 }, spacing: { after: 80 }, children: richRuns(text) }));
        }
    }
    return out;
};

export const userClasses = (list?: UserCharacteristic[]): Paragraph[] => {
    const items = Array.isArray(list) ? list : [];
    if (items.length === 0) return prose("");
    const out: Paragraph[] = [];
    for (const uc of items) {
        const record = (uc && typeof uc === "object" ? uc : {}) as unknown as Record<string, unknown>;
        const title = clean(record.userClass ?? record.name ?? "User Class");
        const desc = clean(record.characteristics ?? record.description ?? record);
        out.push(new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: title, bold: true })] }));
        out.push(new Paragraph({ spacing: { after: 120 }, indent: { left: 360 }, children: richRuns(desc) }));
    }
    return out;
};

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

const cell = (children: Paragraph[], opts: { header?: boolean; width?: number } = {}): TableCell =>
    new TableCell({
        width: opts.width ? { size: opts.width, type: WidthType.PERCENTAGE } : undefined,
        shading: opts.header ? { fill: "F5F3EE" } : undefined,
        margins: { top: 90, bottom: 90, left: 120, right: 120 },
        children,
    });

const textCell = (text: string, opts: { header?: boolean; width?: number } = {}): TableCell =>
    cell([new Paragraph({ children: [new TextRun({ text: clean(text), bold: opts.header, size: 20, color: opts.header ? "141311" : "2A2723" })] })], opts);

const EDITORIAL_TABLE_BORDERS = {
    top: { style: BorderStyle.SINGLE, size: 6, color: "2A2723" },
    bottom: { style: BorderStyle.SINGLE, size: 6, color: "2A2723" },
    left: { style: BorderStyle.NONE, size: 0, color: "auto" },
    right: { style: BorderStyle.NONE, size: 0, color: "auto" },
    insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: "DCD7CC" },
    insideVertical: { style: BorderStyle.NONE, size: 0, color: "auto" },
};

export const genericTable = (head: string[], rows: string[][], widths?: number[]): Table =>
    new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: EDITORIAL_TABLE_BORDERS,
        rows: [
            new TableRow({
                tableHeader: true,
                children: head.map((h, i) => textCell(h, { header: true, width: widths?.[i] })),
            }),
            ...rows.map((r) => new TableRow({ children: r.map((c, i) => textCell(c, { width: widths?.[i] })) })),
        ],
    });

export const glossaryTable = (glossary?: GlossaryItem[]): DocBlock => {
    const items = Array.isArray(glossary) ? glossary : [];
    if (items.length === 0) {
        return new Paragraph({ children: [new TextRun({ text: "No glossary terms defined.", italics: true, color: "808080" })] });
    }
    const sorted = [...items].sort((a, b) => clean(a?.term).localeCompare(clean(b?.term)));
    return genericTable(["Term", "Definition"], sorted.map((g) => {
        const rec = (g && typeof g === "object" ? g : {}) as unknown as Record<string, unknown>;
        return [clean(rec.term ?? rec.name), clean(rec.definition ?? rec.description)];
    }), [30, 70]);
};

export const revisionTable = (history?: RevisionHistoryItem[]): Table => {
    const items = Array.isArray(history) ? history : [];
    const rows = items.length > 0
        ? items.map((r) => [clean(r?.version), clean(r?.date), clean(r?.description), clean(r?.author)])
        : [["1.0", new Date().toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" }), "Initial specification baseline", "Engineering Baseline"]];
    return genericTable(["Version", "Date", "Description", "Author"], rows, [15, 20, 45, 20]);
};

// ---------------------------------------------------------------------------
// Figures (diagram images)
// ---------------------------------------------------------------------------

/** Read intrinsic pixel dimensions from a PNG's IHDR chunk (bytes 16-23, big-endian). */
const pngDimensions = (bytes: Uint8Array): { width: number; height: number } | null => {
    if (bytes.length < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return null;
    const readU32 = (o: number) => (bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3];
    const width = readU32(16) >>> 0;
    const height = readU32(20) >>> 0;
    if (!width || !height) return null;
    return { width, height };
};

const dataUrlToUint8 = (dataUrl: string): Uint8Array | null => {
    try {
        const base64 = dataUrl.split(",")[1];
        if (!base64) return null;
        const bin = atob(base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
    } catch {
        return null;
    }
};

/** Embed a captured PNG diagram as a centered figure with a numbered caption. */
export const figure = (
    images: Record<string, string>,
    key: string,
    figureLabel: string,
    caption: string,
    fallbackCode?: string,
): DocBlock[] => {
    const dataUrl = images[key];
    const bytes = dataUrl ? dataUrlToUint8(dataUrl) : null;

    if (bytes) {
        // Balance diagram placement inside Word's ~624px printable column width:
        // keep diagrams readable (at least minW when aspect permits) while bounding
        // tall/wide diagrams so figure captions stay on the same page.
        const minW = 280;
        const maxW = 550;
        const maxH = 420;
        const intrinsic = pngDimensions(bytes);
        let width = 480;
        let height = Math.round(width * 0.62);
        if (intrinsic) {
            const ratio = intrinsic.height / intrinsic.width;
            // All exported diagram captures run at 2x scale (>= 624px wide); halve 2x captures so
            // physical size in Word matches the intended layout rather than stretching edge-to-edge.
            const preferredW = intrinsic.width >= 600 ? Math.round(intrinsic.width / 2) : intrinsic.width;
            width = Math.max(minW, Math.min(maxW, preferredW));
            height = Math.round(width * ratio);
            if (height > maxH) {
                height = maxH;
                width = Math.round(height / ratio);
            }
        }
        return [
            new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 120, after: 60 },
                children: [new ImageRun({ type: "png", data: bytes, transformation: { width, height } })],
            }),
            new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 160 },
                children: [new TextRun({ text: `${figureLabel}: ${caption}`, italics: true, size: 20 })],
            }),
        ];
    }

    // Fallback: render the raw Mermaid source in a monospaced block so nothing is lost.
    const blocks: DocBlock[] = [];
    if (fallbackCode) {
        blocks.push(new Paragraph({
            spacing: { after: 60 },
            shading: { fill: "FAF8F4" },
            children: [new TextRun({ text: fallbackCode, font: "JetBrains Mono", size: 16, color: "141311" })],
        }));
    }
    blocks.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 160 },
        children: [new TextRun({ text: `${figureLabel}: ${caption}`, italics: true, size: 20 })],
    }));
    return blocks;
};

// ---------------------------------------------------------------------------
// Diagram extraction helpers (canonical + AI-selected dynamic set)
// ---------------------------------------------------------------------------

export const diagramCode = (d: unknown): string => {
    if (!d) return "";
    if (typeof d === "string") return d;
    if (typeof d === "object" && d !== null && "code" in d) return String((d as { code?: string }).code || "");
    return "";
};

export const diagramCaption = (d: unknown, fallback: string): string => {
    if (d && typeof d === "object" && "caption" in d) {
        const c = (d as { caption?: string }).caption;
        if (c) return c;
    }
    return fallback;
};

export interface DynamicDiagram {
    type: string;
    title: string;
    appliesTo?: string;
    code: string;
    caption?: string;
}

export const getAdditionalDiagrams = (data: AnalysisResult): DynamicDiagram[] => {
    const models = resolveAnalysisModels(data) as { additionalDiagrams?: DynamicDiagram[] } | undefined;
    const list = models?.additionalDiagrams;
    if (!Array.isArray(list)) return [];
    return list.filter((d) => d && typeof d.code === "string" && d.code.trim().length > 0);
};
