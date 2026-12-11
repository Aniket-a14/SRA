import { describe, expect, it } from "vitest"
import { authorizeBody, callbackUrl, expiryDate, parseAuthorizeRequest } from "@/lib/cli-authorize"

const CHALLENGE = "a".repeat(43)
const STATE = "0123456789abcdef0123456789abcdef"
const query = (extra: Record<string, string | null> = {}) => {
    const params = new URLSearchParams({
        port: "41234",
        state: STATE,
        challenge: CHALLENGE,
        name: "sra-cli on my laptop",
        scopes: "read,write",
        days: "90",
    })
    for (const [key, value] of Object.entries(extra)) {
        if (value === null) params.delete(key)
        else params.set(key, value)
    }
    return params
}
const reason = (extra: Record<string, string | null>) => {
    const result = parseAuthorizeRequest(query(extra))
    return result.ok ? null : result.reason
}

describe("parseAuthorizeRequest", () => {
    it("reads what the command line asked for", () => {
        expect(parseAuthorizeRequest(query())).toEqual({
            ok: true,
            request: { port: 41234, state: STATE, challenge: CHALLENGE, name: "sra-cli on my laptop", scopes: ["read", "write"], days: 90 },
        })
    })

    it("defaults to read, write and 90 days when the query leaves them out", () => {
        const result = parseAuthorizeRequest(query({ scopes: null, days: null }))
        expect(result).toMatchObject({ ok: true, request: { scopes: ["read", "write"], days: 90 } })
    })

    it("accepts admin only as an explicit scope and drops repeats", () => {
        const result = parseAuthorizeRequest(query({ scopes: "read,write,admin,admin" }))
        expect(result).toMatchObject({ ok: true, request: { scopes: ["read", "write", "admin"] } })
    })

    it.each([
        ["no port", { port: null }],
        ["a privileged port", { port: "80" }],
        ["a port past the range", { port: "70000" }],
        ["a port that is not a number", { port: "4x23" }],
        ["no state", { state: null }],
        ["a short state", { state: "abc" }],
        ["a state with odd characters", { state: `${STATE}<script>` }],
        ["no challenge", { challenge: null }],
        ["a short challenge", { challenge: "abc" }],
        ["no name", { name: null }],
        ["an overlong name", { name: "x".repeat(101) }],
        ["an unknown scope", { scopes: "read,root" }],
        ["an empty scope", { scopes: "" }],
        ["a lifetime of zero", { days: "0" }],
        ["a lifetime over a year", { days: "366" }],
        ["a lifetime that is not a number", { days: "soon" }],
    ])("rejects %s", (_label, extra) => {
        expect(reason(extra as Record<string, string | null>)).toEqual(expect.any(String))
    })
})

describe("callbackUrl", () => {
    it("returns to this computer only, on the CLI's port, carrying the code and state", () => {
        const url = new URL(callbackUrl({ port: 41234, state: STATE }, { code: "one time" }))
        expect(url.origin).toBe("http://127.0.0.1:41234")
        expect(url.pathname).toBe("/callback")
        expect(url.searchParams.get("code")).toBe("one time")
        expect(url.searchParams.get("state")).toBe(STATE)
    })

    it("reports a refusal as access_denied with no code", () => {
        const url = new URL(callbackUrl({ port: 41234, state: STATE }, { error: "access_denied" }))
        expect(url.searchParams.get("error")).toBe("access_denied")
        expect(url.searchParams.has("code")).toBe(false)
    })
})

describe("authorizeBody", () => {
    it("sends the challenge, name, scopes and lifetime, and keeps the state and port on this computer", () => {
        const parsed = parseAuthorizeRequest(query())
        if (!parsed.ok) throw new Error("fixture invalid")
        expect(authorizeBody(parsed.request)).toEqual({
            challenge: CHALLENGE,
            name: "sra-cli on my laptop",
            scopes: ["read", "write"],
            expiresInDays: 90,
        })
    })
})

describe("expiryDate", () => {
    it("names the day the key stops working", () => {
        expect(expiryDate(90, new Date("2026-12-11T12:00:00Z"))).toBe("11 March 2027")
    })
})
