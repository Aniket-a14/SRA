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

export interface SuiteExportLineage {
    suiteId?: string;
    suiteName: string;
    slotKey: string;
    slotLabel: string;
    connectedDocs?: Array<{
        slotKey: string;
        label: string;
        category: string;
        title: string;
        version?: number;
        status?: string;
    }>;
    traces?: Array<{
        upstreamReqId: string;
        downstreamReqId: string;
        relationType: string;
        upstreamSlotKey?: string;
        downstreamSlotKey?: string;
        isSuspect?: boolean;
    }>;
}

const inferColWeight = (col: { id?: string; widthWeight?: number }): number => {
    if (typeof col.widthWeight === "number" && Number.isFinite(col.widthWeight)) {
        return Math.max(1, Math.min(6, col.widthWeight));
    }
    const id = String(col.id || "");
    if (/^(id|reqId|testId|trialId|scenarioId|controlId|clauseId|hazardId|threatId|endpointId|flowId|adrId|caseId|objectiveId|soupId|httpStatus|status|passFail|severity|criticality|residualRisk|cadence|layer|stride|complianceStatus|priority|riskLevel|dataType)$/i.test(id)) {
        return 1;
    }
    if (/upstream|ref|entity|field|component|metric|title|protocol|owner|author|producer|consumer|regulation|service|source|target|slice|criteria/i.test(id)) {
        return 2;
    }
    return 3;
};

/**
 * Data tables (test scripts, inventories, matrices) use proportional column widths weighted by
 * column semantics / explicit widthWeight and break cleanly across pages with booktabs rules.
 */
