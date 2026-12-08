import type { AnalysisResult } from "@/types/analysis";
import { resolveFormatId, resolveFormatSpec } from "@/lib/formats";
import type { FormatSpec } from "@/lib/formats/types";
import { serializeReqIf } from "@/lib/contracts/reqif";
import { extractRequirementsSheetRows } from "./excel-export";

export function exportSrsToReqIf(
    data: AnalysisResult,
    title: string,
    formatId?: string,
): { xml: string; filename: string } {
    const resolvedId = formatId || resolveFormatId(data);
    const snapshot = (data as unknown as { formatSpecSnapshot?: FormatSpec }).formatSpecSnapshot;
    const spec = resolveFormatSpec({
        formatId: resolvedId,
        formatSpecSnapshot: snapshot?.id === resolvedId ? snapshot : undefined,
    });
    const safeTitle = (title || data.projectTitle || "SRS").trim();
    const { rows, customAttrs } = extractRequirementsSheetRows(data, spec);

    const anyData = data as unknown as Record<string, unknown>;
    const relations: Array<{ sourceReqId: string; targetReqId: string; coverageStatus?: string }> = [];
    for (const sec of spec.sections) {
        if (sec.kind === "traceability-matrix" && Array.isArray(anyData[sec.id])) {
            for (const row of anyData[sec.id] as Array<Record<string, unknown>>) {
                if (row?.sourceReqId && row?.targetReqId) {
                    relations.push({
                        sourceReqId: String(row.sourceReqId),
                        targetReqId: String(row.targetReqId),
                        coverageStatus: row.coverageStatus ? String(row.coverageStatus) : undefined,
                    });
                }
            }
        }
    }

    const xml = serializeReqIf({
        identifier: `sra-${spec.id}`,
        projectTitle: safeTitle,
        formatName: spec.name,
        requirements: rows.map((r) => {
            const customAttributes: Record<string, unknown> = {};
            for (const attr of customAttrs) {
                customAttributes[attr.id] = r[`attr:${attr.id}`];
            }
            return {
                reqId: String(r.reqId || ""),
                sectionTitle: String(r.section || ""),
                description: String(r.description || ""),
                rationale: String(r.rationale || ""),
                verificationMethod: String(r.verificationMethod || ""),
                fitCriterion: String(r.fitCriterion || ""),
                priority: String(r.priority || ""),
                source: String(r.source || ""),
                customAttributes,
            };
        }),
        relations,
        customAttributeKeys: customAttrs.map((a) => a.id),
    });

    const filename = `${safeTitle.replace(/\s+/g, "_")}_${spec.id.toUpperCase()}.reqif`;
    return { xml, filename };
}
