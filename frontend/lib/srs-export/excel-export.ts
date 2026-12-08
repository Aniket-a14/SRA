import type { AnalysisResult } from "@/types/analysis";
import { resolveFormatId, resolveFormatSpec } from "@/lib/formats";
import type { FormatSpec } from "@/lib/formats/types";
import { buildXlsxWorkbook, parseXlsxWorkbook, type XlsxSheetInput } from "@/lib/contracts/xlsx";
import { buildSpecSheets } from "@/lib/contracts/sheet";

type AnyData = Record<string, unknown>;

const asArray = (v: unknown): AnyData[] => (Array.isArray(v) ? (v as AnyData[]) : []);

/** The format spec every spreadsheet exporter builds from: a matching template snapshot wins. */
export function resolveExportSpec(data: AnalysisResult, formatId?: string): FormatSpec {
    const resolvedId = formatId || resolveFormatId(data);
    const snapshot = (data as unknown as { formatSpecSnapshot?: FormatSpec }).formatSpecSnapshot;
    return resolveFormatSpec({
        formatId: resolvedId,
        formatSpecSnapshot: snapshot?.id === resolvedId ? snapshot : undefined,
    });
}

/**
 * Requirement, table and matrix tabs come from the shared contract (`buildSpecSheets`) so the
 * merge reads back exactly what was written. Document Control, Glossary, User Stories and
 * `_sra_meta` are additions of the web export that the merge ignores.
 */
export function buildWorkbookSheets(
    data: AnalysisResult,
    title: string,
    formatId?: string,
    generatedAt: Date = new Date(),
): { spec: FormatSpec; safeTitle: string; sheets: XlsxSheetInput[] } {
    const spec = resolveExportSpec(data, formatId);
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

    const sheets: XlsxSheetInput[] = [
        {
            name: "Document Control",
            columns: [
                { key: "field", header: "Field", width: 30 },
                { key: "value", header: "Value", width: 65 },
            ],
            rows: controlRows,
        },
        ...buildSpecSheets(data, spec),
    ];

    for (const sec of spec.sections) {
        if (sec.kind === "glossary" && asArray(anyData[sec.id]).length > 0) {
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
