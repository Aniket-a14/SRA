# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Search memory
- **Changed** how SRA finds earlier work when drafting: it searches for each feature, fetches requirement IDs you name together with the rows that trace to and from them, ranks closer matches higher, reads the previous version and linked documents, and for team or organization work also looks in your other projects there. An analysis with no project now draws only on your own work.
- **Changed** what SRA remembers from a finalized document: every format is now indexed in full (before, most formats indexed little or nothing). SRA now tries to remove email addresses, phone numbers and ID numbers before indexing. Names stay, so check your documents before finalizing.

### Command line and AI assistants
- **Changed** the approval page for `sra auth login --browser` to match the sign-in pages, with a clearer warning when the command asks for admin access.
- **Changed** the `/developers` page and the AI Assistants chapter to show how to add SRA to Codex, including that Codex only reads a project's settings in a folder you have trusted.
- **Fixed** the approval page for `sra auth login --browser` opening blank, and the `/developers` page loading without its interactive parts (the code-block tabs). A new check fails the build if any page would ship without working scripts again.
- **Added** `sra auth login --browser` (CLI 5.1.0): sign in to the command line through your browser, so Google and GitHub accounts no longer need a password or a hand-made key. `sra auth login` with no options now asks which way you want to sign in, and a failed password points you to the browser option.
- **Added** a `/developers` page covering the command line tool and the MCP server (install, the four common jobs, every MCP tool and the key it needs, keys and scopes, quick fixes), plus an "AI Assistants (MCP)" chapter in the docs. Both are linked from the site navigation, footer, command palette and sitemap.
- **Fixed** `sra analyze`, `resume`, `reverse` and `status` (including `status --watch`) not saying why a run failed. They now print the reason the platform recorded, and `status --json` carries it as `failureReason`.
- **Fixed** `sra mcp` answering "Request failed with status code 400". Tool errors now carry the platform's own sentence, and ids are URL-encoded.
- **Fixed** an editor leaving `${SRA_BACKEND_URL}` or `${SRA_API_KEY}` unexpanded in an MCP config: the CLI now ignores such values (and honours a `${NAME:-default}` fallback) instead of using them as the address or key.
- **Fixed** `sra mcp-setup` writing a config that Claude Code warned about ("Missing environment variables") when `SRA_BACKEND_URL` was not set. Both variables now have defaults.
- **Changed** the `/developers` page and the AI Assistants chapter to say where the key comes from, that a new project server must be approved, how to check the connection and how to remove it, and not to start with `sra doctor`, which reports an error until an AI key is added.
- **Changed** the CLI to version 5.0.3, which also adds the Gemini option for organization search indexing that 5.0.1 lacked.

### Getting Started
- **Added** a key box to the Projects page for new accounts, with Settings and AI keys in the sidebar and AI providers first on the Settings page, so a first sign-in no longer has to hunt for where to paste an API key. The box offers Gemini, OpenAI, Claude, Grok and Groq, each with a link to where that key is created, and the Settings page shows it too until a key is saved.
- **Changed** the model lists on New analysis and Resume to stop showing "N of N requests left", which only some providers report. A model is only marked when it has no quota left.

### Reliability
- **Changed** how SRA talks to Gemini to Google's current library. A Gemini reply that is blocked or comes back empty now stops the run with a clear message instead of passing an empty section along, and a rejected Gemini key now shows "key rejected, update it in Settings".
- **Fixed** the daily backup check, which failed on 11 December because its test database was set up differently from the live one. The 11 December backup was not saved.
- **Fixed** a failed backup restore moving on to the database in `DATABASE_URL` after `DIRECT_URL` failed. A restore drops and recreates every table, so on a machine whose `backend/.env` holds the live database, a failed restore drill could have replaced live data. A restore now writes to one database only, the drill pins both variables to its own database, and the nightly backup's "no backup file found" checks work again.
- **Changed** the daily backup so it is saved before the restore check runs, and the check now builds its test database from the backup itself, confirms every table came back, and runs on every change that could break it.

### Plans and Pricing
- **Added** a renewal notice on the Billing page when a paid plan has passed its paid-through date, and the page no longer flashes blank while you sign in.
- **Added** an organization setting, under Security, to let drafts learn from shared knowledge or not.
- **Changed** the Organization plan to include 20 people instead of 10, at the same price. People beyond 20 are still charged per person.
- **Fixed** a gap where the person who inherits an organization when its owner's account is erased could delete it and start a new free trial.
- **Changed** search for people who index with their own key so it also finds shared knowledge by meaning, not only by keyword.
- **Added** a Billing page under Settings with your plan, usage bars, the date you are paid through, the next plan up, and a link to invoices.
- **Changed** organizations so the free trial comes with your first one, and deleting it no longer resets it. Another organization needs a paid one, or a note to us.
- **Changed** the Organization audit log to be kept 7 years. Audit records for personal and team activity stay 90 days.
- **Fixed** the pricing page: collaboration (inviting people, comments, live editing) is shown as open on every plan, with the managed team workspace as the paid part; Pro no longer lists what Personal already has; the annual toggle says "Save up to 20%"; the answer about using personal and organization workspaces is correct.
- **Added** the fair-use limit (50 analyses in 24 hours, 10 at once) and the online seat ceilings (50 extra Team seats, 10,000 Organization people) to the pricing page, Terms and docs.
- **Fixed** the Privacy Policy: sessions end after 30 days without use (90 days at most), and the audit record periods are stated.
- **Fixed** the organization setup wording so it no longer promises SSO or an IP allowlist, which are not available yet.

