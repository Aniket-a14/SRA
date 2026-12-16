<p align="center">
  <a href="https://sra-xi.vercel.app">
    <img src="https://raw.githubusercontent.com/sra-labs/SRA/main/assets/logo.png" alt="SRA" width="80" height="80">
  </a>
</p>

<h1 align="center">SRA CLI</h1>

<p align="center">
  Bridge requirements and code. Generate, sync, trace and verify specifications from your terminal.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/sra-srs-cli"><img alt="npm version" src="https://img.shields.io/npm/v/sra-srs-cli?style=flat-square"></a>
  <a href="https://www.npmjs.com/package/sra-srs-cli"><img alt="npm downloads" src="https://img.shields.io/npm/dm/sra-srs-cli?style=flat-square"></a>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue?style=flat-square"></a>
  <img alt="Node 26 or newer" src="https://img.shields.io/badge/node-%E2%89%A526-339933?style=flat-square">
</p>

The SRA CLI connects a source repository to a Software Requirements Specification generated on
the [SRA platform](https://sra-xi.vercel.app). It can start an analysis, follow it live, pull the
resulting document down, trace requirements to the files that implement them, and publish that
traceability back, in either direction, including generating a specification *from* an existing
codebase.

---

## Installation

```bash
pnpm install -g sra-srs-cli     # global
pnpm dlx sra-srs-cli doctor     # or run without installing
```

### Prerequisites

- **Node.js** >= 26. `sra doctor` checks this.
- **An SRA account.** Sign in with `sra auth login` (below).
- **A provider API key configured on your account.** Generation is BYOK on every provider,
  including Gemini. The platform's own key funds embeddings only, so `analyze` and `reverse`
  cannot run without one. `sra doctor` reports whether you have one.

---

## Signing in

```bash
sra auth login                 # asks how: your browser, email and password, or a pasted key
sra auth login --browser       # opens your browser; works for Google and GitHub accounts
sra auth status                # who am I, and where does the credential come from
sra auth logout                # revoke this machine's key and forget it
```

`sra auth login` ends with an API key (read and write, 90 days) stored in
`~/.config/sra/credentials.json`, readable only by you. With `--browser` you sign in on the
website the way you normally do, Google and GitHub included, and approve the command there; the CLI
never sees a password. With a password the key is exchanged for it, and the password is never
stored: there is no password flag, so it cannot end up in shell history.

`--browser` listens on a free port on `127.0.0.1` for one reply, and asks the website for a key
only after you approve. If no browser opens, it prints the link. The link works only in a browser
on the same computer. Over SSH, create a key under Settings and use `--with-token`.

| Option | Use |
|---|---|
| `--admin` | The key may also delete, invite and manage provider keys. |
| `--browser` | Approve in your browser. For Google, GitHub or password accounts. |
| `--no-open` | With `--browser`, print the link instead of opening it. |
| `--with-token` | Paste or pipe a key made under Settings. For machines without a browser. |
| `--email <email> --password-stdin` | Scripts: `pass show sra \| sra auth login --email you@example.com --password-stdin` |
| `--expires-in <days>` | Lifetime of the key (at most 365 with `--browser`). |

In CI, skip the login and set `SRA_API_KEY`. The order of precedence is environment variable,
then a `token` in `sra.config.json`, then the stored login. A stored key is only ever sent to
the platform that issued it.

`sra init` adds `sra.config.json` to `.gitignore` automatically. A key supplied through the
environment is never written to that file.

---

## Quick start

### Working from an existing specification

```bash
sra init                 # link this folder to an analysis
sra check --suggest      # propose which files implement each requirement
sra review               # approve or reject AI-generated requirements
sra push                 # publish traceability and decisions back
```

### Starting from prose

```bash
sra analyze requirements.md --format iso29148
```

### Starting from code that already exists

```bash
sra reverse --notes "Internal billing tool for the finance team."
```

---

## Commands

| Command | What it does |
|---|---|
| `sra init` | Links the folder to an analysis; writes `sra.config.json` and syncs. |
| `sra analyze [source]` | Starts an analysis from a file or stdin and follows it to completion. |
| `sra resume` | Resumes a failed or paused analysis from its checkpoint, optionally switching models. |
| `sra reverse` | Generates a specification from the codebase in this directory. |
| `sra sync` | Pulls the latest document into `sra.spec.json`. |
| `sra check` | Verifies requirements trace to files in the working tree. |
| `sra generate` | Generates OpenAPI, schema drafts, and test scaffolds from a specification. |
| `sra review` | Steps through requirements and records a human decision on each. |
| `sra push` | Publishes verification results and review decisions. |
| `sra status` | Shows the linked analysis; `--watch` follows a running one. |
| `sra providers` | Lists configured BYOK provider keys, discovered models, and live quota. |
| `sra list` / `sra projects` | Lists analyses / projects on the account. |
| `sra formats` | Shows the specification formats the platform can generate. |
| `sra doctor` | Diagnoses setup, credentials, connectivity and provider keys. |
| `sra impact [reqIds...]` | Shows what a change to a requirement touches. |
| `sra export` / `sra import <file>` | Writes XLSX, CSV, TSV or ReqIF / brings an existing document in. |
| `sra templates` | Lists templates, or compiles your own document into one. |
| `sra issues` | Exports a backlog, or syncs GitHub Issues. |
| `sra hook` | Installs a pre-commit hook or a GitHub Action. |
| `sra mcp` / `sra mcp-setup` | Serves the spec to coding agents over MCP / writes their config. |

### Account and sign-in

| Command | What it does |
|---|---|
| `sra auth login` / `sra auth logout` / `sra auth status` | Sign in, sign out, check. `sra whoami` is short for status. |
| `sra auth sessions` / `sra auth revoke-session <id>` | Signed-in devices. |
| `sra auth export` | Download the data held about your account. |
| `sra keys list` / `sra keys create <name>` / `sra keys revoke <id>` | API keys, for CI for example. |
| `sra providers add <provider>` / `sra providers verify <provider>` | Save or test a model provider key (read from a prompt or stdin). |
| `sra providers refresh <provider>` / `sra providers remove <provider>` | Re-read its models / delete it. |

### Documents

The id may be left out wherever the folder is linked with `sra init`.

| Command | What it does |
|---|---|
| `sra analysis show` / `sra analysis history` / `sra analysis diff <from> <to>` | Read a document and its versions. |
| `sra analysis evolve --change "..."` | New version from a change request; `--dry-run` previews. |
| `sra analysis regenerate --notes "..."` | New version from improvement notes. |
| `sra analysis validate` / `sra analysis auto-fix <issueId>` | Check a draft brief, and fix an issue in it. |
| `sra analysis chat "..."` / `sra analysis chat-history` | Ask about, or ask to change, the document. |
| `sra analysis finalize` / `sra analysis delete <id>` | Finalise a version / delete it. |
| `sra baseline status` / `sra baseline submit` | Approval state / send for review. |
| `sra baseline approve` / `sra baseline request-changes` / `sra baseline reopen` | Review decisions. |
| `sra comments list` / `sra comments add "..." --section <id>` | Review comments. |
| `sra comments resolve <id>` / `sra comments reopen <id>` / `sra comments delete <id>` | Manage a thread. |
| `sra search <query>` | Search analyses, projects and the knowledge base. |
| `sra usage` | Model calls and tokens. |

### Projects and teams

| Command | What it does |
|---|---|
| `sra projects create <name>` / `sra projects show <id>` | Create and read. |
| `sra projects rename <id> <name>` / `sra projects delete <id>` | Change and remove. |
| `sra projects members <id>` / `sra projects invite <id>` / `sra projects revoke-invite <id> <inviteId>` | Sharing. |
| `sra projects accept <link>` / `sra projects role <id> <memberId> <role>` / `sra projects remove-member <id> <memberId>` | Membership. |
| `sra teams list` / `sra teams create <name>` / `sra teams show <id>` / `sra teams rename <id> <name>` | Teams. |
| `sra teams invite <id>` / `sra teams revoke-invite <id> <inviteId>` / `sra teams accept <link>` | Invites. |
| `sra teams role <id> <memberId> <role>` / `sra teams remove-member <id> <memberId>` / `sra teams leave <id>` / `sra teams delete <id>` | Membership. |
| `sra teams add-project <id> <projectId>` / `sra teams remove-project <id> <projectId>` | Shared projects. |

### Organizations and validation suites

`<org>` is the organization's slug or id.

| Command | What it does |
|---|---|
| `sra orgs list` / `sra orgs create <name>` / `sra orgs show <org>` | Organizations. |
| `sra orgs policy <org>` | Require organization keys, set the default format and embedding mode. |
| `sra orgs invite <org>` / `sra orgs revoke-invite <org> <inviteId>` / `sra orgs accept <link>` | Invites. Every role except MEMBER needs `--email`. |
| `sra orgs role <org> <userId> <role>` / `sra orgs remove-member <org> <userId>` | Members. |
| `sra orgs transfer <org> <userId>` / `sra orgs leave <org>` / `sra orgs delete <org>` | Ownership. |
| `sra orgs projects <org>` / `sra orgs create-project <org> <name>` / `sra orgs documents <org>` | Content. |
| `sra orgs create-team <org> <name>` / `sra orgs attach-team <org> <teamId>` / `sra orgs detach-team <org> <teamId>` | Teams. |
| `sra orgs keys <org>` / `sra orgs set-key <org> <provider>` / `sra orgs remove-key <org> <provider>` | Organization provider keys. |
| `sra orgs audit <org>` | The audit log. |
| `sra suites list` / `sra suites create <name>` / `sra suites show <id>` | Validation suites (URS to RTM). |
| `sra suites generate <id> <slot>` | Create the draft for one document. |
| `sra suites traces <id>` / `sra suites resolve <id> <traceId>` | Review trace links. |

### Local tools

| Command | What it does |
|---|---|
| `sra config show` | The settings in effect, without secrets. |
| `sra completion zsh` | Tab completion (`bash`, `zsh`, `fish`): `eval "$(sra completion zsh)"`. |

Commands marked "needs --admin login" in their help require `sra auth login --admin`.
Anything that cannot be undone asks first; scripts pass `--yes`.

Every read-only command accepts `--json` for scripting; in that mode stdout carries the payload
and nothing else. Add `--verbose` (or set `DEBUG`) for request-level tracing.

### `sra analyze [source]` & `sra resume`

Reads a file, or stdin when passed `-` or piped to. Queues the analysis, then streams the
pipeline's real stages (product owner, RAG retrieval, architect, drafting, review) over the
platform's SSE channel, falling back to polling when live progress is unavailable. On success
it syncs the result automatically.

Supports all 5 BYOK providers (`gemini`, `openai`, `claude`, `grok`, `groq`), non-Gemini
required `--model`, and ordered cross-provider fallback via `--fallback`:

```bash
sra providers                                                    # inspect keys, models & quotas
sra analyze spec.md --format volere --provider openai --model gpt-4o
sra analyze spec.md --provider groq --model openai/gpt-oss-120b --fallback groq:openai/gpt-oss-20b
sra analyze spec.md --reconcile --max-tokens 500000              # run a show-only contradiction check with a token limit
sra analyze spec.md --quick --gemini-plan paid                   # skip review passes; pace for a paid Gemini key
sra resume --provider gemini --model gemini-3.5-flash            # switch model from saved checkpoint
sra resume --max-tokens 1000000                                  # raise the token limit and resume (or --max-tokens none)
cat notes.txt | sra analyze - --no-wait
```

Run options on `sra analyze`:

- `--reconcile` runs one extra show-only check after generation to list possible internal contradictions with both quotes. It never edits the document or its score, and cannot be combined with `--quick`.
- `--quick` skips the review passes for a faster draft.
- `--max-tokens <n>` stops a run cleanly after spending `n` tokens (`20000` to `10000000`), keeping the draft so you can raise the limit with `sra resume --max-tokens <n|none>`.
- `--gemini-plan <free|paid>` tells the pipeline whether your Gemini key is on a free or paid plan.

### `sra reverse`

Reduces the repository to a structural digest (dependency manifests, module layout, HTTP
interface, data entities, exported symbols) and runs it through the same multi-agent pipeline
the web app uses. Generation stays server-side deliberately: it runs on your own provider key,
so a CLI-local model path would need a second key and would drift from what the platform
produces.

File discovery uses `git ls-files`, so `.gitignore` is respected; outside a repository it falls
back to a heuristic ignore list. Nothing is uploaded but the digest, which is bounded to fit
the platform's 50,000-character input limit.

```bash
sra reverse --dry-run              # write sra.digest.txt locally, call nothing
sra reverse --format agile-prd -y  # generate without the confirmation prompt
```

After generation it proposes `verification_files` for each requirement group by matching the
requirement's own terms back against the files it read. The document was written *from* this
code, so those links exist by construction. They are marked `proposed`, never `verified`, until
`sra check` confirms them.

### `sra check`

Two levels, answering different questions:

- **default**: do the linked files exist? Cheap enough for a pre-commit hook.
- **`--deep`**: do those files actually mention the requirement's own identifiers? Catches a
  link that pointed somewhere real and then rotted as the code moved.

Neither is a correctness proof, and the output says so. `--suggest` proposes files for groups
that have none; `--strict` exits non-zero on anything unlinked, missing or stale. A linked file
that is not on disk exits non-zero even without `--strict`.

`--verify-tests` also warns about `@sra-req` tags whose IDs are not in `sra.spec.json` (a typo,
or a requirement that was renumbered or removed). The warning never changes the exit code.

### `sra push`

Publishes verification results **format-aware**. For formats with a feature section (IEEE 830),
it patches `verification_files` onto the matching feature objects, preserving every field the
CLI never sees. For formats without one (Volere, ISO 29148, Agile PRD) it writes only the
format-independent `metadata.cliTraceability` record, because inventing an IEEE section to hold CLI
state would corrupt the document with a section the format does not define.

Either way, the web app renders the traceability for every format. Updates are in place by
default and skip the paid alignment check, since a verification push changes no requirement
content; `--new-version` records the results as a new version instead.

### `sra generate`

Offline generation reads feature-list requirements from `features` in `sra.spec.json`.
Local edits and deletions apply even if an older sync also saved the feature list in `sections`.

When several requirements declare the same HTTP method and path shape, the OpenAPI operation
retains the first requirement in `x-sra-req-id` and lists all associated IDs in `x-sra-req-ids`.

---

## Files

| File | Purpose | Committed? |
|---|---|---|
| `sra.config.json` | Platform URL and the linked analysis/project ids. May hold a token. | No, auto-gitignored |
| `~/.config/sra/credentials.json` | The key from `sra auth login`, outside every repository. | Never |
| `sra.spec.json` | The synced specification plus local verification state. | Yes, it is the traceability record |
| `sra.digest.txt` | Only written by `sra reverse --dry-run`. | No |

---

## Environment

| Variable | Effect |
|---|---|
| `SRA_API_KEY` / `SRA_TOKEN` | Platform credential. |
| `SRA_BACKEND_URL` | Override the platform URL (config file takes precedence). |
| `SRA_CONFIG_HOME` | Where the stored login lives (default `~/.config/sra`). |
| `SRA_TRUSTED_HOSTS` | Comma-separated extra hosts the bearer token may be sent to. |
| `SRA_ALLOW_UNTRUSTED_HOST` | Set to `true` to disable the host allowlist entirely. |
| `SRA_USER` | Identity recorded on review decisions (defaults to `git config user.name`). |
| `DEBUG` | Request-level logging. |

The token is only ever sent to an allowlisted host. A `sra.config.json` that arrives with a
repository cannot redirect your credential to a third party.

---

## Development

```bash
pnpm --filter sra-srs-cli test    # Jest, native ESM
pnpm --filter sra-srs-cli lint
node bin/sra.js <command>              # run from the workspace
```

Layout: `src/api` (HTTP client with retry, `Retry-After` handling and SSE), `src/lib`
(spec/format/scanner/progress logic, where the testable behaviour lives), `src/commands`
(one file per command), `src/config`, `src/utils`.

---

## Help and feedback

- Run `sra doctor` first. It checks your Node version, sign-in, connectivity and provider keys.
- Report a bug or ask for a feature: [github.com/sra-labs/SRA/issues](https://github.com/sra-labs/SRA/issues).
- Release notes: [CHANGELOG](https://github.com/sra-labs/SRA/blob/main/CHANGELOG.md).
- Security problems: see [SECURITY.md](https://github.com/sra-labs/SRA/blob/main/SECURITY.md).

## License

[MIT](./LICENSE).
