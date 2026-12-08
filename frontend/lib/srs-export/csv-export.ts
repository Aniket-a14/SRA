import type { AnalysisResult } from "@/types/analysis";
import { resolveFormatId, resolveFormatSpec } from "@/lib/formats";
import type { FormatSpec } from "@/lib/formats/types";
import { serializeDelimitedTable } from "@/lib/contracts/spreadsheet";
import { extractRequirementsSheetRows } from "./excel-export";

export function exportSrsToCsv(
    data: AnalysisResult,
    title: string,
    formatId?: string,
    options: { delimiter?: "," | "\t" } = {},
): { text: string; filename: string } {
    const resolvedId = formatId || resolveFormatId(data);
    const snapshot = (data as unknown as { formatSpecSnapshot?: FormatSpec }).formatSpecSnapshot;
    const spec = resolveFormatSpec({
        formatId: resolvedId,
        formatSpecSnapshot: snapshot?.id === resolvedId ? snapshot : undefined,
    });
    const safeTitle = (title || data.projectTitle || "SRS").trim();
    const { columns, rows } = extractRequirementsSheetRows(data, spec);

    const delimiter = options.delimiter === "\t" ? "\t" : ",";
    const headers = columns.map((c) => c.header || c.key);
    const bodyRows = rows.map((row) => columns.map((c) => row[c.key] ?? ""));
    const text = serializeDelimitedTable(headers, bodyRows, { delimiter, bom: true });
    const ext = delimiter === "\t" ? "tsv" : "csv";
    const filename = `${safeTitle.replace(/\s+/g, "_")}_${spec.id.toUpperCase()}.${ext}`;

    return { text, filename };
}