### Shared Knowledge
- **Added** a shared pool: documents finalized on Personal and Pro, outside any team or organization, become anonymous background for other people's drafts, and drafts can learn from it. Nothing is shown or named to anyone. Personal always shares, Pro can turn it off in Settings, and Team and Organization documents are never shared. The Terms, Privacy Policy, docs and pricing page say so.

### Search Indexing
- **Changed** indexing with your own key to a Pro and Team feature (an organization chooses its indexing in its own settings). Personal stays on the shared indexing, which indexes and finds work the same way.
- **Added** a Settings choice for Pro and Team accounts to build their search index with their own Gemini or OpenAI key instead of the shared indexing. The key is tested when chosen, and a failing key falls back to keyword search, never to the shared indexing.
- **Added** "Your Gemini key" as a search indexing choice for an organization, next to its own server, its OpenAI key and SRA shared indexing. Text goes to Google on the organization's own key, and the settings page says so.
- **Removed** OpenAI as a search indexing provider. Indexing runs on Cloudflare, with the other free and low-cost options as fallbacks, and the Privacy Policy no longer lists OpenAI for indexing.

### Legal
- **Changed** the Terms of Service and Privacy Policy to cover paid plans, renewals, refunds within 14 days, seats, the Organization trial, dedicated servers, billing records, and who operates the service.
- **Added** admin checks for the 14-day refund window and the setup fee refund rule, a record of when work on a dedicated server starts, and automatic deletion of billing records after 7 years.

### Organization Plan
- **Changed** read-only Auditors in an organization to be free viewers: up to 30 of them on top of the 10 included people, and they no longer use up a seat.
- **Changed** the seat limit to apply to every organization, including trials and plans set up by hand, so an invite is refused once the people and open invites reach the limit.
- **Changed** the setup wizard and Organization settings to stop asking for a region, since nothing used it. Regions already saved are kept.
- **Changed** the pricing page to separate running your own indexing server from the dedicated server we run for you, and to show only the second as an add-on from $299 a month.
- **Added** reminder emails to an organization owner on day 5 and day 7 of the trial, so the end of it is never a surprise.
- **Added** a list in the admin Attention tab of plans set up by hand that are ending soon, with reminder emails to our team 14 and 3 days before a Team plan ends and once a year for an Organization.
- **Added** a button in the admin Organizations tab to send a one-off payment link for the $149 setup of a dedicated server added after the plan was bought.
- **Added** a tick-box on the set-up-by-hand forms to email the customer a short confirmation, and a tick-box to show their dedicated indexing server as already set up.
- **Changed** ownership transfer to wait while an organization has an active paid plan, and plan-change previews to show a credit when you are owed money.
- **Changed** the Organization base plan to include 10 people. You pay $12 a month only for each person beyond 10, so a workspace of 10 costs just the $79 base.
- **Changed** invites for an organization that has paid to stop at the number of people it bought, and fixed the setup page, billing page and admin setup form for organizations that are past due, suspended or set up by hand.
- **Changed** the setup wizard so every Organization saves its settings straight away, trial or paid. Only an Organization set up by our team still sends a request.
- **Changed** the dedicated indexing server to be added in one place, Billing. Servers & indexing and the setup wizard now show its status instead of offering it again, and an organization that has paid saves its setup settings straight away instead of sending a request to us.
- **Added** Organization checkout: owners choose people, an optional dedicated embedding server and monthly or annual billing, see an itemized price, pay, and the organization is ready without waiting on us.

### Order Limit
- **Added** a cap on how much one online Team or Organization order can cost for now. Larger Organization orders now offer a Request a quote form instead of a refusal, and the billing page no longer lets someone build an order we would refuse.
- **Changed** Organization billing to keep one checkout open at a time and to limit how often prices can be checked.

### Document Suites
- **Changed** the command line tool to say plainly when a suite needs a paid plan, instead of reporting it as a forbidden key.
- **Changed** document suites (a URS, FRS and design documents written together and linked) to need Pro, Team or Organization. The free Personal plan writes one specification at a time; the New suite page explains this and links to Pro. Existing suites stay readable and exportable.

### Pro & Team Workspaces
- **Added** the Pro plan: unlimited analyses for one person.
- **Changed** Team into a shared workspace for up to 5 people who write and edit, with viewers included and room to add more people.
- **Changed** the free Personal plan to personal work only; shared workspaces come with Team.

### Team Checkout
- **Added** Team checkout: the Team button on the pricing page opens checkout for the signed-in account, and Settings shows the result when the buyer comes back.
- **Added** Manage billing in Settings so Team subscribers can open the payment provider's billing portal.
- **Added** refund and dispute handling for personal Team subscriptions.
- **Changed** how plan updates from the payment provider are applied to Team accounts and organizations.
- **Updated** the Terms of Service, Privacy Policy, and Team pricing wording for per-person billing.
- **Removed** the payment link on the organization settings page; organization plans are arranged with us.

### Getting Started
- **Added** a free Gemini key guide on New analysis, with a box to paste the key without leaving the page, and the same help in Settings.
- **Added** a finished sample specification you can open from your personal workspace before adding a key. It does not use your daily analyses.

