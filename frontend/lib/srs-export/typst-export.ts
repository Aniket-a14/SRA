import type { AnalysisResult } from "@/types/analysis";
import { userStoryParts } from "@/lib/contracts/requirements";
import { resolveFormatId, resolveFormatSpec } from "@/lib/formats";
import type { FormatSection, FormatField, FormatSpec } from "@/lib/formats/types";
import {
    walkSection,
    collectDfdExportEntries,
    getDiagramCode,
    toStr,
    sanitizeCommentLine,
    type AnyData,
    type NormalizedRequirement,
    type SectionRenderer,
} from "./section-walker";
import { formatDiagramTypeLabel } from "../mermaid-theme";

const escapeTypst = (text: string): string => {
    if (!text) return "";
    return text
        .replace(/\\/g, "\\\\")
        .replace(/\[/g, "\\[")
        .replace(/\]/g, "\\]")
        .replace(/#/g, "\\#")
        .replace(/\$/g, "\\$")
        .replace(/@/g, "\\@");
};

const EMPTY_NOTE = "_None specified._";

class TypstRenderer implements SectionRenderer {
    constructor(private readonly acronym: string) {}

    sectionHeading(section: FormatSection): string[] {
        const heading = section.appendix
            ? `= Appendix ${section.number}: ${escapeTypst(section.title)}`
            : `= ${escapeTypst(section.title)}`;
        return [heading];
    }

    fieldHeading(_section: FormatSection, field: FormatField): string[] {
        return [`== ${escapeTypst(field.label)}`];
    }

    emptyNote(): string[] {
        return [EMPTY_NOTE, ""];
    }

    prose(text: string): string[] {
        return [escapeTypst(text), ""];
    }

    fieldProse(text: string): string[] {
        return text ? this.prose(text) : this.emptyNote();
    }

    list(items: string[]): string[] {
        return [...items.map((item) => `- ${escapeTypst(item)}`), ""];
    }

    fieldList(items: string[]): string[] {
        return this.list(items);
    }

    private table(headerLeft: string, headerRight: string, rows: [string, string][]): string[] {
        return [
            "#table(",
            "  columns: (1fr, 2fr),",
            "  stroke: 0.5pt + rgb(\"#cbd5e1\"),",
            "  fill: (col, row) => if row == 0 { rgb(\"#f1f5f9\") } else { none },",
            `  [*${headerLeft}*], [*${headerRight}*],`,
            ...rows.map(([left, right]) => `  [${left}], [${right}],`),
            ")",
            "",
        ];
    }

    userClassesField(items: AnyData[]): string[] {
        if (items.length === 0) return [];
        return this.table(
            "Class / Role",
            "Characteristics & Responsibilities",
            items.map((u) => [escapeTypst(String(u.userClass || u.name || "User")), escapeTypst(String(u.characteristics || u.description || ""))])
        );
    }

    userClassesSection(items: AnyData[]): string[] {
        return this.userClassesField(items);
    }

    private fallbackId(req: NormalizedRequirement): string {
        return `${this.acronym}-${req.bareFallbackId}`;
    }

    requirementItem(req: NormalizedRequirement, label: string, context: "group" | "feature"): string[] {
        const id = req.explicitId || this.fallbackId(req);
        const title = context === "feature" && !req.shell ? "Functional Requirement" : label;
        const body = escapeTypst(req.shell ? req.shell.description : req.plainText);

        const extraParts: string[] = [];
        if (req.shell) {
            const shell = req.shell;
            if (shell.rationale) extraParts.push(`rationale: "${escapeTypst(shell.rationale)}"`);
            if (shell.fitCriterion) extraParts.push(`fit: "${escapeTypst(shell.fitCriterion)}"`);
            if (shell.verificationMethod) extraParts.push(`verification: "${escapeTypst(shell.verificationMethod)}"`);
        }
        const attrLine = Array.isArray(req.customAttributeEntries) && req.customAttributeEntries.length > 0
            ? req.customAttributeEntries.map((a) => `*${escapeTypst(a.label)}:* ${escapeTypst(a.value)}`).join(" · ")
            : "";
        if (attrLine) {
            extraParts.push(`attrs: [${attrLine}]`);
        }
        const args = extraParts.length > 0 ? `, ${extraParts.join(", ")}` : "";
        return [`#requirement("${id}", "${escapeTypst(title)}", [${body}]${args})`];
    }

    afterRequirementList(): string[] {
        return [""];
    }

    featureHeading(_section: FormatSection, featureIndex: number, name: string): string[] {
        return [`== ${escapeTypst(name || `Feature ${featureIndex + 1}`)}`];
    }

    srsHeading(): string[] {
        return ["=== Stimulus-Response Sequences"];
    }

    srsList(items: unknown[]): string[] {
        // escapeTypst is called on the RAW item, matching the pre-refactor call exactly:
        // it calls .replace() directly with no type guard, so a non-string item throws —
        // preserved rather than made silently lenient.
        return [...items.map((item) => `- ${escapeTypst(item as string)}`), ""];
    }

    featureReqsHeading(): string[] {
        // Unlike srsHeading(), typst never emitted a "Functional Requirements"/"Requirements
        // Specifications" heading here, unlike markdown/latex.
        return [];
    }

    noFeaturesNote(): string[] {
        return [];
    }

    stakeholdersTable(items: AnyData[]): string[] {
        if (items.length === 0) return [];
        return this.table(
            "Stakeholder Role",
            "Interest & Success Measure",
            items.map((s) => [escapeTypst(String(s.role || "Stakeholder")), escapeTypst(String(s.interest || ""))])
        );
    }

    personaBlock(persona: AnyData): string[] {
        const lines: string[] = [`== Persona: ${escapeTypst(String(persona.name || "User"))}`];
        if (persona.description) lines.push(escapeTypst(String(persona.description)));
        if (Array.isArray(persona.goals) && persona.goals.length > 0) {
            lines.push("*Goals:*");
            persona.goals.forEach((g) => lines.push(`- ${escapeTypst(String(g))}`));
        }
        lines.push("");
        return lines;
    }

    userStoryBlock(story: AnyData, index: number): string[] {
        const { role, action, benefit } = userStoryParts(story);
        const lines: string[] = [
            `=== US-${index + 1}: ${escapeTypst(role || "User")}`,
            `*As a* ${escapeTypst(role)}, *I want* ${escapeTypst(action)}${benefit ? `, *so that* ${escapeTypst(benefit)}` : ""}.`,
        ];
        if (Array.isArray(story.acceptanceCriteria) && story.acceptanceCriteria.length > 0) {
            lines.push("*Acceptance Criteria:*");
            story.acceptanceCriteria.forEach((ac) => lines.push(`- ${escapeTypst(String(ac))}`));
        }
        lines.push("");
        return lines;
    }

    issuesList(items: AnyData[]): string[] {
        if (items.length === 0) return [];
        return [
            ...items.map((it) => `- *${escapeTypst(String(it.issue || "Issue"))}:* ${escapeTypst(String(it.impact || ""))} _(Mitigation: ${escapeTypst(String(it.mitigation || "None specified"))})_`),
            "",
        ];
    }

    glossaryTable(items: AnyData[]): string[] {
        if (items.length === 0) return [];
        return [
            "#table(",
            "  columns: (1fr, 2fr),",
            "  stroke: (x: none, y: 0.5pt + rgb(\"#dcd7cc\")),",
            "  fill: (col, row) => if row == 0 { rgb(\"#f5f3ee\") } else { none },",
            "  [*Term / Acronym*], [*Definition*],",
            ...items.map((item) => `  [*${escapeTypst(String(item.term || item.name || ""))}*], [${escapeTypst(String(item.definition || item.description || ""))}],`),
            ")",
            "",
        ];
    }

    diagramsBlock(models: AnyData | undefined): string[] {
        if (!models) return ["// Architecture diagrams embedded in export bundle", ""];
        const lines: string[] = [];
        const pushDiagram = (title: string, code: string, meta?: string) => {
            if (!code.trim()) return;
            lines.push(`== ${escapeTypst(title)}`);
            if (meta) lines.push(`_${escapeTypst(meta)}_ \\`);
            lines.push(`#raw(${JSON.stringify(code.trim())}, lang: "mermaid", block: true)`, "");
        };

        pushDiagram("System Architecture Flowchart", getDiagramCode(models.flowchartDiagram));
        pushDiagram("Sequence Model", getDiagramCode(models.sequenceDiagram));
        if (models.dataFlowDiagram) {
            for (const entry of collectDfdExportEntries(models.dataFlowDiagram)) {
                const headingTitle =
                    entry.level === 0
                        ? "Data Flow Diagram --- Level 0 (Context)"
                        : `Data Flow Diagram --- Level ${entry.level}`;
                pushDiagram(headingTitle, entry.mermaidCode, entry.caption);
            }
        }
        pushDiagram("Entity Relationship Model", getDiagramCode(models.entityRelationshipDiagram));

        const additional = (Array.isArray(models.additionalDiagrams) ? (models.additionalDiagrams as AnyData[]) : [])
            .filter((d) => d && typeof d === "object" && getDiagramCode(d).trim().length > 0);
        additional.forEach((d, idx) => {
            const title = toStr(d.title).trim() || `Additional Diagram ${idx + 1}`;
            const scopeVal = toStr(d.appliesTo).trim();
            const scope = scopeVal ? ` (${scopeVal})` : "";
            const typeVal = toStr(d.type).trim();
            const typeLabel = typeVal ? formatDiagramTypeLabel(typeVal) : "";
            const caption = toStr(d.caption).trim();
            const meta = [typeLabel, caption].filter(Boolean).join(" — ");
            pushDiagram(`${title}${scope}`, getDiagramCode(d), meta || undefined);
        });

        if (lines.length === 0) {
            return ["// Architecture diagrams embedded in export bundle", ""];
        }
        return lines;
    }

    tableBlock(section: FormatSection, rows: AnyData[]): string[] {
        if (rows.length === 0) return this.emptyNote();
        const cols = Array.isArray(section.columns) && section.columns.length > 0
            ? section.columns.map((c) => ({ id: c.id, label: c.label, weight: typeof c.widthWeight === "number" ? c.widthWeight : 2 }))
            : Object.keys(rows[0] || {}).filter((k) => k !== "id" && k !== "sortKey" && k !== "deleted").map((k) => ({ id: k, label: k, weight: 2 }));
        if (cols.length === 0) return this.emptyNote();
        return [
            "#table(",
            `  columns: (${cols.map((c) => `${Math.max(1, c.weight)}fr`).join(", ")}),`,
            "  stroke: (x: none, y: 0.5pt + rgb(\"#dcd7cc\")),",
            "  fill: (col, row) => if row == 0 { rgb(\"#f5f3ee\") } else { none },",
            `  ${cols.map((c) => `[*${escapeTypst(c.label)}*]`).join(", ")},`,
            ...rows.map((r) => `  ${cols.map((c) => `[${escapeTypst(String(r[c.id] ?? ""))}]`).join(", ")},`),
            ")",
            "",
        ];
    }

    traceabilityMatrixBlock(_section: FormatSection, rows: AnyData[]): string[] {
        if (rows.length === 0) return this.emptyNote();
        return [
            "#table(",
            "  columns: (1fr, 1fr, 1fr, 1fr, 3fr),",
            "  stroke: (x: none, y: 0.5pt + rgb(\"#dcd7cc\")),",
            "  fill: (col, row) => if row == 0 { rgb(\"#f5f3ee\") } else { none },",
            "  [*Source ID*], [*Target ID*], [*Verification*], [*Status*], [*Notes*],",
            ...rows.map((r) =>
                `  [${escapeTypst(String(r.sourceReqId ?? ""))}], [${escapeTypst(String(r.targetReqId ?? ""))}], [${escapeTypst(String(r.verificationId ?? ""))}], [${escapeTypst(String(r.coverageStatus ?? ""))}], [${escapeTypst(String(r.notes ?? ""))}],`
            ),
            ")",
            "",
        ];
    }
}

/**
 * Generates an executive, academic-grade Typst specification document (.typ) for ANY format.
 */
export function exportSrsToTypst(
    data: AnalysisResult,
    title: string,
    formatId?: string,
    generatedAt: Date = new Date()
): { typ: string; filename: string } {
    const resolvedId = formatId || resolveFormatId(data);
    const snapshot = (data as unknown as { formatSpecSnapshot?: FormatSpec }).formatSpecSnapshot;
    const spec = resolveFormatSpec({ formatId: resolvedId, formatSpecSnapshot: snapshot?.id === resolvedId ? snapshot : undefined });
    const safeTitle = (title || data.projectTitle || "SRS").trim();
    const acronym = safeTitle.split(/\s+/).map(w => w[0]).join("").toUpperCase() || "SRA";
    const anyData = data as unknown as AnyData;
    const renderer = new TypstRenderer(acronym);

    const lines: string[] = [];

    // Document setup & Styling
    lines.push(`// System Requirements Specification: ${sanitizeCommentLine(safeTitle)}`);
    lines.push(`// Standard: ${sanitizeCommentLine(spec.name)} (${sanitizeCommentLine(spec.id.toUpperCase())})`);
    lines.push("");
    lines.push("#set page(");
    lines.push("  paper: \"a4\",");
    lines.push("  margin: (x: 2cm, y: 2.3cm),");
    lines.push("  header: context {");
    lines.push("    if counter(page).get().first() > 1 [");
    lines.push(`      #text(size: 8pt, fill: rgb(\"#6a655d\"))[${escapeTypst(safeTitle)}]`);
    lines.push("      #h(1fr)");
    lines.push(`      #text(size: 8pt, fill: rgb(\"#6a655d\"), weight: \"bold\")[${escapeTypst(spec.id.toUpperCase())}]`);
    lines.push("    ]");
    lines.push("  },");
    lines.push("  footer: context {");
    lines.push("    if counter(page).get().first() > 1 [");
    lines.push(`      #text(size: 8pt, fill: rgb(\"#6a655d\"))[${escapeTypst(spec.coverSubtitle)}]`);
    lines.push("      #h(1fr)");
    lines.push("      #text(size: 8pt, fill: rgb(\"#6a655d\"))[Page #counter(page).display()]");
    lines.push("    ]");
    lines.push("  }");
    lines.push(")");
    lines.push("#set text(font: (\"Instrument Sans\", \"Liberation Sans\"), size: 10pt, fill: rgb(\"#141311\"))");
    lines.push("#show heading.where(level: 1): set text(font: (\"Instrument Serif\", \"Georgia\"), size: 17pt, weight: \"regular\")");
    lines.push("#set par(justify: false, leading: 0.65em)");
    lines.push("");

    // Requirement Callout Box Function
    lines.push("#let requirement(id, title, body, rationale: none, fit: none, verification: none, attrs: none) = {");
    lines.push("  block(");
    lines.push("    width: 100%,");
    lines.push("    fill: rgb(\"#faf8f4\"),");
    lines.push("    stroke: (left: 2pt + rgb(\"#2a2723\"), rest: 0.5pt + rgb(\"#dcd7cc\")),");
    lines.push("    inset: (x: 10pt, y: 8pt),");
    lines.push("    spacing: 9pt,");
    lines.push("    [");
    lines.push("      #text(font: (\"JetBrains Mono\", \"monospace\"), size: 8.5pt, weight: \"bold\", fill: rgb(\"#141311\"))[#id]");
    lines.push("      #h(6pt)");
    lines.push("      #text(size: 9pt, fill: rgb(\"#6a655d\"))[#title]");
    lines.push("      #v(4pt)");
    lines.push("      #body");
    lines.push("      #if rationale != none or fit != none or verification != none or attrs != none [");
    lines.push("        #v(4pt)");
    lines.push("        #line(length: 100%, stroke: 0.5pt + rgb(\"#dcd7cc\"))");
    lines.push("        #text(size: 8.5pt, fill: rgb(\"#6a655d\"))[");
    lines.push("          #if rationale != none [*Rationale:* #rationale \\ ]");
    lines.push("          #if fit != none [*Fit Criterion:* #fit \\ ]");
    lines.push("          #if verification != none [*Verification:* #verification \\ ]");
    lines.push("          #if attrs != none [#attrs]");
    lines.push("        ]");
    lines.push("      ]");
    lines.push("    ]");
    lines.push("  )");
    lines.push("}");
    lines.push("");

    // Editorial Cover Page
    lines.push("// --- EDITORIAL COVER PAGE ---");
    lines.push("#v(36pt)");
    lines.push(`#text(font: (\"JetBrains Mono\", \"monospace\"), size: 8.5pt, fill: rgb(\"#6a655d\"))[${escapeTypst(spec.category ? `${spec.category.toUpperCase()} SPECIFICATION` : "ENGINEERING SPECIFICATION")}  /  ${escapeTypst(spec.name.toUpperCase())}]`);
    lines.push("#v(12pt)");
    lines.push(`#text(font: (\"Instrument Serif\", \"Georgia\"), size: 28pt, fill: rgb(\"#141311\"))[${escapeTypst(safeTitle)}]`);
    lines.push("#v(6pt)");
    lines.push(`#text(size: 13pt, fill: rgb(\"#6a655d\"))[${escapeTypst(spec.coverSubtitle)}]`);
    lines.push("#v(16pt)");
    lines.push("#line(length: 100%, stroke: 0.75pt + rgb(\"#dcd7cc\"))");
    lines.push("#v(16pt)");
    lines.push(`#text(size: 9.5pt, fill: rgb(\"#6a655d\"))[*Standard:* ${escapeTypst(spec.name)} (${escapeTypst(spec.id.toUpperCase())})  /  *Date:* ${generatedAt.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}]`);
    lines.push("#pagebreak()");
    lines.push("");

    // Table of Contents
    lines.push("#outline(title: \"Table of Contents\", indent: auto)");
    lines.push("#pagebreak()");
    lines.push("");

    // Walk all sections defined by the chosen format
    spec.sections.forEach((section) => {
        lines.push(...walkSection(section, anyData, renderer, spec));
    });

    const typ = lines.join("\n");
    const filename = `${safeTitle.replace(/\s+/g, "_")}_${spec.id.toUpperCase()}.typ`;

    return { typ, filename };
}
