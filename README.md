<p align="center">
  <a href="https://sra-xi.vercel.app">
    <img src="./assets/logo.png" alt="SRA" width="96" height="96">
  </a>
</p>

<h1 align="center">SRA: Smart Requirements Analyzer</h1>

<p align="center">
  Requirements documents you can ship. Drafted, checked, and traced to your code.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/sra-srs-cli"><img alt="npm version" src="https://img.shields.io/npm/v/sra-srs-cli?style=flat-square&label=cli"></a>
  <a href="https://www.npmjs.com/package/sra-srs-cli"><img alt="npm downloads" src="https://img.shields.io/npm/dm/sra-srs-cli?style=flat-square"></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square"></a>
  <img alt="Node 26 or newer" src="https://img.shields.io/badge/node-%E2%89%A526-339933?style=flat-square">
  <a href="https://github.com/sra-labs/SRA/issues"><img alt="Issues" src="https://img.shields.io/github/issues/sra-labs/SRA?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://sra-xi.vercel.app">Website</a> ·
  <a href="#the-command-line-tool">CLI</a> ·
  <a href="./openapi/openapi.yaml">API</a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/sra-labs/SRA/discussions">Discussions</a> ·
  <a href="https://github.com/sra-labs/SRA/issues">Issues</a>
</p>

<p align="center">
  <img src="./assets/overview.png" alt="The SRA home page" width="860">
</p>

---

SRA turns rough notes or an old specification into a clear, reviewed requirements document. You
pick an industry standard or your own company template. SRA writes the document, checks it,
gives every requirement one stable ID, and keeps the document matched to the code that
implements it.

## What you get

- **A finished document, not an outline.** Describe the system in plain words, or upload an
  existing file. SRA drafts every section and checks the result before you see it.
- **The format you already use.** Standards and templates, listed below. Regulated teams can
  generate linked document sets from one brief.
- **One ID per requirement.** Every requirement is numbered once, in the form your format uses,
  and links to the document it came from.
- **Traceability to code.** The CLI shows which files implement each requirement and which
  requirements a change would touch.
- **Your own AI key.** Use Google Gemini, OpenAI, Anthropic Claude, xAI Grok or Groq. SRA does
  not resell model access.
- **Review and approval.** Comment on a section, request changes, and freeze an approved version
  as a baseline.
- **Teams and organizations.** Shared projects, roles, organization templates and an audit log.
- **Your tools.** Export to Word, PDF, Markdown, spreadsheets (XLSX, CSV) and ReqIF. Let Codex,
  Claude Code or Cursor read the specification over MCP.

### Formats

| Format | Use it for |
|---|---|
| IEEE 830 | The classic software requirements specification. |
| ISO/IEC/IEEE 29148 | Requirements with rationale, source and verification method. |
| Volere | Use-case driven requirement shells with measurable fit criteria. |
| Agile PRD | Product requirements with personas, user stories and release slices. |
| Validation document sets | Linked user requirements, functional requirements, design and test documents with a traceability matrix. |
| Your own template | Turn an existing company document into a template for your organization. |

## Get started

1. Sign in at [sra-xi.vercel.app](https://sra-xi.vercel.app).
2. Add a key for your AI provider in Settings.
3. Start a new analysis: describe the system or upload a file, and choose a format.
4. Review the draft, answer any questions it raises, and export.

## The command line tool

The `sra` tool links a source repository to a specification on SRA.

```bash
npm install -g sra-srs-cli      # needs Node.js 26 or newer
sra doctor                      # checks your setup
sra auth login                  # sign in to your SRA account
```

Three ways to start:

```bash
sra analyze requirements.md --format iso29148   # from prose or an existing document
sra reverse --notes "Internal billing tool."    # from code that already exists
sra init && sra check --suggest                 # link a repo to a specification, then trace it
```

| Area | Commands |
|---|---|
| Write | `analyze`, `reverse`, `resume`, `generate` |
| Keep in step | `sync`, `check`, `review`, `push`, `impact` |
| Move documents | `export`, `import`, `templates`, `issues` |
| Team | `projects`, `teams`, `orgs`, `suites`, `baseline`, `comments` |
| Setup | `auth`, `providers`, `keys`, `doctor`, `hook`, `mcp-setup` |

Every command and option is documented in [`cli/README.md`](./cli/README.md). Read-only commands
accept `--json` for scripting, and CI can authenticate with the `SRA_API_KEY` environment
variable.

## API

The [OpenAPI description](./openapi/openapi.yaml) covers part of the SRA API and grows over time.
The CLI source in [`cli/`](./cli) is a working client you can read.

## What is in this repository

| Path | What it holds |
|---|---|
| [`cli/`](./cli) | Source of the `sra` command line tool, published on npm as [`sra-srs-cli`](https://www.npmjs.com/package/sra-srs-cli). |
| [`openapi/`](./openapi) | OpenAPI description of the API. |
| [`CHANGELOG.md`](./CHANGELOG.md) | Release notes, the same as on the website. |
| [`assets/`](./assets) | Images used in this documentation. |

The SRA web app and backend are developed in a private repository and are not published here.

## Support and feedback

- **A question or an idea:** start a [discussion](https://github.com/sra-labs/SRA/discussions).
  Answers there help the next person too.
- **A bug:** [open an issue](https://github.com/sra-labs/SRA/issues/new/choose) and include the
  version from `sra --version` and what you expected.
- **A feature request:** open an issue and describe the problem it would solve.
- **A security problem:** follow [SECURITY.md](./SECURITY.md). Please do not open a public issue.

## Contributing

This repository mirrors the CLI and the API description from our private monorepo, so code
changes are made there. Issues are read and acted on. If you have a fix in mind, describe it in
an issue and we will work it in. See [CONTRIBUTING.md](./CONTRIBUTING.md) for the details and
the [Code of Conduct](./CODE_OF_CONDUCT.md).

## License

[MIT](./LICENSE). It applies to what is in this repository only. The SRA service is provided
under its [Terms of Service](https://sra-xi.vercel.app/terms).