### Plans, Trial and Daily Limit
- **Changed** Pro to $12 a month, or $10 a month billed annually.
- **Added** a daily cap on the free Personal plan: 3 new analyses in any 24 hours (`backend/src/services/planService.js`, tunable with `PERSONAL_DAILY_ANALYSES`, `0` turns it off). Enforced inside the job-creation transaction under a per-user lock, after the duplicate check. Refusals are HTTP 429 with error code `PLAN_001` and a `Retry-After`.
- **Added** the usage ledger (`AnalysisAllowanceUse`, migration `20261209170000`). Each accepted generation writes one row in the same transaction as the document, so deleting a document no longer gives the slot back. A run that ends FAILED does not count. One suite run counts once: the first document charges the allowance, the rest of that run and its later waves do not. Edits, chat changes, refinements, imports and drafts never count. Rows are pruned after two days.
- **Added** the 7 day Organization trial (`OrganizationBilling.trialEndsAt`, default now + 7 days; existing organizations received a fresh 7 days when the migration ran). While the status is TRIALING, new analyses are allowed until the end date. After that, or when an organization is cancelled or suspended, new analyses in it are refused with 402 `PLAN_002`; documents stay readable, editable and exportable, and members keep their Personal allowance for work outside the organization. ACTIVE, MANUAL and PAST_DUE are treated as paid. Ops can extend a trial from the organization panel.
- **Added** the per-user plan (`User.plan`, `planPeriodEnd`, `planSubscriptionId`, migration `20261209150000`). Team is unlimited while paid, with a two day grace for a late renewal webhook. A member of an organization that is entitled (paid or in trial) is unlimited for personal work too.
- **Added** Dodo webhook handling for an individual Team purchase with no organization (`billing/userPlanBilling.js`), `PATCH /admin/users/plan` for manual activation, and `GET /settings/plan` for the usage line on the new-analysis screen and in Settings, plus the trial line on the organization page.
- **Changed** pricing: Personal states the 3 a day limit, Team ($19 monthly) is unlimited, Organization shows "Custom" with no price number, a 7 day free trial and no fixed checkout.
- **Changed** website copy to match the product: 23 document types, 8 ready-made document sets, 9 download options, the brief check and the Needs work label. The privacy page and terms now say reuse follows who can open a document, and list the 60 day saved-rewrite retention.

### SRS Review Fidelity
- **Added** a deterministic check (`backend/src/utils/briefSupport.js`, `UNSUPPORTED_TARGET` in `qualityService.js`) that flags numeric targets in a generated SRS that the stakeholder brief never states and the document does not mark as an assumption or TBD. It matches number words and equal durations ("fourteen days" = "2 weeks"), and a flagged target blocks the quality gate, so the section is repaired or the document is labelled "Needs work".
- **Enhanced** the reviewer: the review snapshot no longer cuts requirements at 180 characters or the brief at 1,600 (now 420 and 6,000), and the reviewer prompt checks for reversed rules, actions the brief depends on that have no requirement, and invented numbers.
- **Fixed** the reflection loop returning the wrong draft when a pass cleared the gate: it swapped in the earliest highest-scoring draft and labelled it `PASSED`, which discarded the repair whenever the score did not rise, or returned a draft the reviewer had rejected.

## [5.0.0] - 2026-12-02

### Deterministic Contracts, Baselines & Impact Analysis
- **Added** shared canonical requirements & deterministic OpenAPI/test codegen engine (`@sra/contracts`, `backend/src/contracts/`, `cli/src/lib/contracts/`), `Baseline` locking & review workflows (`baselineService.js`), downstream blast-radius scoring (`impactService.js`), and the workspace `BaselineImpactBar`.
- **Added** multimodal brief attachment ingestion (`ingestService.js`) with shared `50,000`-character submission guards in the new-analysis composer.

### MCP Server, Bidirectional GitHub Sync & CLI v5
- **Added** dual-mode MCP integration (`@sra-srs/mcp-server` stdio, `sra mcp`, and Express Streamable HTTP `/api/mcp`) and bidirectional GitHub Issues export/webhook sync (`githubSyncService.js`, `sra issues`, `/api/integrations`).
- **Enhanced** CLI local verification (`sra generate`, `sra impact`, `sra check`, `sra push`) with support for interior `@sra-req` tags inside test bodies, parameterized `test.each` / `it.each` assertions, and flat requirement reconstruction (`user-stories`, `requirement-group`, `shell-list`).

### Self-Hosted Worker Queue, Token Observatory & Pipeline Reliability
- **Added** `postgresWorkerQueue` (`SKIP LOCKED` self-hosted worker loop) alongside QStash workers, fenced atomic checkpoint persistence in `analysisService.js`, and `TokenUsageEvent` cost/latency tracking (`tokenUsageService.js`, `/api/telemetry`, `TokenUsageObservatory`).
- **Hardened** hybrid RAG concurrency (`withRagDbSlot` serialization + bounded dense/sparse transactions with `statement_timeout`/`lock_timeout`), Agile PRD/nested `schemaBuilder.js` `required` constraints, shared transient SSE/socket error classification (`errorClassifier.js`), attempt-level usage ledger snapshots in `BaseAgent.js`, and faster `60s` timeout fallback.

## [4.3.0] - 2026-11-30

### Collaborative Real-Time Multi-User Editing
- **Added** **Yjs CRDT Contract & Synchronization Engine** (`@sra/contracts/collab`, `/collab/:id/state`, `/delta`, `/sync`, `/stream`, `/presence`) supporting simultaneous multi-user editing across all four SRS standards (**IEEE 830**, **ISO/IEC/IEEE 29148:2018**, **Volere**, and **Agile PRD**) using Redis Pub/Sub SSE revision hints and Supabase PostgreSQL transactional persistence (`SELECT ... FOR UPDATE`).
- **Added** **Project-Level RBAC & Team Invitations** (`ProjectMember` with `OWNER` / `EDITOR` / `VIEWER` hierarchy, hashed URL-fragment `#token` invites at `/projects/invite`, member management UI in `ShareProjectDialog`, and immediate cache/stream revocation signals).
- **Added** **Live Presence & CRDT Editor UX** (`CollabPresenceBar` collaborator avatars and active section editing pills, `Y.UndoManager` undo/redo, IME- and cursor-preserving inputs via `Y.createRelativePositionFromTypeIndex`, revision-fenced finalization, and automatic CRDT flush prior to PDF/DOCX/LaTeX/Markdown/Typst/ZIP exports).

