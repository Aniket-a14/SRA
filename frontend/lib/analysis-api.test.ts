import { describe, expect, it, vi } from "vitest"
import { autoFixIssue, finalizeAnalysis, resumeAnalysis, runValidation, startAnalysis, updateAnalysis } from "./analysis-api"

describe("analysis actions", () => {
    it("routes authenticated actions through the refresh-aware client", async () => {
        const client = vi.fn().mockImplementation(async () => new Response(JSON.stringify({ data: { id: "id", status: "queued" } }), {
            status: 200, headers: { "Content-Type": "application/json" },
        }))
        await updateAnalysis("id", "expired", { metadata: {} }, client)
        await runValidation("id", "expired", client)
        await autoFixIssue("id", "expired", "issue", client)
        await startAnalysis("expired", { text: "brief" }, client)
        await finalizeAnalysis("id", "expired", client)
        await resumeAnalysis("id", "expired", undefined, client)
        expect(client).toHaveBeenCalledTimes(6)
    })
})
