import { Paragraph, TextRun } from "docx";
import type { FormatSpec, FormatSection } from "@/lib/formats";
import type { RequirementShell } from "@/lib/formats/types";
import type { BuildContext, DocBlock } from "./types";
import { requirementToText } from "@/lib/contracts/requirements";
import {
    heading,
    prose,
    paragraph,
    bulletList,
    userClasses,
    genericTable,
    glossaryTable,
    normalizeItem,
    richRuns,
    coerceText,
} from "./blocks";
import { analysisModelsSection } from "./sections";

type AnyData = Record<string, unknown>;

const asArray = (v: unknown): AnyData[] => (Array.isArray(v) ? v as AnyData[] : []);
const isShell = (r: unknown): r is RequirementShell => !!r && typeof r === "object" && "description" in (r as object);
const safeStr = coerceText;

/** Render a requirement list whose items are plain strings (IEEE) or Volere shells. */
function requirementBlocks(items: unknown, prefix: string, customAttrDefs: Array<{ id: string; label: string }> = []): DocBlock[] {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) return [new Paragraph({ children: [new TextRun({ text: "None specified.", italics: true, color: "6A655D" })] })];
    const out: DocBlock[] = [];
    list.forEach((r, i) => {
        if (typeof r === "string") {
            out.push(new Paragraph({
                spacing: { after: 100 }, indent: { left: 360 },
                children: [new TextRun({ text: `${prefix}-${i + 1}: `, font: "JetBrains Mono", bold: true, size: 20 }), ...richRuns(normalizeItem(r))],
            }));
        } else if (isShell(r)) {
            const rid = safeStr(r.id) || `${prefix}-${i + 1}`;
            const desc = safeStr(r.description);
            const rationale = safeStr(r.rationale);
            const fitCriterion = safeStr(r.fitCriterion);
            const verificationMethod = safeStr(r.verificationMethod);
            const source = safeStr(r.source);
            out.push(new Paragraph({
                spacing: { after: 40 }, indent: { left: 360 },
                children: [new TextRun({ text: `${rid}: `, font: "JetBrains Mono", bold: true, size: 20 }), ...richRuns(normalizeItem(desc))],
            }));
            if (rationale) out.push(new Paragraph({ spacing: { after: 20 }, indent: { left: 540 }, children: [new TextRun({ text: "Rationale: ", bold: true, size: 20 }), ...richRuns(rationale, { size: 20 })] }));
            if (fitCriterion) out.push(new Paragraph({ spacing: { after: 20 }, indent: { left: 540 }, children: [new TextRun({ text: "Fit Criterion: ", bold: true, size: 20 }), ...richRuns(fitCriterion, { size: 20 })] }));
            if (verificationMethod) out.push(new Paragraph({ spacing: { after: 20 }, indent: { left: 540 }, children: [new TextRun({ text: "Verification: ", bold: true, size: 20 }), new TextRun({ text: verificationMethod, size: 20 })] }));
            if (source) out.push(new Paragraph({ spacing: { after: 30 }, indent: { left: 540 }, children: [new TextRun({ text: "Source: ", bold: true, size: 20 }), new TextRun({ text: source, size: 20 })] }));
            const customObj = (r as Record<string, unknown>).customAttributes as Record<string, unknown> | undefined;
            for (const def of customAttrDefs) {
                const rawVal = customObj?.[def.id] ?? (r as Record<string, unknown>)[def.id];
                if (rawVal === undefined || rawVal === null || rawVal === "") continue;
                const val = typeof rawVal === "boolean" ? (rawVal ? "Yes" : "No") : safeStr(rawVal);
                if (val) {
                    out.push(new Paragraph({
                        spacing: { after: 20 },
                        indent: { left: 540 },
                        children: [new TextRun({ text: `${def.label}: `, bold: true, size: 20 }), new TextRun({ text: val, size: 20 })],
                    }));
                }
            }
            out.push(new Paragraph({ spacing: { after: 60 }, children: [] }));
        }
    });
    return out;
}

function featureBlocks(section: FormatSection, items: unknown, spec: FormatSpec): DocBlock[] {
    const feats = asArray(items);
    if (feats.length === 0) return prose("");
    const prefix = section.idPrefix || spec.idPrefix || "FR";
    const attrs = [...(spec.customAttributes || []), ...(section.customAttributes || [])];
    const out: DocBlock[] = [];
    feats.forEach((f, i) => {
        out.push(heading(`${section.number}.${i + 1}`, safeStr(f.name), 2));
        out.push(paragraph(safeStr(f.description)));
        const srs = f.stimulusResponseSequences;
        if (Array.isArray(srs) && srs.length > 0) {
            srs.forEach((s) => {
                const text = safeStr(s);
                if (text) out.push(new Paragraph({ spacing: { after: 40 }, indent: { left: 360 }, children: richRuns(text) }));
            });
        }
        out.push(...requirementBlocks(f.functionalRequirements, prefix, attrs));
    });
    return out;
}

