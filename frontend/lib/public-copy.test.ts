import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync } from "fs"
import path from "path"
import { DOCS_CATEGORIES } from "./docs-data"

/**
 * Pages read by people deciding whether to use SRA, or using it without writing code, say what
 * the product does for them, not what it is built from. The command line and API chapters are
 * for developers and are not covered here.
 */
const ROOT = path.join(__dirname, "..")

const INTERNAL = [
    /\b(?:Graph)?RAG\b/, /\bBYOK\b/, /\bTEI\b/, /\bCRDT\b/, /\bYjs\b/, /\bRBAC\b/, /\bpgvector\b/i,
    /\bPostgreSQL\b/i, /\bSupabase\b/i, /\bRedis\b/i, /\bQStash\b/i, /\bPrisma\b/i, /\bTerraform\b/i,
    /\bDocker\b/i, /\bCloudflare\b/i, /\bVercel\b(?!\.app)/i, /\bserverless\b/i, /\bSSRF\b/i, /\bSHA-?256\b/i,
    /\bGCM\b/, /\bmulti-agent\b/i, /\bmonorepo\b/i, /\bidempotent\b/i, /\bwebhook/i, /\bOpenRouter\b/i,
]

const files = (dir: string, suffix: string) =>
    readdirSync(path.join(ROOT, dir))
        .filter((file) => file.endsWith(suffix) && !file.endsWith(`.test${suffix}`))
        .map((file) => `${dir}/${file}`)

const PUBLIC_FILES = [
    ...files("components/landing", ".tsx"),
    ...files("content/changelog", ".mdx"),
    "content/pricing.ts",
    "components/pricing/pricing-view.tsx",
    "components/docs/docs-overview-client.tsx",
    "components/docs/docs-sidebar.tsx",
    "components/docs/docs-search.tsx",
    "components/seo/og-card.tsx",
    "app/pricing/page.tsx",
    "app/auth/login/page.tsx",
    "app/auth/signup/page.tsx",
    "lib/seo.ts",
]

const DEVELOPER_CHAPTERS = new Set(["cli", "mcp", "api"])

const offences = (text: string) =>
    text.split("\n").flatMap((line) =>
        /^\s*(import |\/\/|\*|\/\*)/.test(line)
            ? []
            : INTERNAL.filter((term) => term.test(line)).map((term) => `${term.source}: ${line.trim().slice(0, 120)}`)
    )

describe("public copy", () => {
    it("recognises the wording it exists to stop", () => {
        expect(offences("Hybrid GraphRAG on Cloudflare with AES-256-GCM")).not.toHaveLength(0)
        expect(offences("Use Grok or OpenRouter")).not.toHaveLength(0)
        expect(offences("Your key is stored encrypted")).toEqual([])
    })

    it.each(PUBLIC_FILES)("%s speaks to the reader", (file) => {
        expect(offences(readFileSync(path.join(ROOT, file), "utf8"))).toEqual([])
    })

    it.each(DOCS_CATEGORIES.filter((category) => !DEVELOPER_CHAPTERS.has(category.slug)).map((c) => [c.slug, c] as const))(
        "the %s docs chapter speaks to the reader",
        (_slug, category) => {
            expect(offences(JSON.stringify(category, null, 1))).toEqual([])
        }
    )

    it("has no chapter about how our own hosting is run", () => {
        expect(DOCS_CATEGORIES.map((category) => category.slug)).not.toContain("operations")
    })

    it("has no docs example that the CI secret scan reads as a real credential", () => {
        // The same patterns as .github/workflows/security-audit.yml, which failed on a
        // quoted placeholder in the command line chapter.
        const scan = /(?:password|api[_-]?key|secret|token)\s*=\s*['"][^'"]+['"]/i
        expect(scan.test('export SRA_API_KEY="<your key>"')).toBe(true)
        const hits = readFileSync(path.join(ROOT, "lib/docs-data.ts"), "utf8").split("\n").filter((line) => scan.test(line))
        expect(hits).toEqual([])
    })
})
