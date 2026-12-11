import { describe, expect, it } from "vitest"
import { describePickerQuota, describeQuota, type ModelQuota } from "./model-quota"

const base: ModelQuota = {
    provider: "GEMINI",
    modelName: "gemini-flash",
    source: "PROVIDER",
    requestLimit: 20,
    requestsRemaining: 20,
    tokensRemaining: null,
    requestsUsed: 0,
    isExhausted: false,
    resetsAt: null,
    lastErrorText: null,
}

describe("describePickerQuota", () => {
    it("says nothing for a model that still has quota, whatever the source reports", () => {
        expect(describePickerQuota(base)).toBeNull()
        expect(describePickerQuota({ ...base, requestsRemaining: 3 })).toBeNull()
        expect(describePickerQuota({ ...base, source: "COUNTED", requestsRemaining: null, requestsUsed: 4 })).toBeNull()
        expect(describePickerQuota({ ...base, requestLimit: null, requestsRemaining: null })).toBeNull()
    })

    it("still says when a model is out of quota", () => {
        expect(describePickerQuota({ ...base, isExhausted: true, requestsRemaining: 0 })).toBe("No quota left")
    })

    it("includes the reset time for an exhausted model", () => {
        const resetsAt = new Date(Date.now() + 3 * 3600_000).toISOString()
        expect(describePickerQuota({ ...base, isExhausted: true, resetsAt })).toMatch(/^No quota left — resets in about \d+ hours?$/)
    })

    it("handles a model with no quota row", () => {
        expect(describePickerQuota(undefined)).toBeNull()
    })

    it("leaves the full count available to the Settings panel", () => {
        expect(describeQuota(base)).toBe("20 of 20 requests left")
    })
})
