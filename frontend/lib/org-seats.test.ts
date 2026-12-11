import { describe, expect, it } from "vitest"
import { countOrgHeadcount, ORG_VIEWER_CAP } from "@/lib/org-seats"

describe("countOrgHeadcount", () => {
    it("keeps Auditors out of the paid people count, members and invites alike", () => {
        const members = [{ role: "OWNER" }, { role: "MEMBER" }, { role: "AUDITOR" }, { role: "AUDITOR" }]
        const invites = [{ role: "MEMBER" }, { role: "AUDITOR" }]
        expect(countOrgHeadcount(members, invites)).toEqual({ people: 3, viewers: 3 })
    })

    it("is empty for nothing and the cap is 30", () => {
        expect(countOrgHeadcount()).toEqual({ people: 0, viewers: 0 })
        expect(ORG_VIEWER_CAP).toBe(30)
    })
})
