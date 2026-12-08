import type { AnalysisResult } from "@/types/analysis";
import { serializeReqIf } from "@/lib/contracts/reqif";
import { buildReqIfPayload } from "@/lib/contracts/sheet";
import { resolveExportSpec } from "./excel-export";

export function exportSrsToReqIf(
    data: AnalysisResult,
    title: string,
    formatId?: string,
): { xml: string; filename: string } {
    const spec = resolveExportSpec(data, formatId);
    const safeTitle = (title || data.projectTitle || "SRS").trim();

    const xml = serializeReqIf({
        identifier: `sra-${spec.id}`,
        projectTitle: safeTitle,
        formatName: spec.name,
        ...buildReqIfPayload(data, spec),
    });

    const filename = `${safeTitle.replace(/\s+/g, "_")}_${spec.id.toUpperCase()}.reqif`;
    return { xml, filename };
}
