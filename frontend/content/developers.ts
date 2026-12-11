// What the /developers page says about the command line tool and the MCP server.
//
// Kept as data so tests can hold it to the truth: every command line shown must be one the
// CLI accepts (cli/tests/docs_examples.test.js), and the tool list must match the tools the
// MCP server registers (lib/developers.test.ts).

export const INSTALL_COMMAND = "npm install -g sra-srs-cli"
export const HOSTED_MCP_URL = "https://sra-backend-six.vercel.app/api/v1/mcp"
export const NPM_URL = "https://www.npmjs.com/package/sra-srs-cli"

export interface CliWorkflow {
    id: string
    label: string
    title: string
    body: string
    code: string
}

export const CLI_WORKFLOWS: CliWorkflow[] = [
    {
        id: "start",
        label: "Start",
        title: "Write a document from a brief or from code",
        body: "Sign in once, then point the tool at a Markdown file, a folder of code, or an existing Word or PDF document. Generate and reverse-engineer runs save the result next to your code; pass --link and run sra sync after importing.",
        code: `sra auth login
sra analyze brief.md --format ieee830
sra reverse --path ./src --format ieee830
sra import ./legacy-srs.docx --link && sra sync`,
    },
    {
        id: "sync",
        label: "Keep in sync",
        title: "Keep the document and the code connected",
        body: "Link a folder to a document, pull the latest version, and see which requirements have no code behind them, or which files a change touches.",
        code: `sra init
sra sync
sra check --deep
sra impact FR-04
sra push`,
    },
    {
        id: "ci",
        label: "In CI",
        title: "Fail a pull request that breaks a requirement",
        body: "Commit sra.spec.json in your repository (produced by sra sync). The check runs locally in CI without an API key and exits non-zero when a requirement has lost its link to the code.",
        code: `npm install -g sra-srs-cli
sra check --deep --strict`,
    },
    {
        id: "hand-over",
        label: "Hand over",
        title: "Give the work to other tools",
        body: "Export to Excel, CSV or ReqIF, create a backlog for your tracker, or generate OpenAPI, database and test drafts from the requirements.",
        code: `sra export --format xlsx
sra export --format reqif
sra issues export --format csv
sra generate`,
    },
]

export interface CliGroup {
    title: string
    commands: string
}

/** The command families, so a reader sees how much the tool covers before opening the reference. */
export const CLI_GROUPS: CliGroup[] = [
    { title: "Create", commands: "analyze, reverse, import, resume" },
    { title: "Connect to code", commands: "init, sync, status, check, impact, push, hook" },
    { title: "Review", commands: "review, baseline, comments, analysis" },
    { title: "Share", commands: "export, issues, generate, templates, formats" },
    { title: "Workspaces", commands: "projects, teams, orgs, suites, list, search" },
    { title: "Account", commands: "auth, keys, providers, usage, doctor" },
]

export type McpAccess = "read" | "write"

export interface McpTool {
    name: string
    does: string
    access: McpAccess
    /** Shown only for the one tool that can also write. */
    note?: string
}

export const MCP_TOOLS: McpTool[] = [
    { name: "sra_list_projects", does: "Your projects and their latest documents.", access: "read" },
    { name: "sra_get_spec", does: "A full document with its requirement IDs and approval state.", access: "read" },
    { name: "sra_search_graph", does: "The components and dependencies recorded for a project.", access: "read" },
    { name: "sra_get_impact", does: "What changing a requirement affects: other requirements, diagrams and repository files.", access: "read" },
    { name: "sra_generate_contracts", does: "OpenAPI, database schema and test drafts from the requirements.", access: "read" },
    {
        name: "sra_check_traceability",
        does: "The links between requirements and files.",
        access: "read",
        note: "Recording a new link needs a key with write access.",
    },
    { name: "sra_list_templates", does: "The document templates you can use.", access: "read" },
    { name: "sra_export_table", does: "A document as CSV, TSV, ReqIF or an Excel file.", access: "read" },
    { name: "sra_suite_traces", does: "The state of a validation document set and any links that no longer hold.", access: "read" },
]

export const MCP_LOCAL_SETUP = `sra auth login
sra mcp-setup`

export const MCP_HOSTED_CLAUDE_CODE = `claude mcp add --transport http sra ${HOSTED_MCP_URL} \\
  --header "Authorization: Bearer $SRA_API_KEY"`

export const MCP_HOSTED_JSON = `{
  "mcpServers": {
    "sra": {
      "type": "http",
      "url": "${HOSTED_MCP_URL}",
      "headers": { "Authorization": "Bearer \${SRA_API_KEY}" }
    }
  }
}`

export const MCP_PROMPTS = [
    "Which requirements does the login change touch, and in which files?",
    "List the requirements in the payments document that have no test linked.",
    "Draft the OpenAPI file for the booking requirements.",
    "Record that FR-12 is implemented in src/booking/cancel.ts.",
]

export interface KeyScope {
    scope: string
    allows: string
}

export const KEY_SCOPES: KeyScope[] = [
    { scope: "read", allows: "Read documents, search, export and check." },
    { scope: "write", allows: "Everything in read, plus recording links and pushing results." },
    { scope: "admin", allows: "Everything in write, plus deleting, invites, and managing keys." },
]

export interface Fix {
    problem: string
    fix: string
}

export const TROUBLESHOOTING: Fix[] = [
    {
        problem: "Nothing works and you are not sure why",
        fix: "Run sra doctor. It checks your Node version, your sign-in, the platform and your AI keys, and exits with an error if something is broken.",
    },
    {
        problem: "Unauthorized",
        fix: "The key has expired or been revoked. Run sra auth login again, or set a new SRA_API_KEY.",
    },
    {
        problem: "An analysis stopped",
        fix: "sra status shows why. Your work is kept: run sra resume, or sra resume --provider and --model to continue on a different model.",
    },
    {
        problem: "Generating needs an AI key",
        fix: "Add your own key under Settings, AI keys. Reading, checking and exporting do not need one.",
    },
    {
        problem: "The assistant cannot see the tools",
        fix: "Check that the folder has the config sra mcp-setup wrote, then restart the assistant so it reads it. For hosted HTTP JSON configs, replace ${SRA_API_KEY} with your key if your client does not expand variables in headers.",
    },
]
