import { describe, expect, it } from "vitest"
import { getFailedAnalysisDraft, isActiveAnalysisStatus } from "./analysis-run-state"
import type { Analysis } from "@/types/analysis"

describe("analysis recovery state", () => {
    it.each(["PENDING", "IN_PROGRESS", "QUEUED"])("keeps tracking %s after resume", status => {
        expect(isActiveAnalysisStatus(status)).toBe(true)
    })

    it("exposes only a saved partial result on the failure screen", () => {
        const resultJson = { projectTitle: "Saved draft" } as NonNullable<Analysis["resultJson"]>
        expect(getFailedAnalysisDraft({ status: "FAILED", resultQuality: "PARTIAL", resultJson })).toBe(resultJson)
        expect(getFailedAnalysisDraft({ status: "FAILED", resultQuality: "NONE", resultJson })).toBeUndefined()
        expect(getFailedAnalysisDraft({ status: "PENDING", resultQuality: "PARTIAL", resultJson })).toBeUndefined()
    })
})
