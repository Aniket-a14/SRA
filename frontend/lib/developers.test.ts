import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync } from "fs"
import path from "path"
import {
    CLI_GROUPS,
    CLI_WORKFLOWS,
    HOSTED_MCP_URL,
    INSTALL_COMMAND,
    KEY_SCOPES,
    MCP_CODEX_LOCAL,
    MCP_HOSTED_CODEX,
    MCP_HOSTED_CLAUDE_CODE,
    MCP_HOSTED_JSON,
    MCP_TOOLS,
    TROUBLESHOOTING,
} from "@/content/developers"
import { DOCS_CATEGORIES, getDocCategory } from "@/lib/docs-data"
import { buildSitemapEntries } from "@/lib/seo"

const REPO = path.join(__dirname, "../..")
const read = (file: string) => readFileSync(path.join(REPO, file), "utf8")

/** The tools the MCP server really registers, and the scope each one demands. */
function registeredTools() {
    const source = read("packages/mcp-server/src/index.js")
    return [...source.matchAll(/registerTool\(\s*'([a-z_]+)'/g)].map((m) => m[1])
}

describe("the developers page tells the truth about MCP", () => {
    it("lists exactly the tools the server registers", () => {
        expect(MCP_TOOLS.map((tool) => tool.name).sort()).toEqual(registeredTools().sort())
    })

    it("marks only the traceability tool as able to write", () => {
        const source = read("packages/mcp-server/src/index.js")
        // One tool picks 'write', and only when it is asked to record links.
        expect([...source.matchAll(/\? 'write' :/g)]).toHaveLength(1)
        expect(source).toMatch(/links && links\.length > 0 \? 'write' : 'read'/)
        expect([...source.matchAll(/requireScope\('read'\)/g)].length).toBe(registeredTools().length - 1)
        expect(MCP_TOOLS.filter((tool) => tool.note).map((tool) => tool.name)).toEqual(["sra_check_traceability"])
    })

    it("documents every tool in the docs chapter too", () => {
        const chapter = JSON.stringify(getDocCategory("mcp"))
        for (const tool of registeredTools()) expect(chapter).toContain(tool)
    })

    it("uses the same MCP address as the backend serves", () => {
        const app = read("backend/src/app.js")
        expect(app).toContain("'/api/v1/mcp'")
        expect(HOSTED_MCP_URL).toMatch(/\/api\/v1\/mcp$/)
        expect(JSON.parse(MCP_HOSTED_JSON.replace("\\${", "${")).mcpServers.sra.url).toBe(HOSTED_MCP_URL)
    })

    it("uses the production backend address the API chapter uses", () => {
        expect(JSON.stringify(getDocCategory("api"))).toContain(HOSTED_MCP_URL.replace("/mcp", "/analyze"))
    })
})

describe("the developers page tells the truth about the command line tool", () => {
    it("installs the package that is published", () => {
        const pkg = JSON.parse(read("cli/package.json"))
        expect(INSTALL_COMMAND).toBe(`npm install -g ${pkg.name}`)
        expect(getDocCategory("cli") && JSON.stringify(getDocCategory("cli"))).toContain(pkg.name)
    })

    it("names only command families that exist", () => {
        const cliSource = readdirSync(path.join(REPO, "cli/src"), { recursive: true })
            .map(String)
            .filter((file) => file.endsWith(".js"))
            .map((file) => read(`cli/src/${file}`))
            .join("\n")
        for (const group of CLI_GROUPS) {
            for (const name of group.commands.split(",").map((c) => c.trim())) {
                expect(cliSource, `${name} in "${group.title}"`).toMatch(new RegExp(`(?:command\\(|sub\\(program, )'${name}[ '\\[<|]`))
            }
        }
    })

    it("has a workflow for each of the four jobs, each with code to copy", () => {
        expect(CLI_WORKFLOWS.map((w) => w.id)).toEqual(["start", "sync", "ci", "hand-over"])
        for (const flow of CLI_WORKFLOWS) expect(flow.code.trim().length).toBeGreaterThan(0)
    })

    it("describes the same key scopes the backend accepts", () => {
        const schemas = read("backend/src/utils/validationSchemas.js")
        for (const row of KEY_SCOPES) expect(schemas).toContain(`'${row.scope}'`)
    })
})

describe("setup instructions stay safe to follow", () => {
    it("never tells CI to run sra doctor, which fails without an AI key", () => {
        const ci = CLI_WORKFLOWS.find((flow) => flow.id === "ci")!
        expect(ci.code).not.toMatch(/sra doctor/)
        expect(JSON.stringify(getDocCategory("cli"))).not.toMatch(/export SRA_API_KEY=paste_your_key_here\\nsra doctor/)
    })

    it("gives the hosted Claude Code command a key to send, and no bare placeholder first", () => {
        expect(MCP_HOSTED_CLAUDE_CODE.split("\n")[0]).toMatch(/^export SRA_API_KEY=/)
    })

    it("describes the approval step in both the page data and the docs chapter", () => {
        const chapter = JSON.stringify(getDocCategory("mcp"))
        expect(chapter).toMatch(/approve/i)
        expect(chapter).toContain("claude mcp list")
        expect(chapter).toContain("claude mcp remove sra")
        expect(TROUBLESHOOTING.some((item) => /approved first/i.test(item.fix))).toBe(true)
    })

    it("tells Codex users the real commands, and no longer says to trust the server in its MCP settings", () => {
        const chapter = JSON.stringify(getDocCategory("mcp"))
        expect(chapter).toContain("codex mcp add sra -- sra mcp")
        expect(chapter).toContain("codex mcp list")
        expect(chapter).toMatch(/codex mcp remove sra(?!-)/)
        expect(chapter).toMatch(/Codex[\s\S]{0,40}only reads[\s\S]{0,40}\.codex\/config\.toml[\s\S]{0,80}trust/)
        expect(chapter).toContain("--env SRA_API_KEY=your_key")
        expect(chapter).not.toMatch(/enable or trust/i)
        expect(TROUBLESHOOTING.map((item) => item.fix).join(" ")).not.toMatch(/enable or trust/i)
        expect(MCP_CODEX_LOCAL).toBe("codex mcp add sra -- sra mcp\ncodex mcp list")
    })

    it("keeps the hosted Codex command identical on the page and in the docs chapter", () => {
        expect(MCP_HOSTED_CODEX).toContain(HOSTED_MCP_URL)
        const lines = MCP_HOSTED_CODEX.split("\n")
        expect(lines[0]).toBe("export SRA_API_KEY=your_read_only_key")
        expect(MCP_HOSTED_CODEX).toContain("codex mcp add sra-hosted")
        expect(MCP_HOSTED_CODEX).toContain("--bearer-token-env-var SRA_API_KEY")
        // The docs chapter keeps the same command as a tab; compare it line by line (JSON.stringify escapes newlines).
        const chapter = JSON.stringify(getDocCategory("mcp"))
        for (const line of lines) expect(chapter).toContain(JSON.stringify(line).slice(1, -1))
        const view = read("frontend/components/developers/developers-view.tsx")
        expect(view).toContain("MCP_HOSTED_CODEX")
        expect(view).toContain("MCP_CODEX_LOCAL")
    })

    it("uses one wording for what admin can do", () => {
        const admin = KEY_SCOPES.find((row) => row.scope === "admin")!.allows
        expect(admin).toMatch(/creating or revoking API keys and AI keys/)
        expect(JSON.stringify(getDocCategory("mcp"))).toContain("creating or revoking API keys and AI keys")
    })
})

describe("site wiring", () => {
    it("is in the sitemap", () => {
        expect(buildSitemapEntries().map((entry) => entry.url).some((url) => url.endsWith("/developers"))).toBe(true)
    })

    it("has docs chapters that are numbered in order, once each", () => {
        const numbers = DOCS_CATEGORIES.map((category) => Number(category.title.match(/^(\d+)\./)?.[1]))
        expect(numbers).toEqual(numbers.map((_, index) => index + 1))
        expect(DOCS_CATEGORIES.map((category) => category.slug)).toContain("mcp")
    })

    it("links to the developers page from the footer and the navigation", () => {
        expect(read("frontend/components/landing/footer-section.tsx")).toContain('href: "/developers"')
        expect(read("frontend/components/landing/navigation.tsx")).toContain('href: "/developers"')
    })
})