function groupBlocks(section: FormatSection, value: unknown, spec: FormatSpec): DocBlock[] {
    const obj = (value || {}) as AnyData;
    const attrs = [...(spec.customAttributes || []), ...(section.customAttributes || [])];
    const out: DocBlock[] = [];
    (section.fields || []).forEach((field, idx) => {
        out.push(heading(`${section.number}.${idx + 1}`, field.label, 3));
        switch (field.kind) {
            case "prose": out.push(...prose(obj[field.id] as string)); break;
            case "list": out.push(...bulletList(obj[field.id] as string[])); break;
            case "user-classes": out.push(...userClasses(obj[field.id] as never)); break;
            case "shell-list": out.push(...requirementBlocks(obj[field.id], field.label.split(" ")[0].toUpperCase().slice(0, 3), attrs)); break;
        }
    });
    return out;
}

/** Render one section by its kind, reading the format-shaped data by section id. */
function sectionBlocks(section: FormatSection, ctx: BuildContext, spec: FormatSpec): DocBlock[] {
    const data = ctx.data as unknown as AnyData;
    const value = data[section.id];
    const label = section.appendix ? `Appendix ${section.number}:` : `${section.number}.`;
    const attrs = [...(spec.customAttributes || []), ...(section.customAttributes || [])];

    const body: DocBlock[] = [heading(label, section.title, 1, spec.tier === "detailed")];

    switch (section.kind) {
        case "prose": body.push(...prose(value as string)); break;
        case "list": body.push(...bulletList(value as string[])); break;
        case "group": body.push(...groupBlocks(section, value, spec)); break;
        case "feature-list": body.push(...featureBlocks(section, value, spec)); break;
        case "requirement-group": body.push(...requirementBlocks(value, section.idPrefix || spec.idPrefix || "REQ", attrs)); break;
        case "user-classes": body.push(...userClasses(value as never)); break;
        case "glossary": body.push(glossaryTable(value as never)); break;
        case "diagrams": body.push(...analysisModelsSection(ctx, section.number)); break;
        case "stakeholders":
            asArray(value).forEach((s) => body.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: `${safeStr(s.role)}: `, bold: true }), new TextRun({ text: safeStr(s.interest) })] })));
            break;
        case "personas":
            asArray(value).forEach((p) => {
                body.push(new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: safeStr(p.name), bold: true })] }));
                if (p.description) body.push(paragraph(safeStr(p.description)));
                if (Array.isArray(p.goals)) body.push(...bulletList(p.goals));
            });
            break;
        case "user-stories":
            asArray(value).forEach((s, i) => {
                body.push(new Paragraph({
                    spacing: { after: 40 }, indent: { left: 360 },
                    children: [new TextRun({ text: `US-${i + 1}: `, bold: true }), new TextRun({ text: requirementToText({ role: safeStr(s.role), action: safeStr(s.action || s.feature), benefit: safeStr(s.benefit) }) })],
                }));
                if (Array.isArray(s.acceptanceCriteria)) body.push(...bulletList(s.acceptanceCriteria));
            });
            break;
        case "issues":
            asArray(value).forEach((it) => body.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: safeStr(it.issue), bold: true }), ...(it.impact ? [new TextRun({ text: ` — ${safeStr(it.impact)}`, size: 20 })] : [])] })));
            break;
        case "table": {
            const rows = asArray(value);
            if (rows.length === 0) {
                body.push(...prose(""));
            } else {
                const cols = Array.isArray(section.columns) && section.columns.length > 0
                    ? section.columns.map((c) => ({ id: c.id, label: c.label, weight: typeof c.widthWeight === "number" ? c.widthWeight : 2 }))
                    : Object.keys(rows[0] || {}).filter((k) => k !== "id" && k !== "sortKey" && k !== "deleted").map((k) => ({ id: k, label: k, weight: 2 }));
                const totalWeight = cols.reduce((acc, c) => acc + Math.max(1, c.weight), 0) || cols.length;
                const widths = cols.map((c) => Math.max(8, Math.round((Math.max(1, c.weight) / totalWeight) * 100)));
                body.push(genericTable(
                    cols.map((c) => c.label),
                    rows.map((r) => cols.map((c) => safeStr(r[c.id]))),
                    widths,
                ));
            }
            break;
        }
        case "traceability-matrix": {
            const rows = asArray(value);
            if (rows.length === 0) {
                body.push(...prose(""));
            } else {
                body.push(genericTable(
                    ["Source ID", "Target ID", "Verification ID", "Coverage Status", "Notes"],
                    rows.map((r) => [
                        safeStr(r.sourceReqId),
                        safeStr(r.targetReqId),
                        safeStr(r.verificationId),
                        safeStr(r.coverageStatus),
                        safeStr(r.notes),
                    ]),
                    [16, 16, 16, 16, 36],
                ));
            }
            break;
        }
    }
    return body;
}

/**
 * Build the ordered Word body for any format by walking its descriptor and rendering each
 * section from the format-shaped resultJson. One code path serves every format (IEEE, ISO,
 * Volere, Agile PRD) — the template is data.
 */
export function buildSpecDoc(spec: FormatSpec, ctx: BuildContext): DocBlock[] {
    return spec.sections.flatMap((section) => sectionBlocks(section, ctx, spec));
}
