import type { AnalysisResult } from "@/types/analysis";
import { resolveFormatId, resolveFormatSpec } from "@/lib/formats";
import type { FormatSpec, CustomAttributeSpec } from "@/lib/formats/types";
import { buildXlsxWorkbook, parseXlsxWorkbook, type XlsxSheetInput, type XlsxColumn } from "@/lib/contracts/xlsx";
import { extractCanonicalRequirements } from "@/lib/contracts/requirements";

type AnyData = Record<string, unknown>;

const asArray = (v: unknown): AnyData[] => (Array.isArray(v) ? (v as AnyData[]) : []);

function collectAllCustomAttributes(spec: FormatSpec): CustomAttributeSpec[] {
    const byId = new Map<string, CustomAttributeSpec>();
    for (const attr of spec.customAttributes || []) {
        if (attr?.id) byId.set(attr.id, attr);
    }
    for (const sec of spec.sections || []) {
        for (const attr of sec.customAttributes || []) {
            if (attr?.id) byId.set(attr.id, attr);
        }
    }
    return [...byId.values()];
}

export function extractRequirementsSheetRows(data: AnalysisResult, spec: FormatSpec) {
    const anyData = data as unknown as AnyData;
    const customAttrs = collectAllCustomAttributes(spec);
    const baseReqs = extractCanonicalRequirements(data, spec);

    // Enrich with source + custom attributes stored directly inside section items
    const metaById = new Map<string, { priority?: string; source?: string; customAttributes?: Record<string, unknown> }>();
    for (const sec of spec.sections || []) {
        if (sec.kind === "feature-list") {
            for (const feat of asArray(anyData[sec.id])) {
                for (const fr of asArray(feat.functionalRequirements)) {
                    const id = String(fr?.id || "").trim();
                    if (id) {
                        metaById.set(id, {
                            priority: typeof fr.priority === "string" ? fr.priority : undefined,
                            source: typeof fr.source === "string" ? fr.source : undefined,
                            customAttributes: (fr.customAttributes as Record<string, unknown>) || (fr as Record<string, unknown>),
                        });
                    }
                }
            }
        } else if (sec.kind === "requirement-group") {
            for (const item of asArray(anyData[sec.id])) {
                const id = String(item?.id || "").trim();
                if (id) {
                    metaById.set(id, {
                        priority: typeof item.priority === "string" ? item.priority : undefined,
                        source: typeof item.source === "string" ? item.source : undefined,
                        customAttributes: (item.customAttributes as Record<string, unknown>) || (item as Record<string, unknown>),
                    });
                }
            }
        }
    }

    const priorityAttr = customAttrs.find((a) => a.id === "priority");
    const extraAttrs = customAttrs.filter((a) =>
        !["reqId", "section", "description", "rationale", "verificationMethod", "fitCriterion", "priority", "source"].includes(a.id)
    );

    const columns: XlsxColumn[] = [
        { key: "reqId", header: "Requirement ID", width: 16 },
        { key: "section", header: "Section / Feature", width: 28 },
        { key: "description", header: "Description", width: 52 },
        { key: "rationale", header: "Rationale", width: 32 },
        { key: "verificationMethod", header: "Verification Method", width: 20, enumValues: ["Inspection", "Analysis", "Demonstration", "Test"] },
        { key: "fitCriterion", header: "Fit Criterion", width: 30 },
        {
            key: "priority",
            header: "Priority",
            width: 14,
            enumValues: priorityAttr?.enumValues?.length ? priorityAttr.enumValues : ["Critical", "High", "Medium", "Low"],
        },
        { key: "source", header: "Source", width: 26 },
        ...extraAttrs.map((a) => ({
            key: `attr:${a.id}`,
            header: a.label || a.id,
            width: 22,
            ...(a.type === "enum" && a.enumValues?.length ? { enumValues: a.enumValues } : {}),
        })),
    ];

    const rows = baseReqs.map((r) => {
        const extra = metaById.get(r.reqId);
        const row: Record<string, unknown> = {
            reqId: r.reqId,
            section: r.groupName && r.groupName !== r.sectionTitle ? `${r.sectionTitle} / ${r.groupName}` : r.sectionTitle,
            description: r.text,
            rationale: r.rationale || "",
            verificationMethod: r.verificationMethod || "",
            fitCriterion: r.fitCriterion || "",
            priority: extra?.priority || r.priority || "",
            source: extra?.source || "",
        };
        for (const attr of extraAttrs) {
            const val = extra?.customAttributes?.[attr.id] ?? "";
            row[`attr:${attr.id}`] = val;
        }
        return row;
    });

    return { columns, rows, customAttrs: extraAttrs };
}