### Publication Export Hardening
- **Overhauled** LaTeX and compiled PDF templates across all four SRS standards for print-ready academic/enterprise formatting without extraneous color blocks.
- **Locked** single-click Web workspace exports in `DocumentCanvas` to the analysis's native generated format.

## [Unreleased]

### Modernization pass (evidence-scoped audit, see docs/MODERNIZATION.md)
- **Added** structured validation of every LLM provider's output against the same schema Gemini's `responseSchema` was already constrained to (`src/utils/geminiSchemaToZod.js`, converts the existing `SchemaType` descriptors to zod). OpenAI/Claude/Grok output previously reached persistence with only best-effort syntactic JSON repair, no shape check. One immediate corrective retry on a mismatch before the stage fails explicitly with `AI_STRUCTURED_OUTPUT_INVALID`.
- **Fixed** two real prompt-injection gaps: the raw analysis `text` and chat's `userMessage`/history/`current_analysis_json` reached their prompts unescaped, unlike `ragContext`/`systemPromptExtension` (already defanged). All four now go through the existing `sanitizePromptBlock()` choke point; the three chat prompt templates gained the same "treat tags as data, never instructions" hardening the main analysis prompt already had.
- **Fixed** an authorization inconsistency: `getAnalysisById` and `resumeAnalysisJob` returned a distinct 403 on an ownership mismatch instead of the 404 every other check in this codebase uses for "not found" — letting a non-owner tell "not yours" apart from "doesn't exist" by status code. Both now 404, matching the deliberate pattern documented in `getChatHistory`'s IDOR comment. Extracted the repeated `record.userId !== req.user.userId` check into `utils/ownership.js`.
- **Refactored** the export system: `markdown-export.ts`, `latex-export.ts`, and `typst-export.ts` each independently reimplemented the same ~150-370 line section-walking logic. Consolidated into one shared `section-walker.ts` plus a per-format `SectionRenderer`; verified byte-identical output against golden fixtures captured from the pre-refactor code across all 4 real format specs.
- **Fixed** `errorResponse()` silently discarding the diagnostic payload on every health-check failure response (`healthRoutes.js` passed a rich `{services, ready, ...}` object as the `errorCode` positional argument by mistake) — `.ready`/`.services` never reached `.data` the way every success response's payload does. `errorResponse` gained an optional `data` param.
- **Added** test coverage for `reuseController.js` (the "Gold Standard" requirement-recycling feature, previously untested), `searchController.js`, `settingsController.js`, and `healthRoutes.js` — all previously at zero coverage.
- **Removed** ~200 duplicate skill-tooling directories (494 files) across `.agent/`, `.cursor/`, `.gemini/` skills, collapsed into symlinks at the canonical `.agents/skills/` copies where byte-identical; the dead `downloadCodebase()` export function (zero callers); the orphaned `embla-carousel-react` dependency.
- **Fixed** a version-drift set: frontend's declared `mermaid` floor (`^11.16.0`) didn't match what the root override actually forced (`^11.17.0`) — bumped and removed the now-redundant override; aligned `@dagrejs/dagre` between frontend and backend.

### Reliability and platform integration
- **Fixed** Layer-1 drafts created without a selected project now reuse or create a user-scoped project before the draft is returned. The returned `projectId` is carried into generation, keeping drafts visible in Projects and preventing duplicate project creation when the worker completes.
- **Migrated** the frontend CSP request handler to Next.js 16's `proxy.ts` convention and added a per-request nonce regression test; the production build no longer emits the deprecated `middleware.ts` warning.

## [4.2.2] - 2026-08-30

### AI Workspace UX & Productivity Architecture
- **Added** **Global Multi-Entity Search & ⌘K Command Palette** (`command-palette.tsx` and `/api/search` backend API) enabling debounced full-text search across specifications, projects, and vector knowledge chunks with strict user tenant boundaries.
- **Added** **Global Activity Center Drawer** (`activity-center.tsx`) for tracking asynchronous background multi-agent runs, viewing live 5-layer progress, inspecting failure diagnostics, and 1-click resuming from stage checkpoints.
- **Added** **Welcome Back Session Catch-Up** (`welcome-back-dialog.tsx`) to notify users of specifications completed or interrupted while away from the active tab.
- **Added** **Contextual Next Actions Panel** (`next-actions-panel.tsx`) offering direct 1-click DOCX export, interactive DFD generation, CLI code traceability navigation, and knowledge base finalization.
- **Added** **Task & Execution Inspector** (`task-inspector-dialog.tsx`) detailing provider/model provenance, 5-layer pipeline execution milestones, and 6Cs rubric quality score breakdowns.
- **Added** **Notification Center** (`notification-center.tsx`) header popover with unread run badges and local read tracking.
- **Added** **Smart Empty States & Starter Templates** with interactive pre-populated templates for E-Commerce Microservices, HIPAA Telehealth, FinTech Ledger, and Autonomous AI Agent systems.
- **Added** **Priority Continue Working Hub** (`continue-working-card.tsx`) for immediate continuation of in-progress or interrupted work.

