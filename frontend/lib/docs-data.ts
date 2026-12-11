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

The SRA CLI (\`sra-srs-cli\`) enables developers to integrate requirements engineering directly into their local development workflow and CI/CD pipelines.`,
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
                        content: `**On your machine: sign in with email and password**
\`\`\`bash
sra auth login
sra auth status
sra auth logout
\`\`\`
The password is exchanged for an API key with read and write access that expires after 90 days. The key is kept in \`~/.config/sra/credentials.json\`, readable only by you. Add \`--admin\` if you need to delete things, send invites or manage provider keys. \`sra auth logout\` revokes the key.

**Google or GitHub accounts: use a key from Settings**
\`\`\`bash
sra auth login --with-token
\`\`\`

**CI/CD: set an environment variable, no login step**
\`\`\`bash
export SRA_API_KEY=paste_your_key_here
sra doctor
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
\`\`\``,
                subsections: []
            },
            {
                id: "ci-cd-recipes",
                title: "CI/CD Pipeline Automation Recipes",
                summary: "Automate requirements traceability compliance in GitHub Actions and GitLab CI.",
                content: `### Continuous Requirements Verification (CRV)

Ensure no Pull Request merges without verifying that modified code complies with project requirements:`,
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
        id: "api",
        slug: "api",
        title: "5. REST API",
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
        title: "6. Security and Privacy",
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

**Shared knowledge (Personal and Pro)**: documents you finalize outside any team or organization become anonymous background for other people's drafts, and your drafts can learn from theirs. A shared passage is only read by the writing model: it is never listed, searched, shown or named, and it carries no title. It is sent to the AI provider of the person whose draft uses it. If you index with your own key, the words of a search are also sent to the shared indexing to find shared passages; turn off using shared knowledge to avoid that. Personal always shares. Pro can turn sharing off in **Settings**, which withdraws everything at once; anyone can stop their own drafts using shared knowledge. Team and Organization documents are never shared and stay inside the team or organization, which can still use shared knowledge for its own drafts (an organization can switch that off in its policies). People who belong to a team or organization do not share, even from their own projects, and neither do people who index with their own key.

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
        title: "7. Worked Examples",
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
