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
})