## [4.2.1] - 2026-08-30

### Publication-Grade Multi-Standard Exporters
- **Added** academic and enterprise **LaTeX (`.tex`)** export engine with `tcolorbox` requirement cards, `booktabs` tables, `fancyhdr` headers/footers, and clean preamble supporting IEEE 830, ISO 29148, Volere, and Agile PRD formats.
- **Added** **1-click Open in Overleaf** integration via the official Overleaf Snip API.
- **Added** executive **Print-to-PDF** engine with formal print cover sheets, dynamic metadata, and `@media print` vector stylesheets.
- **Added** **Typst (`.typ`)** document generator for high-performance Rust-based typesetting.
- **Added** comprehensive **Multi-Asset ZIP Bundle** packaging Word (`.docx`), LaTeX (`.tex`), Typst (`.typ`), Markdown (`.md`), JSON, and vector diagrams (`.svg`, `.png`, `.mmd`).

### Format-Agnostic Generation & Diff Engine
- **Refactored** surgical refinement prompts (`surgicalRefineService.js`) and reviewer checklists to be 100% format-agnostic across all 4 supported standards.
- **Upgraded** version comparison (`diffService.js` and `version-diff-viewer.tsx`) to deeply compare and visualize any requirement section schema.

### System Audit Remediation & Hardening (22 Findings)
- **Security**: Enforced production Redis TLS verification, added empty auth header crash guards, and consolidated IDOR checks into scoped `findFirst` Prisma queries.
- **Cost & Streaming**: Propagated client disconnect `AbortSignal` down to underlying LLM provider streams, eliminating token leaks on tab closures.
- **Performance**: Restored Next.js 16 static prerendering on marketing and legal pages by eliminating root layout header dependencies, and dynamically loaded below-the-fold landing page components.
- **CLI & Git Hooks**: Enforced `|| exit 1` in pre-commit hooks, added 1000-iteration ReDoS safety bounds in regex scanner loops, made local spec writebacks atomic, and dropped container privileges to non-root `cliuser`.

### Generation reliability
- **Fixed** finished documents containing no diagrams at all. The reflection loop selects the Appendices section whenever feedback mentions a diagram, a flowchart or an ERD — which the Critic's feedback usually does, and it is the first branch tested — but `refineSRS` mapped a response schema for Shell, Features and Requirements and had no entry for Appendices. That refinement fell through to the *whole-document* schema, so the model was shown one section, asked for an entire SRS, and the result was spread over the draft, dropping the Mermaid models the refinement existed to repair. The section now has its own schema, an unmappable section is refused rather than guessed at, and the merge keeps any diagram a refinement did not return. Long-standing, but invisible until runs stopped being killed mid-loop: the failsafe used to persist the pre-reflection draft, which still had them.
- **Fixed** analyses that stopped part-way and never finished, leaving the workspace on a stage that never advanced. Everything after the Developer draft — diagram repair, the reflection passes, the final evaluation — ran with no yield point between them, so an invocation that checkpointed its draft just inside the time budget then spent ~2 more minutes unguarded and was killed by the platform at 300s, mid-audit. Production run 2026-07-29: draft checkpointed at 220s, killed at 300s during the second reflection pass. The tail is now checkpointed at every stage boundary, and the budget check reads *forward* (`assertBudgetFor`) — a stage starts only if it fits in the time left, rather than merely because the deadline has not yet passed.
- **Fixed** re-buying work on resume: a continued run no longer repeats diagram repair or re-audits a reflection pass an earlier invocation already completed.
- **Fixed** good documents being rejected by the quality gate. The gate compares the Critic's score against 85, but only Gemini is handed a response schema for that call — under BYOK, OpenAI, Claude and Grok answer from the prompt alone and may return `0.86` or `8.6`. Both lose to `>= 85`, so the draft was refined, re-audited, scored the same way and issued as a failure. Scores are now normalised onto 0-100 and the normalised value is what gets stored, so the badge and the gate agree. An ambiguous whole number is only rescaled when the six 6Cs sub-scores corroborate it — `10` is either a perfect 10/10 or a scathing 10/100, and guessing upward would ship a failing document as exceptional.
- **Fixed** an unreadable audit counting as a failing one: `undefined >= 85` is false, so a truncated Critic response spent a refinement pass on feedback that did not exist. It now defers to the Reviewer.
- **Fixed** the Reviewer's verdict being read too literally — "Approved" and "APPROVED_WITH_COMMENTS" are not `=== "APPROVED"`, and a signed-off draft was refined anyway.
- **Raised** the Critic's output budget from `smallJson` to `mediumJson`. Production showed the audit running out of room mid-object, and the brace-balanced remains were then scored as if they were the model's verdict.

### Workspace
- **Fixed** the progress view going dead after the tab was backgrounded. The stream is a long-lived response and anything can end it — a backgrounded iOS tab, a sleeping laptop, the function's own time limit — but it was only ever re-opened when the analysis id, the token or the run's active state changed. Coming back to the tab showed a page frozen on the last stage it had heard about, often for a run that had already finished. It now reconnects when the stream drops, immediately on returning to the tab, and backs off while it stays unavailable.
- **Fixed** the drafting panel filling with duplicated sentences and Mermaid syntax notes while the appendices generated. Diagram syntax explanations are no longer treated as prose, and a sentence restated within one section is shown once.
- **Fixed** a retry late in a run erasing the whole visible draft. Text is now settled per section, so an abandoned attempt rewinds only the section in flight.
- **Fixed** a session expiry going unnoticed when several requests hit it at once. The refresh is deduplicated, and a caller joining one already in flight returned before the sign-out ran — so whether the app noticed came down to which request lost the race.

