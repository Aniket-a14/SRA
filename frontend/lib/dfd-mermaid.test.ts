import { describe, expect, it } from "vitest"
import { compileDfdLevelToMermaid, normalizeDfdLevels } from "./dfd-mermaid"

describe("dfd-mermaid compiler", () => {
    it("compiles Gane-Sarson nodes and flows into valid Mermaid flowchart syntax", () => {
        const mermaid = compileDfdLevelToMermaid({
            level: 0,
            nodes: [
                { id: "EE1", type: "external_entity", label: 'Customer "VIP" <Web>' },
                { id: "P0", type: "process", label: "Order Gateway" },
                { id: "D1", type: "data_store", label: "Orders DB" },
            ],
            flows: [
                { from: "EE1", to: "P0", label: "Checkout Payload" },
                { from: "P0", to: "D1", label: "Insert Order" },
                { from: "EE1", to: "NON_EXISTENT", label: "Ignored" },
            ],
        })

        expect(mermaid).toContain("flowchart LR")
        expect(mermaid).toContain(`EE1["EE1: Customer 'VIP' (Web)"]:::externalEntity`)
        expect(mermaid).toContain(`P0(["P0: Order Gateway"]):::processNode`)
        expect(mermaid).toContain(`D1[("D1: Orders DB")]:::dataStore`)
        expect(mermaid).toContain(`EE1 -->|"Checkout Payload"| P0`)
        expect(mermaid).not.toContain("NON_EXISTENT")
    })

    it("sanitizes dotted child IDs and reserved Mermaid keywords", () => {
        const mermaid = compileDfdLevelToMermaid({
            level: 2,
            direction: "TB",
            nodes: [
                { id: "end", type: "external_entity", label: "Gateway" },
                { id: "P1.1", type: "process", label: "Verify Signature" },
            ],
            flows: [{ from: "end", to: "P1.1", label: "Token" }],
        })

        expect(mermaid).toContain("flowchart TB")
        expect(mermaid).toContain("dfd_end")
        expect(mermaid).toContain('P1_1(["P1.1: Verify Signature"]):::processNode')
        expect(mermaid).toContain('dfd_end -->|"Token"| P1_1')
    })

    it("normalizes multi-level objects, legacy dfd_level_0/1 JSON, and plain Mermaid strings", () => {
        const multi = normalizeDfdLevels({
            dfd_level_2: {
                parentProcessId: "P1",
                nodes: [
                    { id: "P1.1", type: "process", label: "Hash Password" },
                    { id: "D1", type: "data_store", label: "Users" },
                ],
                flows: [{ from: "P1.1", to: "D1", label: "Lookup" }],
            },
            dfd_level_0: {
                nodes: [
                    { id: "EE1", type: "external_entity", label: "User" },
                    { id: "P0", type: "process", label: "Auth Service" },
                ],
                flows: [{ from: "EE1", to: "P0", label: "Credentials" }],
            },
            dfd_level_1: {
                nodes: [
                    { id: "P1", type: "process", label: "Authenticate" },
                    { id: "D1", type: "data_store", label: "Users" },
                ],
                flows: [{ from: "P1", to: "D1", label: "Query" }],
            },
        }, { direction: "LR" })

        expect(multi.map((l) => l.level)).toEqual([0, 1, 2])
        expect(multi.map((l) => l.exportKey)).toEqual(["dataFlowLevel0", "dataFlowLevel1", "dataFlowLevel2"])
        expect(multi[2].parentProcessId).toBe("P1")
        expect(multi[2].mermaidCode).toContain("flowchart LR")

        const legacyString = normalizeDfdLevels("graph TD\n  A[User] --> B[System]")
        expect(legacyString).toHaveLength(1)
        expect(legacyString[0].mermaidCode).toContain("flowchart TD")
    })

    it("preserves flows written with source/target aliases during level normalization", () => {
        const levels = normalizeDfdLevels({
            levels: [
                {
                    level: 0,
                    nodes: [
                        { id: "EE1", type: "external_entity", label: "Client" },
                        { id: "P0", type: "process", label: "Gateway" },
                    ],
                    flows: [{ source: "EE1", target: "P0", label: "Submit" }],
                },
            ],
        })

        expect(levels).toHaveLength(1)
        expect(levels[0].flows).toHaveLength(1)
        expect(levels[0].mermaidCode).toContain('EE1 -->|"Submit"| P0')
    })
})
