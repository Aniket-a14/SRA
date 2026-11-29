import type { Analysis } from "@/types/analysis"

const ACTIVE_STATUSES = new Set(["PENDING", "IN_PROGRESS", "QUEUED"])

export function isActiveAnalysisStatus(status?: string) {
    return ACTIVE_STATUSES.has(status?.toUpperCase() ?? "")
}

export function getFailedAnalysisDraft(analysis?: Pick<Analysis, "status" | "resultQuality" | "resultJson">) {
    if (analysis?.status?.toUpperCase() === "FAILED" && analysis.resultQuality === "PARTIAL") {
        return analysis.resultJson
    }
}
