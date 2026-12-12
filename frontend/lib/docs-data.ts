export interface DocSection {
    id: string
    title: string
    summary: string
    content: string
    subsections?: {
        id: string
        title: string
        content: string
        codeSnippet?: {
            language: string
            tabs?: {
                label: string
                language: string
                code: string
            }[]
            code?: string
        }
    }[]
}

export interface DocCategory {
    id: string
    slug: string
    title: string
    shortTitle?: string
    description: string
    icon: string
    badge?: string
    sections: DocSection[]
}

export const DOCS_CATEGORIES: DocCategory[] = [
    {
        id: "getting-started",
        slug: "getting-started",
        title: "1. Getting Started",
        shortTitle: "Getting Started",
        description: "What SRA does, how to produce your first specification, and how to add your AI provider key.",
        icon: "Sparkles",
        badge: "Start here",
        sections: [
            {
                id: "overview",
                title: "What SRA does",
                summary: "Turn rough notes into a requirements document your team can review, change and sign off.",
                content: `You describe what you want to build in your own words. SRA turns it into a structured requirements document in a recognised format, checks its quality, and helps you keep it up to date.

\`\`\`mermaid
flowchart LR
    Notes["Your notes"] --> Draft["Structured draft"]
    Draft --> Check["Quality check"]
    Check --> Review["Your team reviews and edits"]
    Review --> Sign["Approved version"]
    Sign --> Share["Export and share"]
\`\`\`

- **23 built-in document types**: IEEE 830, ISO/IEC/IEEE 29148, Volere, Agile PRD, validation, design, test, medical device and security documents, or your own template.
- **Work together**: edit at the same time, comment on sections and control who can change what.
- **Nothing gets lost**: every change keeps the earlier version.
- **Your AI, your key**: choose the provider you already use.`
            },
            {
                id: "quickstart",
                title: "Your first specification",
                summary: "From an empty account to a document you can download.",
                content: `1. **Sign in.** Use email, Google or GitHub. Choose **Organization** on the sign-in page if you are joining or creating a company workspace.
2. **Add your AI key** under **Settings** (organizations can set a shared key for everyone).
3. **Start a new analysis.** Type or paste your notes, or attach a document you already have.
4. **Pick a format.** If you are unsure, start with IEEE 830, or Agile PRD for a product team.
5. **Watch it being written.** Each step appears as it finishes. You can leave the page and come back.
6. **Review and refine.** Edit directly, or ask for changes in the chat.
7. **Approve and share.** Freeze the approved version, then download it as PDF, Word, Markdown and more.

Developers can do the same from a terminal. See [Command Line](/docs/cli).

> [!NOTE]
> A free Personal account can start 3 analyses in any 24 hours. Editing, commenting, chat changes and saved drafts do not count. Generating a whole document set, which needs Pro, Team or Organization, counts as one. Pro, Team and Organization have no daily limit, with a fair-use ceiling of 50 analyses in 24 hours and 10 running at once on one account. Inside a team or organization workspace, members are unlimited; their own private projects follow their own plan. A new organization is free for 7 days, then an owner activates a plan to keep starting new analyses.`
            },
            {
                id: "byok-setup",
                title: "Your AI provider key",
                summary: "SRA writes documents using your own account with an AI provider.",
                content: `Get a key from the provider's website, then add it under **Settings**, or paste it straight into **New analysis**. You pay the provider for what you use.

The quickest start is a free Gemini key: open [Google AI Studio](https://aistudio.google.com/app/apikey), sign in with your Google account, choose **Create API key**, and paste the key into SRA. On Google's free tier, Google may use what you send to improve its products, so use a paid key for confidential work.

> [!TIP]
> Want to see what SRA writes before you add a key? Until you add one, **New analysis** in your personal workspace offers **Open a sample document**, which opens a finished specification for a clinic booking system in your workspace. It does not count toward your daily limit, and you can edit or delete it.

| Provider | Where it fits |
| :--- | :--- |
| **Google Gemini** | A good first choice, with long documents handled well |
| **OpenAI** | Detailed technical documents |
| **Anthropic Claude** | Complex subject matter |
| **xAI Grok** | An alternative general model |
| **Groq** | Fast runs on open models |

> [!NOTE]
> Your key is stored encrypted and is never shown in full again. If a run needs a key you have not added, SRA tells you instead of using a different one.`
            }
        ]
    },
    {
        id: "pipeline",
        slug: "pipeline",
        title: "2. How Your Document Is Written",
        shortTitle: "How It Works",
        description: "The steps between your notes and a finished document, and how its quality is checked.",
        icon: "Cpu",
        badge: "Guide",
        sections: [
            {
                id: "pipeline-lifecycle",
                title: "The steps",
                summary: "A document is built in stages, so scope is settled before design and design before writing.",
                content: `| Step | What happens |
| :--- | :--- |
| **1. Understand** | Your notes are sorted into goals, users, features and limits |
| **2. Design** | A technical approach and diagrams are worked out |
| **3. Write** | The document is drafted in your chosen format |
| **4. Check** | The draft is scored, and weak sections are rewritten |
| **5. Your turn** | You review, edit and approve it |

A run usually takes a few minutes. It continues if you close the page. If it stops, for example because your provider limit was reached, you can resume from the last finished step.`
            },
            {
                id: "6cs-audit",
                title: "How quality is checked",
                summary: "Six questions asked of every draft.",
                content: `1. **Clear**: no vague words such as *"fast"* or *"user-friendly"* without a measure.
2. **Complete**: every section the format asks for is covered.
3. **Concise**: no padding or repeated requirements.
4. **Consistent**: no requirement contradicts another.
5. **Correct**: wording and diagrams are well formed.
6. **In context**: it matches what you actually asked for.

Two more checks compare the draft with your notes:

- **Numbers come from you.** A target such as *"within 5 seconds"* or *"99.9% uptime"* that is not in your notes is removed, or kept and marked as an assumption to confirm with your stakeholders.
- **Nothing is turned around or left out.** A rule that says the opposite of your notes, or an action your notes depend on that has no requirement, is sent back for a rewrite.

A draft that still falls short after its rewrites is labelled **Needs work**, with the reasons listed, so you can see what to fix instead of a score alone.

A check like this catches many problems, but not all of them. Have someone who knows the subject read the document before you rely on it.`
            }
        ]
    },
    {
        id: "standards",
        slug: "standards",
        title: "3. Formats and Exports",
        shortTitle: "Formats & Exports",
        description: "Which writing format to choose, validation document sets, your own templates and download options.",
        icon: "FileText",
        badge: "Guide",
        sections: [
            {
                id: "standards-matrix",
                title: "Choosing a format",
                summary: "Four general formats for requirements, each suited to a different kind of team, plus 19 more document types.",
                content: `| Format | Who it suits | How requirements are written |
| :--- | :--- | :--- |
| **IEEE 830** | Teams that want a classic, widely known layout | *"The system shall..."* statements |
| **ISO/IEC/IEEE 29148** | Larger systems work with formal verification | Capabilities, limits and how each is verified |
| **Volere** | Teams that need a measurable test for every requirement | A card per requirement with its reason and fit criterion |
| **Agile PRD** | Product teams | Epics, user stories and acceptance criteria |

The library holds 23 types in all. Beyond these four it covers business requirements, high and low level design, architecture decision records, API contracts, master test plans, medical device software (IEC 62304), risk analysis (FMEA), electronic records assessments (Part 11), SOC 2 security and threat models.`,
                subsections: [
                    {
                        id: "volere-spec",
                        title: "What a Volere requirement contains",
                        content: `- A number and a type
- What is required, and why
- Who asked for it
- A **fit criterion**: a measurable test, such as *"99.9% of searches answer within 200 ms"*
- How it will be verified`
                    },
                    {
                        id: "agile-prd-spec",
                        title: "What an Agile PRD story looks like",
                        content: `- **Story**: *"As a [role], I want to [action], so that [benefit]."*
- **Acceptance scenario**:
\`\`\`gherkin
Scenario: Signing in with a one-time code
  Given a registered user on the sign-in page
  When they enter a correct password and code
  Then they arrive on their dashboard
\`\`\``
                    }
                ]
            },
            {
                id: "export-engine",
                title: "Downloading and sharing",
                summary: "Take your document wherever it needs to go.",
                content: `Downloads keep the format you wrote in and include your latest edits.

- **PDF**: for reading and signing
- **Word (.docx)**: for further editing
- **Markdown**: for wikis and code repositories
- **LaTeX and Overleaf**: for typeset documents
- **Typst**
- **ZIP**: everything, including diagrams`,
                subsections: [
                    {
                        id: "gxp-suites-and-templates",
                        title: "Validation document sets and your own templates",
                        content: `**Document sets** produce linked documents in one run. There are eight ready-made sets, covering validation work (user requirements URS, functional specification FRS, design specification DS, installation, operational and performance qualification IQ, OQ, PQ, and a traceability matrix RTM), a systems engineering V-model, agile product and API delivery, medical device software and risk, SOC 2 and security, and enterprise architecture. When an earlier document changes, the later ones that depend on it are marked for review.

**Your own template**: upload a Word or PDF template and SRA produces documents with your sections and headings. A template can be private, shared with a team, or shared with your organization.

**Existing documents** can be imported and then updated by describing the change you want.`
                    }
                ]
            }
        ]
    },
    {
        id: "cli",
        slug: "cli",
        title: "4. Command Line Tool",
        shortTitle: "Command Line",
        description: "For developers: install the command line tool, sign in, check code against requirements and run those checks in CI.",
        icon: "Terminal",
        badge: "Developers",
        sections: [
            {
                id: "cli-installation",
                title: "Installation and sign-in",
                summary: "Install the CLI, sign in from the terminal, and use API keys in CI.",
                content: `### Global CLI Setup

The SRA CLI (\`sra-srs-cli\`) enables developers to integrate requirements engineering directly into their local development workflow and CI/CD pipelines. Requires **Node.js 26 or newer**.`,
                subsections: [
                    {
                        id: "install-commands",
                        title: "Installation Commands",
                        content: `Install globally using your preferred package manager:`,
                        codeSnippet: {
                            language: "bash",
                            tabs: [
                                {
                                    label: "npm",
                                    language: "bash",
                                    code: `npm install -g sra-srs-cli\nsra --version`
                                },
                                {
                                    label: "pnpm",
                                    language: "bash",
                                    code: `pnpm add -g sra-srs-cli\nsra --version`
                                },
                                {
                                    label: "yarn",
                                    language: "bash",
                                    code: `yarn global add sra-srs-cli\nsra --version`
                                }
                            ]
                        }
                    },
                    {
                        id: "auth-methods",
                        title: "Authentication Methods",
                        content: `**On your machine: sign in with your browser**
\`\`\`bash
sra auth login --browser
sra auth status
sra auth logout
\`\`\`
This opens the SRA website. Sign in the way you normally do, with Google, GitHub or a password, and choose **Approve**. The command then stores an API key with read and write access that expires after 90 days, in \`~/.config/sra/credentials.json\`, readable only by you. Add \`--admin\` if you need to delete things, send invites, or create and revoke API keys and AI provider keys. \`sra auth logout\` revokes the key. If no browser opens, the command prints the link; it only works in a browser on the same computer.

Running \`sra auth login\` with no options asks which way you want to sign in.

**Email and password, for scripts**
\`\`\`bash
sra auth login --email you@example.com --password-stdin
\`\`\`

**No browser on the machine: use a key from Settings**
\`\`\`bash
sra auth login --with-token
\`\`\`

**CI/CD: set an environment variable, no login step**
\`\`\`bash
export SRA_API_KEY=paste_your_key_here
sra list
\`\`\``
                    }
                ]
            },
            {
                id: "cli-commands",
                title: "CLI Command Reference",
                summary: "Creating, checking, reviewing and sharing specifications from the terminal.",
                content: `### Command Catalog

Run \`sra --help\`, or \`sra <command> --help\`, for every option. All reading commands accept \`--json\`.

#### 1. Create a specification
\`\`\`bash
# From a brief; follows the pipeline until it finishes
sra analyze specs.md --format ieee830

# From code that already exists
sra reverse --path ./src --format ieee830

# From an existing Word, PDF, Excel, ReqIF or Markdown document
sra import ./legacy-srs.docx
\`\`\`

#### 2. Keep it connected to the code
\`\`\`bash
sra init                  # link this folder to an analysis
sra sync                  # pull the latest version into sra.spec.json
sra check                 # do the linked files exist?
sra check --deep          # do they still mention the requirement's own terms?
sra check --verify-tests  # are @sra-req tags backed by real tests?
sra push                  # send the results to the web workspace
sra impact REQ-012        # what a change to this requirement touches
\`\`\`

#### 3. Review and change documents
\`\`\`bash
sra analysis history
sra analysis evolve --change "Add SMS alerts" --dry-run
sra baseline submit --notes "Ready for QA"
sra comments list
sra export --format xlsx
\`\`\`

#### 4. Workspaces
\`\`\`bash
sra projects
sra teams list
sra orgs list
sra suites list
sra search "temperature alarm"
sra usage --days 7
\`\`\`

#### 5. Tickets and AI agents
\`\`\`bash
sra issues export --format csv
sra issues sync --dry-run
sra mcp-setup
\`\`\`

Setting up an assistant is covered in [AI Assistants](/docs/mcp).`,
                subsections: []
            },
            {
                id: "cli-reliability",
                title: "Scripts, failures and troubleshooting",
                summary: "Machine-readable output, what a failed run tells you, and checking your setup.",
                content: `### In scripts

Commands that print results take \`--json\`, and a command that fails sets a non-zero exit code, so a script or CI step can stop on it. \`sra check --strict\` exits with an error on any requirement with no link, a missing file or a broken link.

### When an analysis fails

The command prints why it stopped, in the platform's own words, for example that a key was rejected or a model ran out of quota. Your progress is kept.

\`\`\`bash
sra status                                     # shows the reason again
sra resume                                     # continue from where it stopped
sra resume --provider gemini --model <id>      # or continue on another model
\`\`\`

### Check your setup

\`sra doctor\` checks your Node version, whether you are signed in, that the platform is reachable, and that you have an AI key. It exits with an error when something is broken, and it counts a missing AI key as broken, even though reading, checking and exporting work without one. Do not gate a CI step on it unless that job generates documents.

### Settings the tool reads

| Setting | What it does |
| :--- | :--- |
| \`SRA_API_KEY\` | A key to use instead of a stored sign-in. Wins over everything else |
| \`SRA_BACKEND_URL\` | Use a different platform address |
| \`sra.config.json\` | Written by \`sra init\` in your project folder: the linked document and, optionally, a token or address |
| \`SRA_CONFIG_HOME\` | Where the stored sign-in lives, if not \`~/.config/sra\` |`,
                subsections: []
            },
            {
                id: "ci-cd-recipes",
                title: "CI/CD Pipeline Automation Recipes",
                summary: "Automate requirements traceability compliance in GitHub Actions and GitLab CI.",
                content: `### Continuous Requirements Verification (CRV)

Ensure no Pull Request merges without verifying that modified code complies with project requirements. Commit \`sra.spec.json\` (generated by \`sra sync\`) in the repository so CI can check traceability offline without an API key:`,
                subsections: [
                    {
                        id: "github-actions-recipe",
                        title: "GitHub Actions Workflow Recipe",
                        content: `Create \`.github/workflows/requirements-check.yml\`:`,
                        codeSnippet: {
                            language: "yaml",
                            tabs: [
                                {
                                    label: "GitHub Actions",
                                    language: "yaml",
                                    code: `name: Requirements Compliance Check\non: [pull_request]\n\njobs:\n  verify-traceability:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 26\n      - run: npm install -g sra-srs-cli\n      - name: Verify Requirements Traceability\n        run: |\n          sra check --deep --strict`
                                },
                                {
                                    label: "GitLab CI",
                                    language: "yaml",
                                    code: `stages:\n  - compliance\n\nrequirements_verification:\n  stage: compliance\n  image: node:26\n  script:\n    - npm install -g sra-srs-cli\n    - sra check --deep --strict\n  only:\n    - merge_requests`
                                }
                            ]
                        }
                    }
                ]
            }
        ]
    },
    {
        id: "mcp",
        slug: "mcp",
        title: "5. AI Assistants (MCP)",
        shortTitle: "AI Assistants",
        description: "For developers: let Claude Code, Cursor or Codex read your requirements, see what a change touches and record which file implements what.",
        icon: "Server",
        badge: "Developers",
        sections: [
            {
                id: "mcp-overview",
                title: "What an assistant can do",
                summary: "The tools an assistant gets, and what each one needs.",
                content: `SRA speaks the Model Context Protocol (MCP), the standard way for a coding assistant to call outside tools. Once connected, you can ask the assistant things like *"Which requirements does the login change touch, and in which files?"* and it asks SRA instead of guessing.

It uses the same account and the same documents as the web app. A summary page with setup in one screen is at [Command line and AI assistants](/developers).

#### The tools

| Tool | What it gives the assistant | Key needed |
| :--- | :--- | :--- |
| \`sra_list_projects\` | Your projects and their latest documents | read |
| \`sra_get_spec\` | A full document with requirement IDs and approval state | read |
| \`sra_search_graph\` | The components and dependencies recorded for a project | read |
| \`sra_get_impact\` | What changing a requirement affects: other requirements, diagrams and repository files | read |
| \`sra_generate_contracts\` | OpenAPI, database schema and test drafts from the requirements | read |
| \`sra_check_traceability\` | The links between requirements and files. Recording a new link needs write access | read, or write to record |
| \`sra_list_templates\` | The document templates you can use | read |
| \`sra_export_table\` | A document as CSV, TSV or ReqIF text, or an Excel file as base64 text | read |
| \`sra_suite_traces\` | The state of a validation document set and links that no longer hold | read |

#### What it cannot do
These tools cannot start an analysis, spend your AI quota, delete anything or change your account, and the only thing they can write is a link between a requirement and a file. The limit is this list of tools, not the key: the key is an ordinary API key, so use a read-only one unless the assistant needs to record links.

They need at least one document in your account to be useful.`,
                subsections: []
            },
            {
                id: "mcp-connect",
                title: "Connect an assistant",
                summary: "On your machine with one command, or over the web with an API key.",
                content: `There are two ways to connect. Pick the first unless the assistant runs somewhere other than your computer.`,
                subsections: [
                    {
                        id: "mcp-local",
                        title: "On your machine",
                        content: `Install the command line tool, sign in, and run \`sra mcp-setup\` in your project folder. It adds the configuration for Claude Code (\`.mcp.json\`), Cursor (\`.cursor/mcp.json\`) and Codex (\`.codex/config.toml\`). The assistant starts \`sra mcp\` itself and uses your sign-in, so no key is written into the project. All three files are written whichever assistant you use, and your other servers in them are kept.

**Then approve the server and check it.** A new project server has to be approved before it runs. In Claude Code, run \`claude\` in the folder, approve **sra**, then run \`claude mcp list\`: \`sra\` should show as connected, and you can ask *"List my SRA projects"*. In Cursor, enable the new server in its MCP settings and restart.

**Codex** only reads \`.codex/config.toml\` in a folder you have told it to trust, so the project file may do nothing. To add SRA once for every folder, run \`codex mcp add sra -- sra mcp\`, then \`codex mcp list\` to see it. Remove that global entry with \`codex mcp remove sra\`; the project file is removed by deleting its \`sra\` entry.

If the assistant cannot see your sign-in, set \`SRA_API_KEY\` in the environment it starts from. The Codex project file passes that variable through; for the global entry, add \`--env SRA_API_KEY=your_key\` to the \`codex mcp add\` command, which stores the key in Codex's own config.

**To remove it**, delete the \`sra\` entry from the config file, or in Codex run \`codex mcp remove sra\`.`,
                        codeSnippet: {
                            language: "bash",
                            code: `npm install -g sra-srs-cli
sra auth login
sra mcp-setup`
                        }
                    },
                    {
                        id: "mcp-hosted",
                        title: "Over the web",
                        content: `For an assistant that cannot run \`sra\`, connect to \`https://sra-backend-six.vercel.app/api/v1/mcp\` and send an API key as a bearer token. Create a read-only key under **Settings**, **API keys**, or with \`sra keys create assistant --scopes read\` (this needs \`sra auth login --admin\`), and put it in \`SRA_API_KEY\` first. Claude Code stores the key in its own configuration. Every request is independent, so there is no session to keep open. A request without a key, or with a revoked one, is answered with 401. If your client does not expand \`\${SRA_API_KEY}\` inside JSON headers, paste the key directly. Codex does not store the key. It reads \`SRA_API_KEY\` from the environment each time it starts, so set it in the shell you launch Codex from. To disconnect, run \`claude mcp remove sra\` (or \`codex mcp remove sra-hosted\`) and revoke the key under **Settings**.`,
                        codeSnippet: {
                            language: "bash",
                            tabs: [
                                {
                                    label: "Claude Code",
                                    language: "bash",
                                    code: `export SRA_API_KEY=your_read_only_key\nclaude mcp add --transport http sra \\\n  https://sra-backend-six.vercel.app/api/v1/mcp \\\n  --header "Authorization: Bearer $SRA_API_KEY"`
                                },
                                {
                                    label: "Codex",
                                    language: "bash",
                                    code: `export SRA_API_KEY=your_read_only_key\ncodex mcp add sra-hosted \\\n  --url https://sra-backend-six.vercel.app/api/v1/mcp \\\n  --bearer-token-env-var SRA_API_KEY`
                                },
                                {
                                    label: "Any client (JSON)",
                                    language: "json",
                                    code: `{\n  "mcpServers": {\n    "sra": {\n      "type": "http",\n      "url": "https://sra-backend-six.vercel.app/api/v1/mcp",\n      "headers": { "Authorization": "Bearer \${SRA_API_KEY}" }\n    }\n  }\n}`
                                }
                            ]
                        }
                    }
                ]
            },
            {
                id: "mcp-access",
                title: "Keys and what they allow",
                summary: "Give an assistant the smallest key that does the job.",
                content: `A key has one or more scopes:

| Scope | Allows |
| :--- | :--- |
| \`read\` | Read documents, search, export and check |
| \`write\` | Everything in read, plus recording links and pushing results |
| \`admin\` | Everything in write, plus deleting, invites, and creating or revoking API keys and AI keys |

For an assistant that only needs to look things up, use a read-only key. A call that needs more than the key allows is refused with *Missing required API key scope* (over HTTP) or *This API key lacks the "write" scope* (over local stdio), and the assistant sees that message.

A key made by \`sra auth login\` has read and write access and expires after 90 days. Make a read-only key with \`sra keys create assistant --scopes read\` after signing in with \`sra auth login --admin\`. Revoke any key under **Settings**, or with \`sra keys revoke\`.`,
                subsections: []
            },
            {
                id: "mcp-trouble",
                title: "When it does not work",
                summary: "The usual causes, and how to tell them apart.",
                content: `| What you see | Likely cause and fix |
| :--- | :--- |
| The assistant lists no SRA tools | A new project server has to be approved first. In Claude Code, run \`claude\` in the folder, approve **sra**, then check \`claude mcp list\`. In Cursor, enable the server in its MCP settings. In Codex, project config only loads in a trusted folder: run \`codex mcp list\`, and if \`sra\` is missing, run \`codex mcp add sra -- sra mcp\`. Also check the config file is in the folder you opened, then restart |
| *Unauthorized* on the local route | Your sign-in has expired or been revoked. Run \`sra auth login\` again, or set a new \`SRA_API_KEY\` |
| *Unauthorized* on the web route | The key in the header has expired or been revoked, or the client sent a literal \`\${SRA_API_KEY}\` without expanding it. Create a new key under **Settings**, **API keys**, and paste it into the header |
| *Missing required API key scope: "write"* or *lacks the "write" scope* | The key is read-only and the assistant tried to record a link. Use a key with write access |
| *Analysis not found* | The ID belongs to another account, or has been deleted. Ask the assistant to list your projects first |

Run \`sra doctor\` to check your Node version, sign-in and connection in one go. It reports an error until you have added an AI key, which the assistant tools do not need.`,
                subsections: []
            }
        ]
    },
    {
        id: "api",
        slug: "api",
        title: "6. REST API",
        shortTitle: "REST API",
        description: "For developers: how to authenticate, start an analysis, follow its progress and call the main endpoints.",
        icon: "Code",
        badge: "Developers",
        sections: [
            {
                id: "api-auth",
                title: "Authentication and responses",
                summary: "How to authenticate and what a response looks like.",
                content: `### Authentication Headers

Create an API key under **Settings**, then send it with every request:

\`\`\`http
Authorization: Bearer <YOUR_API_KEY>
Content-Type: application/json
\`\`\`

#### Responses
Responses have this shape:
\`\`\`json
{
  "success": true,
  "data": {
    "id": "dc71920c-14e2-4bf0-ab7c-211818f3206a",
    "status": "COMPLETED",
    "version": 1
  },
  "message": "Analysis retrieved successfully"
}
\`\`\``,
                subsections: []
            },
            {
                id: "endpoints-catalog",
                title: "Main endpoints",
                summary: "Starting an analysis, following progress, health, collaboration and organizations.",
                content: `All paths are under \`/api/v1\`.`,
                subsections: [
                    {
                        id: "post-analyze",
                        title: "Start an analysis: POST /api/v1/analyze",
                        content: `Queues an analysis and returns its \`id\`. \`text\` is your brief, up to 50,000 characters.`,
                        codeSnippet: {
                            language: "json",
                            tabs: [
                                {
                                    label: "cURL",
                                    language: "bash",
                                    code: `curl -X POST https://sra-backend-six.vercel.app/api/v1/analyze \\\n  -H "Authorization: Bearer $AUTH_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "text": "Design an automated incident response platform...",\n    "settings": { "format": "ieee830" }\n  }'`
                                },
                                {
                                    label: "TypeScript",
                                    language: "typescript",
                                    code: `const response = await fetch("https://sra-backend-six.vercel.app/api/v1/analyze", {\n  method: "POST",\n  headers: {\n    "Authorization": \`Bearer \${authToken}\`,\n    "Content-Type": "application/json"\n  },\n  body: JSON.stringify({\n    text: "Design an automated incident response platform...",\n    settings: { format: "ieee830" }\n  })\n});\nconst result = await response.json();`
                                },
                                {
                                    label: "Python",
                                    language: "python",
                                    code: `import requests\n\nres = requests.post(\n    "https://sra-backend-six.vercel.app/api/v1/analyze",\n    headers={"Authorization": f"Bearer {auth_token}"},\n    json={\n        "text": "Design an automated incident response platform...",\n        "settings": {"format": "ieee830"}\n    }\n)\ndata = res.json()`
                                }
                            ]
                        }
                    },
                    {
                        id: "get-stream",
                        title: "Follow progress: GET /api/v1/analyze/:id/stream",
                        content: `A stream of server-sent events. The last one has \`"terminal": true\`. The server also ends each stream after about four minutes, before the hosting time limit; if the body ends without a terminal event, the analysis is still running, so reconnect to the same URL (or poll \`GET /api/v1/analyze/:id\`) to keep following it.
\`\`\`http
GET /api/v1/analyze/dc71920c-14e2-4bf0-ab7c-211818f3206a/stream
Accept: text/event-stream
\`\`\`

\`\`\`text
data: {"stage":"product_owner","message":"Working out the scope and features..."}

data: {"stage":"architect","message":"Designing how the system fits together..."}

data: {"stage":"completed","message":"Analysis complete.","terminal":true,"status":"COMPLETED","resultQuality":"FULL"}
\`\`\``
                    },
                    {
                        id: "get-health",
                        title: "Service health: GET /api/health",
                        content: `No authentication needed.
\`\`\`json
{
  "success": true,
  "message": "System operational",
  "data": {
    "status": "UP",
    "timestamp": "2026-12-08T09:00:00.000Z",
    "services": {
      "embeddings": "CONFIGURED",
      "database": "UP"
    }
  }
}
\`\`\``
                    },
                    {
                        id: "collab-and-sharing",
                        title: "Editing together, comments and teams",
                        content: `- \`GET /api/v1/collab/:id/state\`: the current shared document, who is in it, and what you may do.
- \`POST /api/v1/collab/:id/sync\`: send edits. A \`409\` means the document was replaced or finalized; reload it.
- \`GET\`, \`POST\`, \`PATCH\`, \`DELETE /api/v1/collab/:id/comments\`: review comments on a section.
- \`GET /api/v1/collab/:id/stream\` and \`POST /api/v1/collab/:id/presence\`: live updates and who is online.
- \`/api/v1/teams\`: teams, members, invitations and the projects a team holds.`
                    },
                    {
                        id: "organizations-suites-and-templates",
                        title: "Organizations, document sets and templates",
                        content: `- \`POST /api/v1/auth/signup-organization\`: create an owner account and an organization together.
- \`/api/v1/organizations\`: members, roles, teams, provider keys and policies.
- \`/api/v1/suites\`: linked document sets, and the links that need another look after a change.
- \`POST /api/v1/templates/compile\` and \`/api/v1/templates\`: turn a Word or PDF template into a document type.
- \`/api/v1/mcp\` and \`/api/v1/integrations\`: coding assistants and GitHub Issues.`
                    }
                ]
            }
        ]
    },
    {
        id: "security",
        slug: "security",
        title: "7. Security and Privacy",
        shortTitle: "Security & Privacy",
        description: "Who can see your work, how your keys are protected, where your documents go and how to delete your data.",
        icon: "ShieldCheck",
        badge: "Guide",
        sections: [
            {
                id: "security-model",
                title: "Who can see your work",
                summary: "Private by default. Shared only with the people you add.",
                content: `- A personal analysis is visible to you alone.
- A project or team document is visible to its members. **Viewers** read, **editors** change, and **owners** also manage who has access.
- People outside a project cannot tell that it exists.
- Invitation links can be cancelled before they are used.
- Provider keys are encrypted (AES-256) and are never shown in full again.
- To write a document, your notes are sent to the AI provider you chose. Their terms apply to that step.`,
                subsections: [
                    {
                        id: "org-rbac-and-residency",
                        title: "Controls for organizations",
                        content: `**Roles**: owner, administrator, standards architect, approver, member and auditor.

**Where documents are indexed**: search and reuse depend on indexing your documents. An organization chooses how that happens:

| Choice | Does text go to an outside indexing service? |
| :--- | :--- |
| Keyword search only | No |
| Your own indexing server | No |
| Indexing server run for you | No |
| Your organization's OpenAI key | Yes, to OpenAI |
| Your organization's Gemini key | Yes, to Google |
| SRA's shared indexing | Yes, only if you turn it on |

This setting covers indexing only. Writing a document still uses your chosen AI provider.

**What is remembered**: when you finalize a document, every part of it is indexed for your later drafts: requirements, tables, text and diagrams, in every format. **Check your documents for personal details**: names are left as written, so remove any name or other detail you do not want indexed. Before indexing, SRA tries to remove email addresses, phone numbers, card numbers, IP addresses and national ID numbers in common formats. Unusual formats can be missed. The document itself is not changed. A new version replaces the earlier one in the index.

**Shared knowledge (Personal and Pro)**: requirement statements you finalize outside any team or organization become anonymous background for other people's drafts, and your drafts can learn from theirs. Since 12 December 2026 a statement is shared only after your AI provider has checked it and found no person named in it; that check can miss one. Tables, free text and diagrams are never shared. A shared passage is only read by the writing model: it is never listed, searched, shown or named, and it carries no title. It is sent to the AI provider of the person whose draft uses it. If you index with your own key, the words of a search are also sent to the shared indexing to find shared passages; turn off using shared knowledge to avoid that. On Personal, sharing is always on. Pro can turn sharing off in **Settings**, which withdraws everything at once; anyone can stop their own drafts using shared knowledge. Team and Organization documents are never shared and stay inside the team or organization, which can still use shared knowledge for its own drafts (an organization can switch that off in its policies). People who belong to a team or organization do not share, even from their own projects, and neither do people who index with their own key.

**Indexing your own work (outside an organization)**: on Pro and Team, in **Settings**, under AI providers, you can choose which of your own keys builds your search index: your Gemini key, your OpenAI key, or the shared indexing, which is the default. On the free plan the shared indexing is used: it indexes and finds your work the same way. The shared indexing sends text to an outside indexing service; your own key sends it to Google or OpenAI under your account instead. A key is tested when you choose it, and if it later stops working, search falls back to keywords, never to the shared indexing. Documents indexed before you switch are found by keyword search only. A document is stored with its original author's choice, even when a teammate finalizes or edits it. A teammate who regenerates a document searches with their own settings while doing so.`
                    },
                    {
                        id: "gdpr-compliance",
                        title: "Taking your data with you, or deleting it",
                        content: `Under **Settings** you can download your profile, projects, analyses and chat history, or delete your account.

Deleting signs you out everywhere at once. Your data is permanently erased after 30 days. Until then, an account with a password can be restored from the sign-in page.`
                    }
                ]
            }
        ]
    },
    {
        id: "recipes",
        slug: "recipes",
        title: "8. Worked Examples",
        shortTitle: "Examples",
        description: "Step-by-step examples: a large system, software that already exists, and a regulated validation project.",
        icon: "BookOpen",
        badge: "Examples",
        sections: [
            {
                id: "microservices-recipe",
                title: "A system made of several services",
                summary: "Describe the parts and how they talk, and get interface requirements and diagrams.",
                content: `1. In your notes, name each part of the system and the messages they exchange.
2. Choose **ISO/IEC/IEEE 29148** so each interface has a stated way to verify it.
3. Review the diagrams that come with the draft and correct anything missing.
4. Download as Word or PDF for your design review.`
            },
            {
                id: "legacy-modernization",
                title: "Software that was never documented",
                summary: "For developers: write a specification from an existing codebase.",
                content: `1. Open the project folder in a terminal.
2. Run \`sra reverse --dry-run\` to see what would be sent.
3. Run \`sra reverse --format ieee830\` to produce the specification.
4. Read it with someone who knows the system. It describes what the code appears to do, which may not be what was intended.
5. Run \`sra check --deep\` to see which requirements are linked to files.`
            },
            {
                id: "gamp5-org-residency",
                title: "A regulated validation project",
                summary: "Set up an organization, keep indexing in-house and produce a linked validation set.",
                content: `1. On the sign-in page choose **Organization**, then register your organization.
2. Under **Policies**, choose an indexing option that sends nothing outside.
3. Upload your company's Word or PDF templates if you have them.
4. Create a validation document set, then generate URS, FRS, DS, IQ, OQ, PQ and the traceability matrix in order.
5. Have an approver freeze each stage before you start the next.`
            }
        ]
    }
]

export function getDocCategory(slug: string): DocCategory | undefined {
    return DOCS_CATEGORIES.find(c => c.slug === slug)
}

export function getAllDocCategories(): DocCategory[] {
    return DOCS_CATEGORIES
}
