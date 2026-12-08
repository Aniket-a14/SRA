import type { AnalysisResult } from "@/types/analysis";
import { userStoryParts } from "@/lib/contracts/requirements";
import { resolveFormatId, resolveFormatSpec } from "@/lib/formats";
import type { FormatSection, FormatField, FormatSpec } from "@/lib/formats/types";
import {
    walkSection,
    toStr,
    getDiagramCode,
    collectDfdExportEntries,
    sanitizeCommentLine,
    type AnyData,
    type NormalizedRequirement,
    type SectionRenderer,
} from "./section-walker";

const LATEX_SPECIAL_MAP: Record<string, string> = {
    "\\": "\\textbackslash{}",
    "&": "\\&",
    "%": "\\%",
    "$": "\\$",
    "#": "\\#",
    "_": "\\_",
    "{": "\\{",
    "}": "\\}",
    "~": "\\textasciitilde{}",
    "^": "\\textasciicircum{}",
};

const UNICODE_ASCII_REPLACEMENTS: Array<[RegExp, string]> = [
    [/\r\n?/g, "\n"],
    [/\u00A0/g, " "],
    [/[\u2018\u2019\u201A\u2032]/g, "'"],
    [/[\u201C\u201D\u201E\u2033]/g, '"'],
    [/\u2014/g, "---"],
    [/\u2013/g, "--"],
    [/\u2212/g, "-"],
];

const UNICODE_LATEX_MAP: Record<string, string> = {
    "\u2026": "\\ldots{}",
    "\u2022": "\\textbullet{}",
    "\u2192": "\\ensuremath{\\rightarrow}",
    "\u2190": "\\ensuremath{\\leftarrow}",
    "\u2194": "\\ensuremath{\\leftrightarrow}",
    "\u2264": "\\ensuremath{\\le}",
    "\u2265": "\\ensuremath{\\ge}",
    "\u2260": "\\ensuremath{\\neq}",
    "\u00D7": "\\ensuremath{\\times}",
    "\u00B1": "\\ensuremath{\\pm}",
    "\u00B0": "\\ensuremath{^\\circ}",
};

const UNICODE_LISTING_REPLACEMENTS: Array<[RegExp, string]> = [
    [/\r\n?/g, "\n"],
    [/\u00A0/g, " "],
    [/[\u2018\u2019\u201A\u2032]/g, "'"],
    [/[\u201C\u201D\u201E\u2033]/g, '"'],
    [/\u2014/g, "--"],
    [/[\u2013\u2212]/g, "-"],
    [/\u2026/g, "..."],
    [/\u2022/g, "*"],
    [/\u2192/g, "->"],
    [/\u2190/g, "<-"],
    [/\u2194/g, "<->"],
    [/\u2264/g, "<="],
    [/\u2265/g, ">="],
    [/\u2260/g, "!="],
    [/\u00D7/g, "x"],
    [/\u00B1/g, "+/-"],
    [/\u00B0/g, "deg"],
];

