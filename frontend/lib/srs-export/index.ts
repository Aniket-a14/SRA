import type { AnalysisResult } from "@/types/analysis";
import { generateSrsDocx } from "./generator";
import { captureDiagrams } from "./capture";
import { getFormatSpec, listFormatSpecs, resolveFormatId, resolveFormatSpec, DEFAULT_FORMAT_ID, type FormatSpec } from "@/lib/formats";

import { exportSrsToMarkdown } from "./markdown-export";
import { exportSrsToLatex } from "./latex-export";
import { exportSrsToPdf } from "./pdf-export";
import { openInOverleaf } from "./overleaf";
import { exportSrsToTypst } from "./typst-export";
import { exportSrsToExcel } from "./excel-export";
import { exportSrsToCsv } from "./csv-export";
import { exportSrsToReqIf } from "./reqif-export";
import {
    buildSuiteExportLineage,
    exportCombinedSuiteDossierPdf,
    exportCombinedSuiteDossierTex,
    exportSuiteAllPdfsZip,
} from "./suite-pdf-export";

export {
    listFormatSpecs as listFormats,
    getFormatSpec as getFormat,
    resolveFormatId,
    resolveFormatSpec,
    DEFAULT_FORMAT_ID,
    exportSrsToMarkdown,
    exportSrsToLatex,
    exportSrsToPdf,
    openInOverleaf,
    exportSrsToTypst,
    exportSrsToExcel,
    exportSrsToCsv,
    exportSrsToReqIf,
    buildSuiteExportLineage,
    exportCombinedSuiteDossierTex,
    exportCombinedSuiteDossierPdf,
    exportSuiteAllPdfsZip,
};
export type { FormatMeta as SrsFormatMeta } from "@/lib/formats";

/**
 * One-call SRS → editable Word export. Captures diagrams, renders the chosen format's template
 * from the format-shaped analysis data, and returns a .docx Blob (save it with file-saver).
 * If no formatId is passed, the document's own formatId is used (falling back to IEEE).
 */
export async function exportSrsToDocx(
    data: AnalysisResult,
    title: string,
    formatId?: string,
): Promise<{ blob: Blob; filename: string }> {
    const resolvedId = formatId || resolveFormatId(data);
    const snapshot = (data as unknown as { formatSpecSnapshot?: FormatSpec }).formatSpecSnapshot;
    const spec = resolveFormatSpec({ formatId: resolvedId, formatSpecSnapshot: snapshot?.id === resolvedId ? snapshot : undefined });
    const images = await captureDiagrams(data);
    const blob = await generateSrsDocx(data, title, resolvedId, images);
    const safeTitle = (title || "SRS").replace(/\s+/g, "_");
    return { blob, filename: `${safeTitle}_${spec.id.toUpperCase()}.docx` };
}
