import type { AnalysisResult } from "@/types/analysis";
import { serializeDelimitedTable } from "@/lib/contracts/spreadsheet";
import { buildRequirementSheet } from "@/lib/contracts/sheet";
import { resolveExportSpec } from "./excel-export";

export function exportSrsToCsv(
    data: AnalysisResult,
    title: string,
    formatId?: string,
    options: { delimiter?: "," | "\t" } = {},
): { text: string; filename: string } {
    const spec = resolveExportSpec(data, formatId);
    const safeTitle = (title || data.projectTitle || "SRS").trim();
    const { columns, rows } = buildRequirementSheet(data, spec);

    const delimiter = options.delimiter === "\t" ? "\t" : ",";
    const headers = columns.map((c) => c.header || c.key);
    const bodyRows = rows.map((row) => columns.map((c) => row[c.key] ?? ""));
    const text = serializeDelimitedTable(headers, bodyRows, { delimiter, bom: true });
    const ext = delimiter === "\t" ? "tsv" : "csv";
    const filename = `${safeTitle.replace(/\s+/g, "_")}_${spec.id.toUpperCase()}.${ext}`;

    return { text, filename };
}
