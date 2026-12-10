import { describe, expect, it } from "vitest"
import { safeNextPath, withNext } from "@/lib/auth-next"

describe("auth next", () => {
    it("keeps the destination when moving from sign-in to sign-up", () => {
        expect(withNext("/auth/signup", "/settings/upgrade?cycle=annual")).toBe("/auth/signup?next=%2Fsettings%2Fupgrade%3Fcycle%3Dannual")
        expect(withNext("/auth/login?mode=org", "/projects")).toBe("/auth/login?mode=org&next=%2Fprojects")
        expect(withNext("/auth/signup", null)).toBe("/auth/signup")
    })

    it("never forwards a destination off this site", () => {
        for (const bad of ["https://evil.example", "//evil.example", "/\\evil.example", "settings", ""]) {
            expect(safeNextPath(bad)).toBeNull()
            expect(withNext("/auth/signup", bad)).toBe("/auth/signup")
        }
    })
})