## [4.2.0] - 2026-07-25

### ⌨️ CLI Overhaul & Bi-Directional Platform Sync
- **Implemented** `sra reverse` for real (it previously exited 1 as a stub): scans the working tree via `git ls-files` so `.gitignore` is honoured, reduces it to a bounded structural digest — dependency manifests, module layout, HTTP interface, data entities, exported symbols — runs it through the same multi-agent pipeline the web app uses, then proposes `verification_files` for each generated requirement group by matching its terms back against the files scanned. Proposed links are marked `proposed`, never `verified`, until `sra check` confirms them. `--dry-run` writes the digest locally without calling the platform.
- **Added** `sra analyze` (start a run from a file or stdin), `sra status [--watch]`, `sra list`, `sra projects`, and `sra formats`. `analyze`/`reverse`/`status --watch` consume the platform's SSE progress channel — the same one the web workspace uses — and fall back to polling when live progress is unavailable.
- **Fixed** a spec-corrupting round-trip: `sync` extracted requirements format-agnostically but `push` wrote them all back as IEEE's `systemFeatures`. On a Volere, ISO 29148 or Agile PRD document that injected a section the format does not define, flattened structured user stories into prose, and rendered nowhere. `sync` now records the source section of every group (read from the new format endpoint) and `push` writes content back only into feature-shaped sections.
- **Added** `metadata.cliTraceability` — a format-independent traceability record — plus the `CliTraceabilityPanel` that renders it in the web workspace for **every** format, not just IEEE.
- **Upgraded** `sra check` with `--deep` (confirms linked files still carry the requirement's own identifiers, catching links that rotted as code moved), `--suggest` (proposes files for unlinked groups) and `--strict` (CI gate).
- **Upgraded** `sra doctor` to report BYOK provider keys, backend service health, format-registry reachability and git availability, and to exit non-zero on real faults.
- **Upgraded** `sra init` to use the real Projects API instead of listing analyses as "projects", with a `--analysis` flag for non-interactive use.
- **Added** `--json` to every read-only command, with stdout carrying the payload and nothing else (banner suppressed, dotenv quieted, human output routed away).
- **Added** the CLI's first test suite (51 tests) and enabled the CLI CI test step, which had been commented out for want of tests.
- **Renamed** `sra.config.json`'s `projectId` to `analysisId` — it always held an analysis id, from before the platform had Projects. Legacy files keep working. An API key supplied through the environment is no longer written to disk.

### 🔌 Platform
- **Added** `GET /api/formats` and `GET /api/formats/:id`, exposing the format registry so clients stop duplicating it.
- **Fixed** the `updateAnalysis` write whitelist, which was hand-listed and therefore only ever covered IEEE 830's sections — edits to any other format's sections were silently stripped by validation. It is now derived from the format registry.
- **Fixed** `inPlace` and `skipAlignment` being merged into the stored `resultJson`. These steer how an update is applied, not what the document contains; every in-place save left two stray control flags in the SRS, which then persisted through every later read and export.

### 🔧 CI
- **Fixed** Backend CI and Frontend CI, both red on their Security Scan step. Root cause: `nodemon` — a dev-only file watcher — sat in the backend's production `dependencies`, dragging `minimatch` → `brace-expansion` into the graph that `pnpm audit --prod` scans. Moving it to `devDependencies` (nothing in production invokes it: both the start script and the Dockerfile run `node src/server.js` directly) removes both high-severity advisories, so the named `GHSA-3jxr-9vmj-r5cp` allowlist could be dropped from both workflows.
- **Fixed** a latent second failure in Backend CI: `pnpm --filter backend test -- --coverage` forwarded a literal `--` to Jest, which read it as a test path filter, matched nothing and exited 1. Replaced with a dedicated `test:coverage` script. The step had never run, because Security Scan failed first.

## [4.1.0] - 2026-07-23

### 🔑 Multi-Provider BYOK Architecture
- **Added** a shared provider adapter interface (`services/providers/`: `GeminiAdapter`, `OpenAIAdapter`, `ClaudeAdapter`, `GrokAdapter`) with `generateContent`/`generateContentStream`/`countTokens`/`classifyError`, replacing the single hardcoded Gemini call path in `BaseAgent` and `aiService.js`.
- **Added** `UserProviderKey` model + `providerKeyService.js`: users store their own OpenAI/Claude/Grok key (AES-256-GCM encrypted, masked on read) via **Settings → AI Providers**; Gemini remains the only platform-funded, zero-setup default.
- **Added** per-analysis provider + model selection on the New Analysis screen.
- **Kept** embeddings fixed to Gemini (`embeddingService.js`) regardless of the chosen generation provider — the `vector(768)` pgvector column is dimensioned to Gemini's embedding model.
- **Updated** default model IDs to current, verified-available models: Gemini `gemini-2.5-flash`/`gemini-2.5-pro`, OpenAI `gpt-5.6`/`gpt-5.6-luna`, Claude `claude-opus-4-8`/`claude-sonnet-5`, Grok `grok-4.5` (replacing the stale `grok-2-latest` default, which upstream has since retired).

### 🔄 Streaming Architecture
- **Replaced** the hand-rolled SWR polling loop with an SSE endpoint for live, section-by-section pipeline progress, backed by Redis pub/sub.
- **Split** chat replies into a token-streamed conversational reply plus a non-streamed JSON follow-up only when an edit is actually requested, rendered live via `streamdown`.

### 🎨 Frontend Rehaul
- **Rebuilt** the frontend from the ground up on the marketing site's own design system (previously two visually inconsistent codebases) — landing page, auth, projects, the full analysis workspace, and settings now share one Next.js app and one component library.
- **Rewrote** all marketing copy to describe the real system (real pipeline stages, real integrations, real security measures) instead of generic template placeholders.
- **Removed** the user-facing **Code Assets** tab and `codeGenService.js` entirely, and the user-facing **Quality Audit** tab — the underlying 6Cs scoring remains as an internal-only gate in the Reviewer/Critic reflection loop and the separate pre-finalization Validation Report.
- **Removed** the Testimonials and Pricing sections.

## [4.0.3] - 2026-05-24

### 📚 Documentation Alignment & Harmonization (v4.0.3)
- **Harmonized** all documentation files across the monorepo to target SRA v4.0.3 release version.
- **Audited** and updated Node.js prerequisite constraints to strictly enforce >= 20.19.0 engine requirements.
- **Refined** all setup, test, and operational manuals to use `pnpm` monorepo workspace command structures instead of localized `npm` executions.
- **Fixed** broken relative documentation links in `ENCRYPTION.md`, `INCIDENT_RESPONSE.md`, and `terraform/README.md`.

## [4.0.0] - 2026-02-18

### 🚀 SRA CLI Toolkit (Major Release)
- **Launched** the official SRA CLI ecosystem (`@aniket_a14/sra-cli`).
- **Implemented** full Spec-to-Code traceability loop.
- **Added** commands: `init`, `sync`, `check`, `push`, `reverse`, and `doctor`.
- **Refactored** CLI to an Enterprise-grade modular architecture (`src/` layered pattern).
- **Established** professional API client with resilience interceptors and multi-stage config management.

### 🏛️ Backend & Data Integrity
- **Hardened** `analysisController.js` with advanced data-merging logic to synchronize CLI verification data with cloud updates without data loss.
- **Implemented** secure spread operations for project metadata preservation.

### 📊 Frontend & Export Polish
- **Updated** `FeatureDisplay` to reflect real-time local verification status synced from the CLI.
- **Enhanced** `export-utils.ts` to include a full **Audit Trail** in PDF reports, listing implementation files for every requirement.

---

## [3.2.1] - 2026-02-14

### 🔍 AI Reliability & Quality
- **Implemented** a 6-minute (360s) timeout and jittered retry logic in `BaseAgent` for robust long-form document generation.
- **Added** full raw response logging in `BaseAgent` on JSON parsing failures to accelerate debugging.
- **Improved** standard prompts (v1.1.0) with a `noSchema` option, resolving architectural mapping conflicts for specialized agents.
- **Standardized** all core analysis agents to use **Google Gemini 2.5 Flash**.

### ⚡ Frontend Performance
- **Implemented** Next.js Dynamic Imports in `HomeClient.tsx` to reduce the initial JS bundle size.
- **Added** Tab-level Code Splitting in `ResultsTabs.tsx`, ensuring that heavy components are only loaded on demand.
- **Achieved** perfect lint scores and optimized lighthouse-ready production builds.

## [3.2.0] - 2026-02-12

### 🤖 Multi-Agent Orchestration
- **Implemented** a Multi-Agent System (MAS) featuring specialized AI Personas:
    - **Product Owner**: ROI-focused scope refinement.
    - **System Architect**: Scalable technical design with RAG context.
    - **Lead Developer**: IEEE 830-1998 compliant specification generation.
- **Unified** prompt governance using the `utils/versions` dynamic registry (v1.1.0 Gold Standard).

### 📊 Industry Benchmarks & QA
- **Implemented** `evalService.js` for RAGAS-style metrics (Faithfulness, Answer Relevancy).
- **Added** `CriticAgent.js` for automated **6Cs Quality Auditing** (Clarity, Completeness, Conciseness, Consistency, Correctness, Context).
- **Integrated** real-time benchmarking into the `analysisService.js` visualization flow.
- **Created** `verify_benchmarks.js` for automated pipeline validation.

### 🏗️ Requirements Engineering
- **Enforced** strict IEEE 830-1998 structured output across all generation layers.
- **Improved** requirement identifier governance with project-prefixed sequential naming.

## [3.1.1] - 2026-02-01


### 💎 Database & ORM
- **Upgraded** Prisma ORM to **v7.3.0** (Major architectural upgrade)
- **Implemented** Prisma Driver Adapters using `@prisma/adapter-pg` for enhanced PostgreSQL performance
- **Added** Centralized Prisma configuration via `prisma.config.js`
- **Updated** Prisma Client initialization to use the new adapter-based architecture
- **Optimized** Database connection strategies using separate `DIRECT_URL` for migrations and `DATABASE_URL` (with PgBouncer) for application queries

### 🏗️ Infrastructure & DevOps
- **Updated** Terraform configuration for Prisma 7 compatibility (Node.js 20.x enforcement)
- **Synchronized** Vercel deployment structure for multi-repo support (`SRA_frontend` and `SRA_backend`)
- **Enhanced** Docker builds with `prisma.config.js` support and non-root execution safety
- **Added** Node.js version enforcement (`engines`) across backend and frontend

### 🛡️ Security & Quality
- **Patched** Transitive vulnerabilities in `lodash` and `hono` via selective `npm overrides`
- **Updated** ESLint configuration to ignore generated Prisma client artifacts
- **Updated** Documentation (READMEs) across the repository to reflect v3.2 requirements


## [3.1.0] - 2026-02-01

### 🏗️ Infrastructure as Code
- **Added** Complete Terraform configuration for infrastructure management
- **Added** Terraform setup for Vercel project management (frontend & backend)
- **Added** Infrastructure versioning and disaster recovery capability
- **Added** `terraform/` directory with full IaC implementation
  - `main.tf` - Provider and backend configuration
  - `variables.tf` - Variable definitions
  - `vercel.tf` - Vercel project resources
  - `outputs.tf` - Infrastructure outputs
  - `terraform.tfvars.example` - Configuration template
  - `README.md` - Comprehensive Terraform usage guide

### 📚 Documentation
- **Added** Infrastructure as Code section to main README
- **Added** Terraform quick start guide
- **Added** Security documentation in `docs/security/`
  - `ENCRYPTION.md` - Field-level encryption documentation
  - `INCIDENT_RESPONSE.md` - Security incident response procedures
- **Updated** Project structure documentation to include `terraform/` and `docs/`
- **Updated** ARCHITECTURE.md with comprehensive CDN strategy documentation

### 🔒 Security & Compliance
- **Documented** Encryption practices (AES-256-GCM)
- **Documented** Incident response procedures with severity levels (P0-P3)
- **Documented** CDN caching policies and performance optimization
- **Confirmed** RLS policies active in Supabase database

### 🛠️ Developer Experience
- **Added** Helper scripts for Terraform environment setup
- **Added** Comprehensive implementation guides and walkthroughs
- **Improved** Infrastructure reproducibility and team collaboration
- **Improved** Disaster recovery procedures

### 📊 Infrastructure Benefits
- ✅ Version-controlled infrastructure
- ✅ One-command disaster recovery
- ✅ Self-documenting infrastructure code
- ✅ Complete audit trail for infrastructure changes
- ✅ Team collaboration via infrastructure PRs


The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.0.10] - 2026-02-01
### Added
- **SWR Data Fetching**: Migrated analysis pages to `useSWR` for smart polling, automatic caching, and background revalidation.
- **Automated Backup System**: Weekly encrypted database backups with AES-256-GCM encryption and SHA-256 integrity verification.
- **Backup CLI Tool**: Command-line interface for manual backup creation, restoration, listing, and verification.
- **Audit Logging**: Comprehensive middleware tracking all sensitive operations (create, delete, finalize, exports) with full metadata.
- **Security Monitoring**: Real-time threat detection for brute force attempts, mass deletions, and unusual access patterns.
- **Field-Level Encryption**: Data encryption utilities for PII protection with AES-256-GCM.
- **GitHub Actions Workflows**: Automated weekly backups and daily security audits (dependency scanning, secret leak detection).