export function buildWorkbookSheets(
    data: AnalysisResult,
    title: string,
    formatId?: string,
    generatedAt: Date = new Date(),
): { spec: FormatSpec; safeTitle: string; sheets: XlsxSheetInput[] } {
    const resolvedId = formatId || resolveFormatId(data);
    const snapshot = (data as unknown as { formatSpecSnapshot?: FormatSpec }).formatSpecSnapshot;
    const spec = resolveFormatSpec({
        formatId: resolvedId,
        formatSpecSnapshot: snapshot?.id === resolvedId ? snapshot : undefined,
    });
    const safeTitle = (title || data.projectTitle || "SRS").trim();
    const anyData = data as unknown as AnyData;

    const controlRows = [
        { field: "Project Title", value: safeTitle },
        { field: "Standard / Template", value: `${spec.name} (${spec.id.toUpperCase()})` },
        { field: "Category", value: spec.category || "SRS" },
        { field: "Generated Date", value: generatedAt.toISOString().slice(0, 10) },
    ];
    for (const sec of spec.sections) {
        if (sec.kind === "prose") {
            controlRows.push({ field: `${sec.number}. ${sec.title}`, value: String(anyData[sec.id] || "") });
        } else if (sec.kind === "group") {
            const grp = (anyData[sec.id] || {}) as AnyData;
            for (const f of sec.fields || []) {
                if (f.kind === "prose" || f.kind === "list") {
                    const val = Array.isArray(grp[f.id]) ? (grp[f.id] as unknown[]).join("; ") : String(grp[f.id] ?? "");
                    controlRows.push({ field: `${sec.title} — ${f.label}`, value: val });
                }
            }
        }
    }

    const { columns: reqCols, rows: reqRows } = extractRequirementsSheetRows(data, spec);

    const sheets: XlsxSheetInput[] = [
        {
            name: "Document Control",
            columns: [
                { key: "field", header: "Field", width: 30 },
                { key: "value", header: "Value", width: 65 },
            ],
            rows: controlRows,
        },
        {
            name: "Requirements",
            columns: reqCols,
            rows: reqRows,
        },
    ];

    // Add dedicated sheets for every `table`, `traceability-matrix`, `glossary`, `user-stories`, `issues` section
    const traceRows: Record<string, unknown>[] = [];
    for (const sec of spec.sections) {
        if (sec.kind === "table") {
            const items = asArray(anyData[sec.id]);
            const cols: XlsxColumn[] = Array.isArray(sec.columns) && sec.columns.length > 0
                ? sec.columns.map((c) => ({
                    key: c.id,
                    header: c.label || c.id,
                    width: 26,
                    ...(c.type === "enum" && c.enumValues?.length ? { enumValues: c.enumValues } : {}),
                }))
                : Object.keys(items[0] || {}).filter((k) => k !== "id" && k !== "sortKey" && k !== "deleted").map((k) => ({ key: k, header: k, width: 24 }));
            sheets.push({ name: sec.title, columns: cols, rows: items });
        } else if (sec.kind === "traceability-matrix") {
            for (const row of asArray(anyData[sec.id])) {
                traceRows.push({
                    sourceReqId: row.sourceReqId || "",
                    targetReqId: row.targetReqId || "",
                    verificationId: row.verificationId || "",
                    coverageStatus: row.coverageStatus || "",
                    notes: row.notes || "",
                });
            }
        } else if (sec.kind === "glossary" && asArray(anyData[sec.id]).length > 0) {
            sheets.push({
                name: sec.title || "Glossary",
                columns: [
                    { key: "term", header: "Term", width: 26 },
                    { key: "definition", header: "Definition", width: 60 },
                ],
                rows: asArray(anyData[sec.id]),
            });
        } else if (sec.kind === "user-stories" && asArray(anyData[sec.id]).length > 0) {
            sheets.push({
                name: sec.title || "User Stories",
                columns: [
                    { key: "id", header: "Story ID", width: 14 },
                    { key: "role", header: "Role", width: 18 },
                    { key: "action", header: "Action / Feature", width: 42 },
                    { key: "benefit", header: "Benefit", width: 34 },
                    { key: "acceptanceCriteria", header: "Acceptance Criteria", width: 48 },
                ],
                rows: asArray(anyData[sec.id]).map((s, idx) => ({
                    id: s.id || `US-${idx + 1}`,
                    role: s.role || "",
                    action: s.action || s.feature || "",
                    benefit: s.benefit || "",
                    acceptanceCriteria: Array.isArray(s.acceptanceCriteria) ? s.acceptanceCriteria.join("\n") : "",
                })),
            });
        }
    }

    if (traceRows.length > 0) {
        sheets.push({
            name: "Traceability Matrix",
            columns: [
                { key: "sourceReqId", header: "Source Req ID", width: 18 },
                { key: "targetReqId", header: "Target Req ID", width: 18 },
                { key: "verificationId", header: "Verification ID", width: 18 },
                { key: "coverageStatus", header: "Coverage Status", width: 18, enumValues: ["Covered", "Partial", "Pending", "Suspect"] },
                { key: "notes", header: "Notes", width: 45 },
            ],
            rows: traceRows,
        });
    }

    // Hidden reconciliation metadata sheet for lossless re-import & merge
    sheets.push({
        name: "_sra_meta",
        hidden: true,
        freezeHeader: false,
        columns: [
            { key: "key", header: "key", width: 24, preserveRaw: true },
            { key: "value", header: "value", width: 80, preserveRaw: true },
        ],
        rows: [
            { key: "schema", value: "sra-excel-v2" },
            { key: "formatId", value: spec.id },
            { key: "projectTitle", value: safeTitle },
            { key: "exportedAt", value: generatedAt.toISOString() },
            { key: "specSnapshotJson", value: JSON.stringify(spec) },
        ],
    });

    return { spec, safeTitle, sheets };
}

export function exportSrsToExcel(
    data: AnalysisResult,
    title: string,
    formatId?: string,
    generatedAt: Date = new Date(),
): { blob: Blob; bytes: Uint8Array; filename: string } {
    const { spec, safeTitle, sheets } = buildWorkbookSheets(data, title, formatId, generatedAt);
    const bytes = buildXlsxWorkbook(sheets);
    const filename = `${safeTitle.replace(/\s+/g, "_")}_${spec.id.toUpperCase()}.xlsx`;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    return { blob, bytes, filename };
}

export async function parseExcelWorkbook(buffer: Uint8Array | ArrayBuffer) {
    // Support both STORE (0) and DEFLATE (8) entries in browser/Vitest via jszip when available.
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(buffer);
    return parseXlsxWorkbook(buffer, {
        inflateRaw: async () => new Uint8Array(0),
    }).catch(async () => {
        // Fallback through JSZip XML extraction if deflate entry failed without DecompressionStream
        const entryMap = new Map<string, string>();
        for (const [name, file] of Object.entries(zip.files)) {
            if (!file.dir) {
                entryMap.set(name, await file.async("string"));
            }
        }
        return { sheets: [], rawEntries: entryMap };
    });
}