function longTable(headers: string[], rows: string[][], weights?: number[]): string[] {
    const rawWeights = headers.map((_, idx) => Math.max(1, weights?.[idx] || 2));
    const total = rawWeights.reduce((acc, w) => acc + w, 0) || headers.length;
    const cols = rawWeights.map((w) => {
        const share = ((w / total) * 0.97).toFixed(4);
        return `>{\\raggedright\\arraybackslash}p{\\dimexpr${share}\\linewidth-2\\tabcolsep\\relax}`;
    });
    return [
        `\\begin{longtable}{@{} ${cols.join(" ")} @{}}`,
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
    const nestedSources = [
        (data.introduction as AnyData | undefined)?.purpose,
        (data.introduction as AnyData | undefined)?.scope,
        (data.purpose as AnyData | undefined)?.businessProblem,
        (data.overview as AnyData | undefined)?.vision,
        (data.overview as AnyData | undefined)?.purpose,
        (data.workbookControl as AnyData | undefined)?.purpose,
        (data.architectureOverview as AnyData | undefined)?.purpose,
        (data.purposeAndScope as AnyData | undefined)?.purpose,
        (data.systemContext as AnyData | undefined)?.purpose,
        (data.executiveSummary as AnyData | undefined)?.problemStatement,
        (data.intendedUseAndClass as AnyData | undefined)?.intendedUse,
        (data.trustScope as AnyData | undefined)?.systemDescription,
        (data.apiStandards as AnyData | undefined)?.authModel,
        (data.riskPolicy as AnyData | undefined)?.scope,
        (data.testStrategy as AnyData | undefined)?.scope,
        typeof data.purpose === "string" ? data.purpose : "",
        typeof data.summary === "string" ? data.summary : "",
        typeof data.decisionContext === "string" ? data.decisionContext : "",
        typeof data.regulatoryScope === "string" ? data.regulatoryScope : "",
    ];
    for (const candidate of nestedSources) {
        const text = toStr(candidate).trim();
        if (text) return text;
    }
    return "";
}

export function sanitizeHyperId(raw: string): string {
    return String(raw || "req").replace(/[^A-Za-z0-9_.:-]+/g, "-");
}

export interface DiagramBoxDimensions {
    widthIn: number;
    heightIn: number;
}

export class LatexRenderer implements SectionRenderer {
    private appendixStarted = false;
    private inShellListField = false;
    private emittedItemInField = false;
    private readonly emittedAnchors = new Set<string>();
    private readonly tracesByReqId = new Map<string, string[]>();

    constructor(
        private readonly acronym: string,
        private readonly diagramFiles: Record<string, string> = {},
        private readonly diagramDimensions: Record<string, DiagramBoxDimensions> = {},
        private readonly suiteContext?: SuiteExportLineage,
        private readonly enableAnchorTargets = false,
        private readonly targetPrefix = "",
    ) {
        for (const tr of suiteContext?.traces || []) {
            if (tr.upstreamReqId && tr.downstreamReqId) {
                const fwd = this.tracesByReqId.get(tr.upstreamReqId) || [];
                fwd.push(`${tr.relationType} -> ${tr.downstreamReqId}`);
                this.tracesByReqId.set(tr.upstreamReqId, fwd);

                const back = this.tracesByReqId.get(tr.downstreamReqId) || [];
                back.push(`<- ${tr.upstreamReqId}`);
                this.tracesByReqId.set(tr.downstreamReqId, back);
            }
        }
    }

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
        const title = context === "feature"
            ? (req.shell ? label : label || "Specification")
            : (label || "Specification");

        if (this.enableAnchorTargets) {
            const anchorName = sanitizeHyperId(`${this.targetPrefix}${id}`);
            if (!this.emittedAnchors.has(anchorName)) {
                this.emittedAnchors.add(anchorName);
                lines.push(`\\hypertarget{${anchorName}}{}`);
            }
        }
        lines.push(`\\begin{requirementbox}{${escapeLatex(id)}}{${escapeLatex(title)}}`);
        lines.push(formatLatexText(req.shell ? req.shell.description : req.plainText));
        const extraBullets: string[] = [];
        if (req.shell) {
            const shell = req.shell;
            if (shell.rationale) extraBullets.push(`    \\item \\textbf{Rationale:} ${formatLatexText(shell.rationale)}`);
            if (shell.fitCriterion) extraBullets.push(`    \\item \\textbf{Fit Criterion:} ${formatLatexText(shell.fitCriterion)}`);
            if (shell.verificationMethod) extraBullets.push(`    \\item \\textbf{Verification:} ${formatLatexText(shell.verificationMethod)}`);
            if (shell.source) extraBullets.push(`    \\item \\textbf{Source:} ${formatLatexText(shell.source)}`);
        }
        if (Array.isArray(req.customAttributeEntries) && req.customAttributeEntries.length > 0) {
            for (const attr of req.customAttributeEntries) {
                extraBullets.push(`    \\item \\textbf{${escapeLatex(attr.label)}:} ${formatLatexText(attr.value)}`);
            }
        }
        const linkedRefs = this.tracesByReqId.get(id);
        if (linkedRefs && linkedRefs.length > 0) {
            const renderedRefs = this.enableAnchorTargets
                ? linkedRefs.map((ref) => {
                    const bareId = ref.replace(/^(?:<-|[A-Z_]+\s*->)\s*/, "").trim();
                    const prefix = ref.slice(0, ref.indexOf(bareId));
                    return `${escapeLatex(prefix)}\\hyperlink{${sanitizeHyperId(bareId)}}{\\texttt{${escapeLatex(bareId)}}}`;
                }).join(", ")
                : linkedRefs.map((ref) => `\\texttt{${escapeLatex(ref)}}`).join(", ");
            extraBullets.push(`    \\item \\textbf{Connected Trace:} ${renderedRefs}`);
        }
        if (extraBullets.length > 0) {
            lines.push("\\begin{itemize}[leftmargin=*,itemsep=1.5pt,topsep=4pt]");
            lines.push(...extraBullets);
            lines.push("\\end{itemize}");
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
            ? section.columns.map((c) => ({ id: c.id, label: c.label, weight: inferColWeight(c) }))
            : Object.keys(rows[0] || {}).filter((k) => k !== "id" && k !== "sortKey" && k !== "deleted").map((k) => ({ id: k, label: k, weight: inferColWeight({ id: k }) }));
        if (cols.length === 0) return this.emptyNote();
        return longTable(
            cols.map((c) => c.label),
            rows.map((row) => cols.map((c) => safeField(row[c.id]))),
            cols.map((c) => c.weight),
        );
    }

    traceabilityMatrixBlock(_section: FormatSection, rows: AnyData[]): string[] {
        if (rows.length === 0) return this.emptyNote();
        return longTable(
            ["Source ID", "Target ID", "Verification", "Status", "Notes"],
            rows.map((r) => [r.sourceReqId, r.targetReqId, r.verificationId, r.coverageStatus, r.notes].map(safeField)),
            [1, 1, 1, 1, 3],
        );
    }
}

export interface LatexExportOptions {
    diagramFiles?: Record<string, string>;
    diagramDimensions?: Record<string, DiagramBoxDimensions>;
    suiteContext?: SuiteExportLineage;
    organizationName?: string;
    confidentialityLabel?: string;
    version?: number | string;
    baselineStatus?: string;
    authorName?: string;
}

export function buildEditorialLatexPreamble(specTitle: string, specStandard: string, specSubtitle: string, confidentialityLabel?: string): string[] {
    const lines: string[] = [];
    lines.push("\\documentclass[10.5pt,a4paper]{article}");
    lines.push("\\usepackage{iftex}");
    lines.push("\\ifXeTeX");
    lines.push("  \\usepackage{fontspec}");
    lines.push("  \\IfFileExists{./fonts/InstrumentSans-Regular.ttf}{");
    lines.push("    \\setmainfont{InstrumentSans}[Path=./fonts/,Extension=.ttf,UprightFont=*-Regular,BoldFont=*-Bold,ItalicFont=*-Italic,BoldItalicFont=*-SemiBold]");
    lines.push("    \\newfontfamily\\displayfont{InstrumentSerif}[Path=./fonts/,Extension=.ttf,UprightFont=*-Regular,ItalicFont=*-Italic]");
    lines.push("    \\setmonofont{JetBrainsMono}[Path=./fonts/,Extension=.ttf,UprightFont=*-Regular,BoldFont=*-Bold,Scale=0.86]");
    lines.push("  }{\\newcommand{\\displayfont}{\\rmfamily}}");
    lines.push("\\else");
    lines.push("  \\usepackage[utf8]{inputenc}");
    lines.push("  \\usepackage[T1]{fontenc}");
    lines.push("  \\usepackage{lmodern}");
    lines.push("  \\newcommand{\\displayfont}{\\rmfamily}");
    lines.push("\\fi");
    lines.push("\\usepackage[margin=0.92in,headheight=16pt,footskip=28pt]{geometry}");
    lines.push("\\usepackage{booktabs}");
    lines.push("\\usepackage{tabularx}");
    lines.push("\\usepackage{longtable}");
    lines.push("\\usepackage{graphicx}");
    lines.push("\\usepackage{float}");
    lines.push("\\usepackage{tcolorbox}");
    lines.push("\\usepackage{titlesec}");
    lines.push("\\usepackage{fancyhdr}");
    lines.push("\\usepackage{xcolor}");
    lines.push("\\usepackage{enumitem}");
    lines.push("\\usepackage{microtype}");
    lines.push("\\usepackage{listings}");
    lines.push("\\usepackage{parskip}");
    lines.push("\\usepackage{lastpage}");
    lines.push("\\usepackage[hidelinks,plainpages=false,pdfpagelabels]{hyperref}");
    lines.push("");
    lines.push("% Warm Editorial Specification Palette");
    lines.push("\\definecolor{specink}{HTML}{141311}");
    lines.push("\\definecolor{specmuted}{HTML}{6A655D}");
    lines.push("\\definecolor{specaccent}{HTML}{2A2723}");
    lines.push("\\definecolor{specborder}{HTML}{DCD7CC}");
    lines.push("\\definecolor{specbg}{HTML}{FAF8F4}");
    lines.push("\\color{specink}");
    lines.push("");
    lines.push("\\titleformat{\\section}{\\displayfont\\Large\\color{specink}}{\\thesection}{0.6em}{}[\\vspace{2pt}{\\color{specborder}\\titlerule[0.5pt]}]");
    lines.push("\\titleformat{\\subsection}{\\displayfont\\large\\color{specink}}{\\thesubsection}{0.5em}{}");
    lines.push("\\titlespacing*{\\section}{0pt}{18pt}{8pt}");
    lines.push("\\titlespacing*{\\subsection}{0pt}{12pt}{5pt}");
    lines.push("");
    lines.push("\\tcbuselibrary{breakable,skins}");
    lines.push("\\newtcolorbox{requirementbox}[2]{");
    lines.push("    enhanced,");
    lines.push("    breakable,");
    lines.push("    sharp corners,");
    lines.push("    colback=specbg,");
    lines.push("    colframe=specborder,");
    lines.push("    boxrule=0.4pt,");
    lines.push("    borderline west={2pt}{0pt}{specaccent},");
    lines.push("    colbacktitle=specbg,");
    lines.push("    coltitle=specink,");
    lines.push("    fonttitle=\\small,");
    lines.push("    title={\\texttt{\\textbf{#1}} \\quad {\\color{specmuted}|} \\quad \\textbf{#2}},");
    lines.push("    top=7pt,");
    lines.push("    bottom=7pt,");
    lines.push("    left=10pt,");
    lines.push("    right=9pt,");
    lines.push("    before skip=7pt,");
    lines.push("    after skip=7pt");
    lines.push("}");
    lines.push("");
    lines.push("\\newtcolorbox{specbox}[1]{");
    lines.push("    enhanced,");
    lines.push("    breakable,");
    lines.push("    sharp corners,");
    lines.push("    colback=specbg,");
    lines.push("    colframe=specborder,");
    lines.push("    boxrule=0.4pt,");
    lines.push("    borderline west={1.5pt}{0pt}{specmuted},");
    lines.push("    colbacktitle=specbg,");
    lines.push("    coltitle=specink,");
    lines.push("    fonttitle=\\small\\textbf,");
    lines.push("    title={#1},");
    lines.push("    top=6pt,");
    lines.push("    bottom=6pt,");
    lines.push("    left=10pt,");
    lines.push("    right=9pt,");
    lines.push("    before skip=7pt,");
    lines.push("    after skip=7pt");
    lines.push("}");
    lines.push("");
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
    lines.push("\\fancyhf{}");
    lines.push(`\\fancyhead[L]{\\small\\color{specmuted}${escapeLatex(specTitle)}}`);
    lines.push(`\\fancyhead[R]{\\small\\color{specmuted}\\texttt{${escapeLatex(specStandard)}}}`);
    lines.push(`\\fancyfoot[L]{\\footnotesize\\color{specmuted}${escapeLatex(confidentialityLabel || specSubtitle)}}`);
    lines.push("\\fancyfoot[R]{\\footnotesize\\color{specmuted}Page \\thepage\\ of \\pageref{LastPage}}");
    lines.push("\\renewcommand{\\headrulewidth}{0.4pt}");
    lines.push("\\renewcommand{\\footrulewidth}{0.4pt}");
    lines.push("");
    return lines;
}

/**
 * Generates an editorial specification document (.tex) tailored for ANY built-in or custom template.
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
    const renderer = new LatexRenderer(acronym, options.diagramFiles, options.diagramDimensions, options.suiteContext);
    const docVersion = String(options.version || anyData.version || "1.0");
    const docDate = generatedAt.toISOString().slice(0, 10);

    const lines: string[] = [];
    lines.push("% ==========================================================================");
    lines.push(`% ${sanitizeCommentLine(spec.coverSubtitle)}: ${sanitizeCommentLine(safeTitle)}`);
    lines.push(`% Specification Standard: ${sanitizeCommentLine(spec.name)} (${sanitizeCommentLine(spec.id.toUpperCase())})`);
    lines.push(`% Date: ${docDate}`);
    lines.push("% ==========================================================================");
    const specTitle = safeField(safeTitle);
    const specStandard = spec.name;
    const specSubtitle = spec.coverSubtitle;
    lines.push(...buildEditorialLatexPreamble(specTitle, specStandard, specSubtitle, options.confidentialityLabel));

    lines.push("\\begin{document}");
    lines.push("");

    const coverSummary = extractCoverSummary(anyData);
    const eyebrowParts = [
        spec.category ? `${spec.category} SPECIFICATION` : "ENGINEERING SPECIFICATION",
        spec.name.toUpperCase(),
        options.confidentialityLabel ? options.confidentialityLabel.toUpperCase() : null,
    ].filter(Boolean);

    lines.push("% --- EDITORIAL MASTHEAD TITLE PAGE ---");
    lines.push("\\hypersetup{pageanchor=false}");
    lines.push("\\begin{titlepage}");
    lines.push("    \\raggedright");
    lines.push("    \\vspace*{1.2cm}");
    lines.push(`    {\\footnotesize\\ttfamily\\color{specmuted}${escapeLatex(eyebrowParts.join("  /  "))} \\par}`);
    lines.push("    \\vspace{0.5cm}");
    lines.push(`    {\\displayfont\\fontsize{30}{35}\\selectfont\\color{specink}${escapeLatex(safeTitle)} \\par}`);
    lines.push("    \\vspace{0.35cm}");
    lines.push(`    {\\large\\color{specmuted}${escapeLatex(spec.coverSubtitle)} \\par}`);
    lines.push("    \\vspace{0.8cm}");
    lines.push("    {\\color{specborder}\\rule{\\linewidth}{0.8pt}}");
    if (coverSummary) {
        lines.push("    \\vspace{0.9cm}");
        lines.push("    {\\footnotesize\\ttfamily\\color{specmuted}SCOPE \\& OVERVIEW}\\par\\vspace{4pt}");
        lines.push(`    {\\normalsize ${formatLatexText(coverSummary)}\\par}`);
    }
    lines.push("    \\vfill");
    lines.push("    \\begin{tabularx}{\\linewidth}{@{}p{0.28\\linewidth} X@{}}");
    lines.push("        \\toprule");
    lines.push(`        \\textbf{Specification Standard} & ${escapeLatex(spec.name)} (\\texttt{${escapeLatex(spec.id.toUpperCase())}}) \\\\`);
    lines.push(`        \\textbf{Document Version} & v${escapeLatex(docVersion)}${options.baselineStatus ? ` (${escapeLatex(options.baselineStatus)})` : ""} \\\\`);
    if (options.organizationName) {
        lines.push(`        \\textbf{Organization} & ${escapeLatex(options.organizationName)} \\\\`);
    }
    if (options.authorName) {
        lines.push(`        \\textbf{Prepared By} & ${escapeLatex(options.authorName)} \\\\`);
    }
    if (options.suiteContext) {
        lines.push(`        \\textbf{Connected Suite} & ${escapeLatex(options.suiteContext.suiteName)} (\\texttt{${escapeLatex(options.suiteContext.slotLabel)}}) \\\\`);
    }
    lines.push(`        \\textbf{Issue Date} & ${generatedAt.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })} \\\\`);
    lines.push("        \\bottomrule");
    lines.push("    \\end{tabularx}");

    if (options.suiteContext?.connectedDocs && options.suiteContext.connectedDocs.length > 0) {
        lines.push("    \\vspace{0.6cm}");
        lines.push("    {\\footnotesize\\ttfamily\\color{specmuted}CONNECTED SUITE DOCUMENTS}\\par\\vspace{4pt}");
        lines.push("    \\begin{tabularx}{\\linewidth}{@{}p{0.14\\linewidth} p{0.16\\linewidth} X l@{}}");
        lines.push("        \\toprule");
        lines.push("        \\textbf{Slot} & \\textbf{Category} & \\textbf{Document Title} & \\textbf{Status} \\\\");
        lines.push("        \\midrule");
        for (const docItem of options.suiteContext.connectedDocs) {
            const marker = docItem.slotKey === options.suiteContext.slotKey ? " (This Doc)" : "";
            lines.push(`        \\texttt{${escapeLatex(docItem.slotKey.toUpperCase())}} & ${escapeLatex(docItem.category)} & ${escapeLatex(docItem.title + marker)} & v${docItem.version || 1} \\\\`);
        }
        lines.push("        \\bottomrule");
        lines.push("    \\end{tabularx}");
    }
    lines.push("    \\vspace{0.5cm}");
    lines.push("\\end{titlepage}");
    lines.push("\\hypersetup{pageanchor=true}");
    lines.push("\\pagestyle{plain}");
    lines.push("\\pagenumbering{roman}");
    lines.push("");

    lines.push("\\section*{Document Revision History}");
    lines.push("\\addcontentsline{toc}{section}{Document Revision History}");
    lines.push("\\begin{table}[h!]");
    lines.push("\\centering");
    lines.push("\\begin{tabularx}{\\linewidth}{@{}p{0.14\\linewidth} p{0.16\\linewidth} X l@{}}");
    lines.push("\\toprule");
    lines.push("\\textbf{Version} & \\textbf{Date} & \\textbf{Description of Changes} & \\textbf{Author} \\\\");
    lines.push("\\midrule");
    if (Array.isArray(data.revisionHistory) && data.revisionHistory.length > 0) {
        data.revisionHistory.forEach(rev => {
            lines.push(`${escapeLatex(safeField(rev?.version))} & ${escapeLatex(safeField(rev?.date))} & ${formatLatexText(safeField(rev?.description))} & ${escapeLatex(safeField(rev?.author))} \\\\`);
        });
    } else {
        lines.push(`v${escapeLatex(docVersion)} & ${docDate} & ${escapeLatex(spec.name)} specification baseline & ${escapeLatex(options.authorName || options.organizationName || "Engineering Baseline")} \\\\`);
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

    spec.sections.forEach((section) => {
        lines.push(...walkSection(section, anyData, renderer, spec));
    });

    lines.push("\\end{document}");

    const tex = lines.join("\n");
    const filename = `${safeTitle.replace(/\s+/g, "_")}_${spec.id.toUpperCase()}.tex`;

    return { tex, filename };
}