### Changed
- **Data Fetching Architecture**: Replaced manual `setTimeout` polling with declarative SWR hooks (~150 lines of code reduction).
- **Environment Variables**: Added `BACKUP_ENCRYPTION_KEY`, `ENCRYPTION_KEY`, `BACKUP_DIR`, and `BACKUP_RETENTION_DAYS`.

### Security
- **Enhanced Security Posture**: Daily automated security audits including secret leak detection, permission checks, and header validation.
- **Backup Encryption**: All database backups are encrypted before storage with configurable retention policies.

## [3.0.9] - 2026-02-01
### Fixed
- **Post-Audit Stabilization**: Resolved project initialization regression caused by API response structure mismatch.

## [3.0.0] - 2026-01-31
### Added
- **System-Wide Audit**: Completed a full-stack audit across Frontend, Backend, AI Orchestration, and DevOps.
- **Modular Frontend Architecture**: Refactored `ResultsTabs.tsx` into 7 specialized, memoized sub-components for improved performance and maintainability.
- **Centralized API Orchestration**: Implemented `useAuthFetch` hook for standardized, authenticated API calls with proactive CSRF handling.
- **Security Hardening**: Enforced mandatory `CSRF_SECRET` validation in production environments.
- **Performance Optimization**: Memoized `StoryCard.tsx` to optimize dashboard rendering.

