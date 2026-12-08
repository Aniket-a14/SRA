import { describe, expect, it } from "vitest"
import { actionLabel } from "@/components/audit-log-viewer"

describe("activity event names", () => {
    it("reads as words, including events with no written label", () => {
        expect(actionLabel("CREATE_ANALYSIS")).toBe("Analysis created")
        expect(actionLabel("EXPORT_DATA")).toBe("Data exported")
        expect(actionLabel("API_KEY_REVOKED")).toBe("Api key revoked")
    })
})