export function escapeLatex(text: string): string {
    if (!text) return "";
    let out = String(text);
    for (const [pattern, replacement] of UNICODE_ASCII_REPLACEMENTS) {
        out = out.replace(pattern, replacement);
    }
    out = out.replace(/[\\&%$#_{}~^]/g, (match) => LATEX_SPECIAL_MAP[match] || match);
    out = out.replace(/[\u2026\u2022\u2192\u2190\u2194\u2264\u2265\u2260\u00D7\u00B1\u00B0]/g, (match) => UNICODE_LATEX_MAP[match] || match);
    return out;
}

function sanitizeListingCode(code: string): string {
    let out = code;
    for (const [pattern, replacement] of UNICODE_LISTING_REPLACEMENTS) {
        out = out.replace(pattern, replacement);
    }
    // Strip remaining non-ASCII chars inside listings so pdflatex/Overleaf never aborts on UTF-8 symbols.
    return out.replace(/[^\x09\x0A\x20-\x7E]/g, " ");
}

const safeField = (v: unknown): string => {
    if (typeof v === "string") return v;
    if (typeof v === "number" || typeof v === "boolean") return String(v);
    return toStr(v);
};

export function formatLatexText(text: string): string {
    if (!text) return "";
    const clean = toStr(text);
    const parts = clean.split(/(\*\*.*?\*\*|`.*?`)/g).filter(Boolean);
    return parts
        .map((part) => {
            if (part.startsWith("**") && part.endsWith("**")) {
                return `\\textbf{${escapeLatex(part.slice(2, -2))}}`;
            }
            if (part.startsWith("`") && part.endsWith("`")) {
                return `\\texttt{${escapeLatex(part.slice(1, -1))}}`;
            }
            return escapeLatex(part);
        })
        .join("");
}

const wrapLongRawTokens = (text: string, chunkLen = 24): string[] => {
    // Split raw string into pieces so each >chunkLen unbroken non-space run gets a LaTeX \hspace{0pt} break opportunity.
    const parts: string[] = [];
    for (const seg of text.split(/(\s+)/)) {
        if (!seg || /^\s+$/.test(seg) || seg.length <= chunkLen) {
            parts.push(seg);
        } else {
            for (let i = 0; i < seg.length; i += chunkLen) {
                parts.push(seg.slice(i, i + chunkLen));
                if (i + chunkLen < seg.length) parts.push("\x00");
            }
        }
    }
    return parts;
};

const needsFixedFirstCol = (labels: string[]): boolean =>
    labels.some((l) => l.length > 32);

function escapeTableCell(raw: string): string {
    if (!raw) return "";
    return wrapLongRawTokens(String(raw))
        .map((p) => (p === "\x00" ? "\\hspace{0pt}" : escapeLatex(p)))
        .join("");
}

function formatTableCell(raw: string): string {
    const clean = toStr(raw);
    if (!clean) return "";
    const parts = clean.split(/(\*\*.*?\*\*|`.*?`)/g).filter(Boolean);
    return parts
        .map((part) => {
            if (part.startsWith("**") && part.endsWith("**")) {
                return `\\textbf{${escapeTableCell(part.slice(2, -2))}}`;
            }
            if (part.startsWith("`") && part.endsWith("`")) {
                return `\\texttt{${escapeTableCell(part.slice(1, -1))}}`;
            }
            return escapeTableCell(part);
        })
        .join("");
}

const EMPTY_NOTE = "\\textit{None specified.}\\par\\vspace{4pt}";

/**
 * Data tables (test scripts, inventories, the matrix) must wrap and break across pages:
 * `l` columns run long cells off the right edge and `tabularx` cannot split, so a long
 * protocol silently lost everything past the first page. The `{}` before each row stops a
 * cell starting with "[" being read as the optional argument of the previous "\\\\".
 */
function longTable(headers: string[], rows: string[][]): string[] {
    const column = `>{\\raggedright\\arraybackslash}p{\\dimexpr\\linewidth/${headers.length}-2\\tabcolsep\\relax}`;
    return [
        `\\begin{longtable}{@{} ${headers.map(() => column).join(" ")} @{}}`,
        "\\toprule",
        `${headers.map((h) => `\\textbf{${escapeLatex(h)}}`).join(" & ")} \\\\`,
        "\\midrule",
        "\\endhead",
        "\\bottomrule",
        "\\endfoot",
        ...rows.map((cells) => `{}${cells.map(formatTableCell).join(" & ")} \\\\`),
        "\\end{longtable}",
        "",
    ];
}

/**
 * Extract genuine executive purpose prose across any SRS format without falling back
 * to synthetic filler when the field is an object or omitted.
 */
function extractCoverSummary(data: AnyData): string {
    const intro = data.introduction as AnyData | undefined;
    const purpose = data.purpose as AnyData | undefined;
    const overview = data.overview as AnyData | undefined;
    const candidates = [
        intro?.purpose,
        intro?.scope,
        purpose?.businessProblem,
        overview?.vision,
        typeof data.purpose === "string" ? data.purpose : "",
    ];
    for (const candidate of candidates) {
        const text = toStr(candidate).trim();
        if (text) return text;
    }
    return "";
}

export interface DiagramBoxDimensions {
    widthIn: number;
    heightIn: number;
}

class LatexRenderer implements SectionRenderer {
    private appendixStarted = false;
    private inShellListField = false;
    private emittedItemInField = false;

    constructor(
        private readonly acronym: string,
        private readonly diagramFiles: Record<string, string> = {},
        private readonly diagramDimensions: Record<string, DiagramBoxDimensions> = {},
    ) {}

    sectionHeading(section: FormatSection): string[] {
        const out: string[] = [];
        if (section.appendix && !this.appendixStarted) {
            this.appendixStarted = true;
            out.push("\\clearpage", "\\appendix");
        }
        out.push(`\\section{${escapeLatex(section.title)}}`);
        return out;
    }

    fieldHeading(_section: FormatSection, field: FormatField): string[] {
        this.inShellListField = field.kind === "shell-list";
        this.emittedItemInField = false;
        return [`\\subsection{${escapeLatex(field.label)}}`];
    }

    emptyNote(): string[] {
        return [EMPTY_NOTE];
    }

    prose(text: string): string[] {
        return [formatLatexText(text), ""];
    }

    fieldProse(text: string): string[] {
        return text ? this.prose(text) : [EMPTY_NOTE, ""];
    }

    list(items: string[]): string[] {
        return ["\\begin{enumerate}[leftmargin=*]", ...items.map((item) => `    \\item ${formatLatexText(item)}`), "\\end{enumerate}", ""];
    }

    fieldList(items: string[]): string[] {
        return ["\\begin{itemize}[leftmargin=*]", ...items.map((item) => `    \\item ${formatLatexText(item)}`), "\\end{itemize}", ""];
    }

    userClassesField(items: AnyData[]): string[] {
        if (items.length === 0) return this.emptyNote();
        return this.userClassesTable("Class / Role", items);
    }

    userClassesSection(items: AnyData[]): string[] {
        if (items.length === 0) return [];
        return this.userClassesTable("User Class", items);
    }

    private twoColTable(leftHeader: string, rightHeader: string, rows: Array<[string, string]>): string[] {
        const colSpec = needsFixedFirstCol(rows.map(([left]) => left))
            ? "{>{\\raggedright\\arraybackslash}p{0.28\\linewidth} X}"
            : "{l X}";
        return [
            "\\begin{table}[h!]",
            "\\centering",
            `\\begin{tabularx}{\\linewidth}${colSpec}`,
            "\\toprule",
            `\\textbf{${leftHeader}} & \\textbf{${rightHeader}} \\\\`,
            "\\midrule",
            ...rows.map(([left, right]) => `\\textbf{${escapeTableCell(left)}} & ${formatTableCell(right)} \\\\`),
            "\\bottomrule",
            "\\end{tabularx}",
            "\\end{table}",
            "",
        ];
    }

    private userClassesTable(headerLabel: string, items: AnyData[]): string[] {
        return this.twoColTable(
            headerLabel,
            "Characteristics \\& Responsibilities",
            items.map((u) => [safeField(u.userClass || u.name) || "User", safeField(u.characteristics || u.description)]),
        );
    }

    private fallbackId(req: NormalizedRequirement): string {
        return `${this.acronym}-${req.bareFallbackId}`;
    }

    requirementItem(req: NormalizedRequirement, label: string, context: "group" | "feature"): string[] {
        this.emittedItemInField = true;
        const lines: string[] = [];
        const id = req.explicitId || this.fallbackId(req);
        // For feature items without a shell, use "Functional Requirement"; for group shell-list
        // sections (e.g. Volere NFR subsections), use "Requirement" so the subsection title is
        // not repeated verbatim on every box.
        const title = context === "feature"
            ? (req.shell ? label : "Functional Requirement")
            : "Requirement";

        lines.push(`\\begin{requirementbox}{${escapeLatex(id)}}{${escapeLatex(title)}}`);
        lines.push(formatLatexText(req.shell ? req.shell.description : req.plainText));
        if (req.shell) {
            const shell = req.shell;
            if (shell.rationale || shell.fitCriterion || shell.verificationMethod || shell.source) {
                lines.push("\\begin{itemize}[leftmargin=*,itemsep=2pt,topsep=4pt]");
                if (shell.rationale) lines.push(`    \\item \\textbf{Rationale:} ${formatLatexText(shell.rationale)}`);
                if (shell.fitCriterion) lines.push(`    \\item \\textbf{Fit Criterion:} ${formatLatexText(shell.fitCriterion)}`);
                if (shell.verificationMethod) lines.push(`    \\item \\textbf{Verification:} ${formatLatexText(shell.verificationMethod)}`);
                if (shell.source) lines.push(`    \\item \\textbf{Source:} ${formatLatexText(shell.source)}`);
                lines.push("\\end{itemize}");
            }
        }
        lines.push("\\end{requirementbox}");
        lines.push("");
        return lines;
    }

    afterRequirementList(): string[] {
        const shouldEmitEmpty = this.inShellListField && !this.emittedItemInField;
        this.inShellListField = false;
        return shouldEmitEmpty ? [EMPTY_NOTE, ""] : [];
    }

    featureHeading(_section: FormatSection, featureIndex: number, name: string): string[] {
        return [`\\subsection{${escapeLatex(name || `Feature ${featureIndex + 1}`)}}`];
    }

    srsHeading(): string[] {
        return ["\\subsubsection*{Stimulus-Response Sequences}"];
    }

    srsList(items: unknown[]): string[] {
        // formatLatexText takes the RAW item, matching the pre-refactor call exactly — its
        // internal toStr() silently returns "" for a non-string/array/`{content}` item,
        // which is the original (if surprising) behavior for a malformed item here.
        return [
            "\\begin{enumerate}[leftmargin=*]",
            ...items.map((item) => `    \\item ${formatLatexText(item as string)}`),
            "\\end{enumerate}",
            "",
        ];
    }

    featureReqsHeading(): string[] {
        return ["\\subsubsection*{Requirements Specifications}"];
    }

    noFeaturesNote(): string[] {
        return ["\\textit{No features specified.}\\par\\vspace{6pt}"];
    }

    stakeholdersTable(items: AnyData[]): string[] {
        if (items.length === 0) return [];
        return this.twoColTable(
            "Stakeholder Role",
            "Core Interest \\& Success Measure",
            items.map((s) => [safeField(s.role), safeField(s.interest)]),
        );
    }

    personaBlock(persona: AnyData): string[] {
        const lines: string[] = [`\\begin{specbox}{Persona: ${escapeLatex(safeField(persona.name) || "User Persona")}}`];
        const profile = safeField(persona.description).trim();
        const hasGoals = Array.isArray(persona.goals) && persona.goals.length > 0;
        if (!profile && !hasGoals) {
            lines.push("\\textit{No persona details specified.}");
        } else {
            if (profile) {
                lines.push(`\\textbf{Profile:} ${formatLatexText(profile)}${hasGoals ? "\\par\\vspace{4pt}" : ""}`);
            }
            if (hasGoals) {
                lines.push("\\textbf{Primary Goals:}");
                lines.push("\\begin{itemize}[leftmargin=*,itemsep=1pt,topsep=2pt]");
                (persona.goals as unknown[]).forEach((g) => lines.push(`    \\item ${formatLatexText(safeField(g))}`));
                lines.push("\\end{itemize}");
            }
        }
        lines.push("\\end{specbox}", "");
        return lines;
    }

    userStoryBlock(story: AnyData, index: number): string[] {
        const parts = userStoryParts(story);
        const role = escapeLatex(safeField(parts.role) || "User");
        const action = formatLatexText(safeField(parts.action));
        const benefit = formatLatexText(safeField(parts.benefit)).trim();
        const statement = benefit
            ? `\\textbf{As a} ${role}, \\textbf{I want} ${action}, \\textbf{so that} ${benefit}.`
            : `\\textbf{As a} ${role}, \\textbf{I want} ${action}.`;

        const lines: string[] = [
            `\\begin{requirementbox}{US-${index + 1}}{User Story --- ${role}}`,
            statement,
        ];
        if (Array.isArray(story.acceptanceCriteria) && story.acceptanceCriteria.length > 0) {
            lines.push("\\par\\vspace{4pt}");
            lines.push("\\textbf{Acceptance Criteria:}");
            lines.push("\\begin{itemize}[leftmargin=*,itemsep=1pt,topsep=2pt]");
            story.acceptanceCriteria.forEach((ac) => lines.push(`    \\item ${formatLatexText(safeField(ac))}`));
            lines.push("\\end{itemize}");
        }
        lines.push("\\end{requirementbox}", "");
        return lines;
    }

    issuesList(items: AnyData[]): string[] {
        if (items.length === 0) return this.emptyNote();
        const lines: string[] = [];
        items.forEach((it) => {
            lines.push(`\\begin{specbox}{Issue: ${escapeLatex(safeField(it.issue))}}`);
            const impact = safeField(it.impact).trim();
            const mitigation = safeField(it.mitigation).trim();
            if (!impact && !mitigation) {
                lines.push("\\textit{Details pending.}");
            } else {
                if (impact) lines.push(`\\textbf{Impact:} ${formatLatexText(impact)}${mitigation ? "\\par\\vspace{3pt}" : ""}`);
                if (mitigation) lines.push(`\\textbf{Mitigation:} ${formatLatexText(mitigation)}`);
            }
            lines.push("\\end{specbox}", "");
        });
        return lines;
    }

    glossaryTable(items: AnyData[]): string[] {
        if (items.length === 0) return [];
        return this.twoColTable(
            "Term / Acronym",
            "Formal Definition",
            items.map((item) => [safeField(item.term || item.name), safeField(item.definition || item.description)]),
        );
    }

    diagramsBlock(models: AnyData | undefined): string[] {
        if (!models) return [];
        const lines: string[] = [];
        const pushDiagram = (key: string, title: string, caption: string, code: string) => {
            const imgPath = this.diagramFiles[key];
            if (imgPath) {
                const dims = this.diagramDimensions[key];
                const sizeSpec = dims
                    ? `width=${dims.widthIn.toFixed(2)}in,height=${dims.heightIn.toFixed(2)}in,keepaspectratio`
                    : "width=0.88\\linewidth,height=0.42\\textheight,keepaspectratio";
                lines.push(
                    `\\subsection{${escapeLatex(title)}}`,
                    "\\begin{figure}[H]",
                    "\\centering",
                    `\\includegraphics[${sizeSpec}]{${imgPath}}`,
                    `\\caption{${escapeLatex(caption)}}`,
                    "\\end{figure}",
                    ""
                );
                return;
            }
            if (!code) return;
            lines.push(
                `\\subsection{${escapeLatex(title)}}`,
                `\\begin{lstlisting}[language={},caption={${escapeLatex(caption)}}]`,
                sanitizeListingCode(code.trim()),
                "\\end{lstlisting}",
                ""
            );
        };
        pushDiagram("flowchart", "System Architecture Flowchart", "Flowchart Model (Mermaid Source)", getDiagramCode(models.flowchartDiagram));
        pushDiagram("sequence", "Transaction Sequence Diagram", "Sequence Model (Mermaid Source)", getDiagramCode(models.sequenceDiagram));
        const dfdEntries = collectDfdExportEntries(models.dataFlowDiagram, Object.keys(this.diagramFiles));
        for (const entry of dfdEntries) {
            const headingTitle =
                entry.level === 0
                    ? "Data Flow Diagram --- Level 0 (Context)"
                    : `Data Flow Diagram --- Level ${entry.level}`;
            pushDiagram(entry.key, headingTitle, entry.caption, entry.mermaidCode);
        }
        pushDiagram("entityRelationship", "Entity Relationship Diagram", "Entity Relationship Model (Mermaid Source)", getDiagramCode(models.entityRelationshipDiagram));

        const additional = (Array.isArray(models.additionalDiagrams) ? (models.additionalDiagrams as AnyData[]) : [])
            .filter((d) => d && typeof d === "object" && getDiagramCode(d).trim().length > 0);
        additional.forEach((d, idx) => {
            const title = safeField(d.title) || `Additional Model ${idx + 1}`;
            const caption = safeField(d.caption) || title;
            const code = getDiagramCode(d);
            pushDiagram(`additional-${idx}`, title, caption, code);
        });
        return lines;
    }

    tableBlock(section: FormatSection, rows: AnyData[]): string[] {
        if (rows.length === 0) return this.emptyNote();
        const cols = Array.isArray(section.columns) && section.columns.length > 0
            ? section.columns.map((c) => ({ id: c.id, label: c.label }))
            : Object.keys(rows[0] || {}).filter((k) => k !== "id" && k !== "sortKey" && k !== "deleted").map((k) => ({ id: k, label: k }));
        if (cols.length === 0) return this.emptyNote();
        return longTable(
            cols.map((c) => c.label),
            rows.map((row) => cols.map((c) => safeField(row[c.id]))),
        );
    }

    traceabilityMatrixBlock(_section: FormatSection, rows: AnyData[]): string[] {
        if (rows.length === 0) return this.emptyNote();
        return longTable(
            ["Source ID", "Target ID", "Verification", "Status", "Notes"],
            rows.map((r) => [r.sourceReqId, r.targetReqId, r.verificationId, r.coverageStatus, r.notes].map(safeField)),
        );
    }
}

export interface LatexExportOptions {
    diagramFiles?: Record<string, string>;
    diagramDimensions?: Record<string, DiagramBoxDimensions>;
}

/**
 * Generates an exhaustive, production-grade LaTeX specification document (.tex) tailored for ANY format.
 */
export function exportSrsToLatex(
    data: AnalysisResult,
    title: string,
    formatId?: string,
    generatedAt: Date = new Date(),
    options: LatexExportOptions = {},
): { tex: string; filename: string } {
    const resolvedId = formatId || resolveFormatId(data);
    const snapshot = (data as unknown as { formatSpecSnapshot?: FormatSpec }).formatSpecSnapshot;
    const spec = resolveFormatSpec({ formatId: resolvedId, formatSpecSnapshot: snapshot?.id === resolvedId ? snapshot : undefined });
    const safeTitle = (title || data.projectTitle || "SRS").trim();
    const acronym = safeTitle.split(/\s+/).map(w => w[0]).join("").toUpperCase() || "SRA";
    const anyData = data as unknown as AnyData;
    const renderer = new LatexRenderer(acronym, options.diagramFiles, options.diagramDimensions);

    const lines: string[] = [];

    // Preamble
    lines.push("% ==========================================================================");
    lines.push(`% ${sanitizeCommentLine(spec.coverSubtitle)}: ${sanitizeCommentLine(safeTitle)}`);
    lines.push(`% Specification Standard: ${sanitizeCommentLine(spec.name)} (${sanitizeCommentLine(spec.id.toUpperCase())})`);
    lines.push(`% Generated with SRA (Smart Requirements Analyzer)`);
    lines.push(`% Date: ${generatedAt.toISOString().slice(0, 10)}`);
    lines.push("% ==========================================================================");
    lines.push("\\documentclass[11pt,a4paper]{article}");
    lines.push("\\usepackage[utf8]{inputenc}");
    lines.push("\\usepackage[T1]{fontenc}");
    lines.push("\\usepackage{lmodern}");
    lines.push("\\usepackage[margin=1in,headheight=15pt,footskip=30pt]{geometry}");
    lines.push("\\usepackage{booktabs}");
    lines.push("\\usepackage{tabularx}");
    lines.push("\\usepackage{graphicx}");
    lines.push("\\usepackage{float}");
    lines.push("\\usepackage{tcolorbox}");
    lines.push("\\usepackage{fancyhdr}");
    lines.push("\\usepackage{xcolor}");
    lines.push("\\usepackage{enumitem}");
    lines.push("\\usepackage{microtype}");
    lines.push("\\usepackage{listings}");
    lines.push("\\usepackage{parskip}");
    lines.push("\\usepackage{lastpage}");
    lines.push("\\usepackage[hidelinks,plainpages=false,pdfpagelabels]{hyperref}");
    lines.push("");

    // Neutral Monochrome Print Palette (zero decorative color clutter)
    lines.push("% Neutral Monochrome Specification Palette");
    lines.push("\\definecolor{specink}{HTML}{111111}");
    lines.push("\\definecolor{specmuted}{HTML}{555555}");
    lines.push("\\definecolor{specborder}{HTML}{CCCCCC}");
    lines.push("\\definecolor{specbg}{HTML}{F7F7F7}");
    lines.push("");

    // Clean Specification Containers (breakable across pages, crisp hairline rules)
    lines.push("\\tcbuselibrary{breakable}");
    lines.push("\\newtcolorbox{requirementbox}[2]{");
    lines.push("    breakable,");
    lines.push("    colback=specbg,");
    lines.push("    colframe=specborder,");
    lines.push("    colbacktitle=white,");
    lines.push("    coltitle=specink,");
    lines.push("    fonttitle=\\bfseries\\sffamily\\small,");
    lines.push("    title={\\texttt{#1} \\quad #2},");
    lines.push("    boxrule=0.5pt,");
    lines.push("    leftrule=2pt,");
    lines.push("    arc=0pt,");
    lines.push("    top=7pt,");
    lines.push("    bottom=7pt,");
    lines.push("    left=9pt,");
    lines.push("    right=9pt,");
    lines.push("    before skip=8pt,");
    lines.push("    after skip=8pt");
    lines.push("}");
    lines.push("");
    lines.push("\\newtcolorbox{specbox}[1]{");
    lines.push("    breakable,");
    lines.push("    colback=specbg,");
    lines.push("    colframe=specborder,");
    lines.push("    colbacktitle=white,");
    lines.push("    coltitle=specink,");
    lines.push("    fonttitle=\\bfseries\\sffamily\\small,");
    lines.push("    title={#1},");
    lines.push("    boxrule=0.5pt,");
    lines.push("    leftrule=2pt,");
    lines.push("    arc=0pt,");
    lines.push("    top=6pt,");
    lines.push("    bottom=6pt,");
    lines.push("    left=9pt,");
    lines.push("    right=9pt,");
    lines.push("    before skip=8pt,");
    lines.push("    after skip=8pt");
    lines.push("}");
    lines.push("");

    // Listings Style
    lines.push("\\lstdefinestyle{sracodestyle}{");
    lines.push("    backgroundcolor=\\color{specbg},");
    lines.push("    basicstyle=\\ttfamily\\footnotesize\\color{specink},");
    lines.push("    breakatwhitespace=false,");
    lines.push("    breaklines=true,");
    lines.push("    captionpos=b,");
    lines.push("    keepspaces=true,");
    lines.push("    numbers=none,");
    lines.push("    showspaces=false,");
    lines.push("    showstringspaces=false,");
    lines.push("    showtabs=false,");
    lines.push("    tabsize=2,");
    lines.push("    frame=single,");
    lines.push("    rulecolor=\\color{specborder}");
    lines.push("}");
    lines.push("\\lstset{style=sracodestyle}");
    lines.push("");

    // Running Headers & Footers (applied starting on main Arabic body pages)
    lines.push("\\fancyhf{}");
    lines.push(`\\fancyhead[L]{\\small\\color{specmuted}\\textsl{${escapeLatex(safeTitle)}}}`);
    lines.push(`\\fancyhead[R]{\\small\\color{specmuted}${escapeLatex(spec.name)}}`);
    lines.push(`\\fancyfoot[L]{\\footnotesize\\color{specmuted}${escapeLatex(spec.coverSubtitle)}}`);
    lines.push("\\fancyfoot[R]{\\footnotesize\\color{specmuted}Page \\thepage\\ of \\pageref{LastPage}}");
    lines.push("\\renewcommand{\\headrulewidth}{0.4pt}");
    lines.push("\\renewcommand{\\footrulewidth}{0.4pt}");
    lines.push("");

    lines.push("\\begin{document}");
    lines.push("");

    // Formal Specification Title Page
    const coverSummary = extractCoverSummary(anyData);
    lines.push("% --- FORMAL TITLE PAGE ---");
    lines.push("\\hypersetup{pageanchor=false}");
    lines.push("\\begin{titlepage}");
    lines.push("    \\centering");
    lines.push("    \\vspace*{2cm}");
    lines.push(`    {\\small\\textsc{\\color{specmuted}${escapeLatex(spec.name)}} \\par}`);
    lines.push("    \\vspace{0.6cm}");
    lines.push(`    {\\Huge\\bfseries\\color{specink}${escapeLatex(safeTitle)} \\par}`);
    lines.push("    \\vspace{0.5cm}");
    lines.push(`    {\\Large\\color{specmuted}${escapeLatex(spec.coverSubtitle)} \\par}`);
    lines.push("    \\vspace{1cm}");
    lines.push("    {\\color{specborder}\\rule{\\linewidth}{0.8pt}}\\\\[0.35cm]");
    lines.push(`    {\\normalsize Standard: \\textbf{${escapeLatex(spec.name)}} \\quad $\\cdot$ \\quad Version 1.0.0 \\quad $\\cdot$ \\quad ${generatedAt.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}}\\\\[0.25cm]`);
    lines.push("    {\\color{specborder}\\rule{\\linewidth}{0.8pt}}");
    if (coverSummary) {
        lines.push("    \\vspace{1.4cm}");
        lines.push("    \\begin{flushleft}");
        lines.push("    \\small\\textbf{Scope Summary}\\\\[4pt]");
        lines.push(`    \\normalsize ${formatLatexText(coverSummary)}`);
        lines.push("    \\end{flushleft}");
    }
    lines.push("    \\vfill");
    lines.push("    \\begin{tabularx}{0.85\\linewidth}{r X}");
    lines.push("        \\toprule");
    lines.push("        \\textbf{Prepared By:} & Smart Requirements Analyzer (SRA) \\\\");
    lines.push(`        \\textbf{Specification Standard:} & ${escapeLatex(spec.name)} (${escapeLatex(spec.id.toUpperCase())}) \\\\`);
    lines.push(`        \\textbf{Document Date:} & ${generatedAt.toISOString().slice(0, 10)} \\\\`);
    lines.push("        \\bottomrule");
    lines.push("    \\end{tabularx}");
    lines.push("    \\vspace{0.8cm}");
    lines.push("\\end{titlepage}");
    lines.push("\\hypersetup{pageanchor=true}");
    lines.push("\\pagestyle{plain}");
    lines.push("\\pagenumbering{roman}");
    lines.push("");

    // Revision History & Table of Contents
    lines.push("\\section*{Document Revision History}");
    lines.push("\\addcontentsline{toc}{section}{Document Revision History}");
    lines.push("\\begin{table}[h!]");
    lines.push("\\centering");
    lines.push("\\begin{tabularx}{\\linewidth}{l l X l}");
    lines.push("\\toprule");
    lines.push("\\textbf{Version} & \\textbf{Date} & \\textbf{Description of Changes} & \\textbf{Author / Source} \\\\");
    lines.push("\\midrule");
    if (Array.isArray(data.revisionHistory) && data.revisionHistory.length > 0) {
        data.revisionHistory.forEach(rev => {
            lines.push(`${escapeLatex(safeField(rev?.version))} & ${escapeLatex(safeField(rev?.date))} & ${formatLatexText(safeField(rev?.description))} & ${escapeLatex(safeField(rev?.author))} \\\\`);
        });
    } else {
        lines.push(`1.0.0 & ${generatedAt.toISOString().slice(0, 10)} & Baseline ${escapeLatex(spec.name)} specification & SRA Engine \\\\`);
    }
    lines.push("\\bottomrule");
    lines.push("\\end{tabularx}");
    lines.push("\\end{table}");
    lines.push("");
    lines.push("\\tableofcontents");
    lines.push("\\clearpage");
    lines.push("\\pagestyle{fancy}");
    lines.push("\\pagenumbering{arabic}");
    lines.push("");

    // Specification Body derived strictly from the chosen FormatSpec
    spec.sections.forEach((section) => {
        lines.push(...walkSection(section, anyData, renderer));
    });

    lines.push("\\end{document}");

    // Only documents with data tables load longtable, so the others come out unchanged.
    if (lines.some((line) => line.startsWith("\\begin{longtable}"))) {
        lines.splice(lines.indexOf("\\usepackage{tabularx}") + 1, 0, "\\usepackage{longtable}");
    }

    const tex = lines.join("\n");
    const filename = `${safeTitle.replace(/\s+/g, "_")}_${spec.id.toUpperCase()}.tex`;

    return { tex, filename };
}