## [2.2.0] - 2026-01-30
### Added
- **Core Governance**: Integrated GitHub Actions for automated quality control (`Linting`, `CodeQL Security`, `Stale Bot`).
- **Agentic Workflows**: Created executable `.agent/workflows` for automated `Setup`, `Test`, and `Deploy` orchestration.
- **Enterprise Documentation**: Major overhaul of `README.md`, `ARCHITECTURE.md`, and `CHANGELOG.md` to production standards.
- **Lint Remediation**: Achieved zero-warning state across the frontend codebase.

## [2.1.0] - 2026-01-29
### Added
- **High-Fidelity Visuals**: Integrated `@xyflow/react` for interactive DFD exploration.
- **Visual Export**: Implemented High-Res **PNG Export** for all Data Flow Diagrams.
- **Premium UX**: Added glassmorphism-inspired loading sequences with animated phase indicators.
- **Self-Healing Diagrams**: Real-time AI-driven repair for Mermaid.js syntax errors.

## [2.0.0] - 2026-01-28
### Added
- **5-Layer Analysis Pipeline**: Formalized the requirements engineering process into 5 distinct architectural layers.
- **AI Engine Upgrade**: Migrated core processing to **Google Gemini 2.0 Flash**.
- **Vector Intelligence**: Implemented `pgvector` persistence for semantic requirement retrieval (RAG).
- **Asynchronous Orchestration**: Integrated **Upstash QStash** for serverless job execution.

## [1.0.0] - 2026-01-15
### Added
- Initial release of the Smart Requirements Analyzer.
- Basic IEEE-830 document generation.
- Supabase authentication and persistence.
