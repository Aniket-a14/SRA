import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const read = (page: string) => readFileSync(join(process.cwd(), "app", page, "page.tsx"), "utf8").replace(/\s+/g, " ")

describe("public legal pages", () => {
    it.each(["privacy", "terms"])("%s carries no drafting notes", (page) => {
        expect(read(page)).not.toMatch(/reviewed by a lawyer|before (this page is published|publication)|with counsel|address above/i)
    })

    it("names every AI provider the product offers, and the indexing services", () => {
        const privacy = read("privacy")
        for (const name of ["Google", "OpenAI", "Anthropic", "xAI", "Groq", "Cloudflare"]) {
            expect(privacy).toContain(name)
        }
        expect(privacy).not.toMatch(/ip-api|Gemini embeddings/)
    })

    it("documents Dodo Payments as payment processor and Merchant of Record", () => {
        const terms = read("terms")
        expect(terms).toContain("Dodo Payments")
        expect(terms).toContain("Merchant of Record")
        expect(terms).toContain("Settings &gt; Manage billing")

        const privacy = read("privacy")
        expect(privacy).toContain("Dodo Payments processes payment details; SRA never sees or stores card numbers.")
    })
})
