import { describe, expect, it } from "vitest"
import { describeDedicatedServer, orgBillingHref, orgServersHref, savesSetupDirectly } from "@/lib/dedicated-server"
import type { OrganizationRecord } from "@/types/organization"

const org = (billing: Record<string, unknown> | null, embeddings: Record<string, unknown> | null = null) =>
    ({ billing, policies: embeddings ? { embeddings } : {} }) as unknown as Pick<OrganizationRecord, "billing" | "policies">

describe("describeDedicatedServer", () => {
    it("has nothing to say when the plan has no dedicated server", () => {
        for (const o of [org(null), org({}), org({ dedicatedServerRegion: null }), null, undefined]) {
            expect(describeDedicatedServer(o)).toEqual({ owned: false, phase: "none", regionLabel: null, inUse: false, text: "" })
        }
    })

    it("says it is being set up, with the date when we have one", () => {
        const noDate = describeDedicatedServer(org({ dedicatedServerRegion: "EU" }))
        expect(noDate).toMatchObject({ owned: true, phase: "setting_up", regionLabel: "EU", inUse: false })
        expect(noDate.text).toMatch(/being set up by our team, usually within 24-48 hours\. Until then, search uses keywords only/)
        const dated = describeDedicatedServer(org({ dedicatedServerRegion: "APAC", estimatedReadyAt: "2026-12-12T10:00:00Z" }))
        expect(dated.regionLabel).toBe("Asia-Pacific")
        expect(dated.text).toMatch(/ready by 12 Dec 2026/)
        expect(describeDedicatedServer(org({ dedicatedServerRegion: "US", estimatedReadyAt: "garbage" })).text).toMatch(/usually within 24-48 hours/)
    })

    it("says it is ready once its address is saved, and whether search is using it", () => {
        const using = describeDedicatedServer(org({ dedicatedServerRegion: "INDIA" }, { mode: "zero_third_party_tei", opsManagedTeiUrl: "https://x.example.com" }))
        expect(using).toMatchObject({ phase: "ready", inUse: true, regionLabel: "India" })
        expect(using.text).toMatch(/set up and in use/)
        const idle = describeDedicatedServer(org({ dedicatedServerRegion: "US" }, { mode: "lexical_only", opsManagedTeiUrl: "https://x.example.com" }))
        expect(idle).toMatchObject({ phase: "ready", inUse: false })
        expect(idle.text).toMatch(/Choose "Private indexing server"/)
    })

    it("does not count a cancelled plan or a trial as having a server, even if a region is still on file", () => {
        for (const status of ["CANCELED", "TRIALING"]) {
            expect(describeDedicatedServer(org({ status, dedicatedServerRegion: "EU" }))).toMatchObject({ owned: false, phase: "none" })
        }
        expect(describeDedicatedServer(org({ status: "MANUAL", dedicatedServerRegion: "EU" }))).toMatchObject({ owned: true })
    })

    it("saves setup directly for every organization except one we run by hand", () => {
        for (const status of ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELED"] as const) {
            expect(savesSetupDirectly(org({ status }))).toBe(true)
        }
        expect(savesSetupDirectly(org({ status: "MANUAL" }))).toBe(false)
        // No billing row yet (a new organization) is a trial.
        expect(savesSetupDirectly(org(null))).toBe(true)
        expect(savesSetupDirectly(null)).toBe(true)
    })

    it("builds the two links every page shares", () => {
        expect(orgBillingHref("acme bio")).toBe("/org/acme%20bio/settings#billing")
        expect(orgServersHref("acme-bio")).toBe("/org/acme-bio/settings/servers")
    })
})
