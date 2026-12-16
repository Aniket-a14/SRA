# Changelog

Release notes for SRA. The same notes are shown on the website.

## 5.2.1 (2026-12-16): Linked document sets, passkeys, better provider handling and more export languages

## Documents

- Document suites show which rows of the other documents a change affects, draft the updates together, and release the set as one numbered version. Sheets and exports gain a Traces to column.
- When you apply a change request or refine a section, the AI now also sees earlier changes, rows of linked documents and similar earlier work.
- Restore an earlier version from the version history. It is saved as a new version and nothing already saved is changed.
- A warning appears before refining a section you edited by hand, and a note under the quality score tells you when an edit has made it out of date.
- Importing a document reads the title, version, author and date from its cover page or file properties.

## Security

- Passkeys are available as another way to do the second sign-in step, once the authenticator app is on.
- Organizations get a 7-day period after requiring an authenticator app, so members can set one up first.

## Providers

- Document suites now generate on your own provider key, and organization work uses your organization's keys for resuming, repairing diagrams and generating suites.
- One member using up an organization's shared key is now visible to every member.
- A provider key that the AI service rejects shows as its own error instead of looking like a sign-in problem.
- Usage totals now count streamed answers, and long Claude answers are no longer cut off mid-way. Newer OpenAI models are listed.
- Saved keys with no model list, or switched off, now say so.

## Search and reuse

- A search match must now be above the cut-off measured for the search model, which removes more unrelated results.

## Exports

- Hindi and Chinese text in PDF and LaTeX exports, clickable web links, and rendered diagrams in the LaTeX and Typst files of the bundle download.

## Accessibility

- Better contrast and clearer names across the sidebar, settings, user menu and activity log.

## Command line

- `sra providers` and `sra doctor` take `--org`, `sra suites generate` takes `--provider` and `--model`, and a mistyped provider name is refused instead of changing the wrong key.
- Update with `npm install -g sra-srs-cli@latest`.

## 5.2.0 (2026-12-15): Authenticator app sign-in, five new document types and more suggestions

## Security

- Sign in with an authenticator app, with recovery codes, for password, Google and GitHub sign-ins. Set it up under Settings.
- Organizations can require an authenticator app for every member. Platform administrators must use one.
- Stored AI provider keys, network addresses and device details are encrypted, and each provider key is tied to its owner.
- The database shows a signed-in user only their own keys and sessions to any account that is not the app itself.

## Documents

- Five new document types: project plan, business case, architecture options, business analysis and use case specification.
- Sections that SRA calculates from your other sections, such as effort and schedule estimates, cost and benefit, critical path and option scores. They update when you save.
- Importing a document recalculates those sections and lists which numbers from your file were replaced.
- A risk priority number in the FMEA table, an Executive Summary in more formats, and optional Must/Should/Could/Won't priorities.

## Quality

- New suggestions for IEC 62304, Part 11, SOC 2, FMEA and threat model documents, and for payment card, financial controls, ISO 26262 and automotive process content when a document is about those. They never change the score.
- A suggestion when a requirement does not relate to a business objective, or an objective has no requirement.
- A warning when a new version scores lower than the one before, an optional generation seed, and a second person's approval for a baseline.

## Command line

- Update with `npm install -g sra-srs-cli@latest`.

## 5.1.2 (2026-12-13): Provider keys show less in the command line

## Command line

- `sra doctor` and `sra providers` now show only the last four characters of a saved AI provider key, so the start of a key never ends up in a pasted log or issue.
- Update with `npm install -g sra-srs-cli@latest`.

## 5.1.0 (2026-12-13): Organization workspaces, linked document sets, import and clear plans

## A workspace for your organization

- Register an organization in one step and invite your people with the role each one needs.
- Sign in to a personal and team workspace or to an organization workspace. The two are kept separate.
- Choose where your organization's documents are indexed for search, including options that send nothing to an outside service.
- Upload your own Word or PDF template and generate documents that follow it, including the way it numbers requirements.

## More document types and linked sets

- 23 built-in document types, from IEEE 830 and Agile PRD to the validation set used in regulated work (URS, FRS, DS, IQ, OQ, PQ and traceability matrix).
- Produce a linked set of documents from one brief, with trace links between them and a flag when a linked requirement is out of date.

## Bring in documents you already have

- Import Word, PDF, Markdown, LaTeX, Typst or text files. SRA works out which format or template each file follows and fills its sections.
- Pro, Team and Organization can import several files at once and put them in one project. Personal imports one file at a time.
- If a requirement could not be brought in, the import lists it instead of dropping it quietly.
- Requirement numbers already in your documents are kept, and new ones follow the same style.

## Plans and limits

- Personal is free and allows 3 documents a day. A new document, an import and an applied change request each count as one.
- Pro, Team and Organization have no daily limit. See the [pricing page](/pricing) to compare them.
- Organizations start with a 7 day free trial.

## Fixes

- LaTeX and Typst files no longer lose or gain characters such as backslashes, underscores and brackets when imported or exported.
- A wrong Gemini key is no longer saved as if it worked.
- Empty or damaged uploads now give a clear message instead of creating an empty document.
- `sra doctor` no longer prints the start of your API key.

## 5.0.0 (2026-12-02): Approved versions, change impact and links to your engineering tools

## Approvals and change impact

- Freeze an approved version as a baseline, so everyone knows what was signed off.
- Before you accept a change, see which requirements, tests and parts of the design it touches.

## Start from what you already have

- Attach PDFs, text or Markdown files and images to your brief.
- Generate an API outline and starter tests from your requirements. The same input always gives the same output.

## Connect your tools

- Keep GitHub Issues in step with your requirements, or export the backlog as CSV or JSON.
- Let Codex, Claude Code or Cursor read your specification while they work.
- See how much of your AI provider allowance each step of a run used.

## Reliability

- Long runs recover better from slow or dropped connections.

## 4.3.0 (2026-11-30): Edit together, share projects and export cleanly

## Edit at the same time

- Several people can edit one document without overwriting each other.
- See who is online and which section they are in.
- Undo and redo your own changes.

## Share a project

- Invite people with a link.
- **Owners** manage access and finalize documents, **editors** write and refine, and **viewers** read and export.

## Better exports

- PDF, Word, LaTeX, Markdown, Typst, Overleaf and ZIP downloads include the latest edits.
- Cleaner, more consistent layout for printing in all four writing formats.

## 4.2.2 (2026-08-30): Find your work and pick up where you left off

## Search and shortcuts

Press **Cmd+K** (or **Ctrl+K**) to search your specifications and projects, or to start something new.

## Follow your runs

- A side panel lists running, finished and failed runs, with progress and the reason for any failure.
- If a run stops, for example because your provider quota ran out, resume it from the last finished step.
- When you come back, you are told what finished and what needs attention.

## Know what to do next

- Each document suggests next steps, such as exporting to Word, drawing a diagram or refining it by chat.
- See which AI model wrote a document and how it scored on quality.
- Start from a ready-made example for online shops, telehealth, finance or AI products.

## 4.2.1 (2026-08-30): Print-ready documents, Overleaf and version comparison

## Exports

- Download as LaTeX or Typst, or print a clean PDF with a cover page.
- **Open in Overleaf** creates an editable project there, with nothing to install.
- One ZIP download contains the document in every format, plus its diagrams.

## Compare and refine

- Compare any two versions and see what was added, removed or changed.
- Refinement now follows the structure of whichever writing format you chose.

## Also improved

- Stopping a reply now stops it using your AI provider allowance.
- Public pages load faster.
- Security fixes across the product.

## 4.2.0 (2026-07-25): Document existing software and check code against requirements

## Document software you already built

`sra reverse` reads your repository and writes a specification for it. Files that Git ignores are left out. Run `sra reverse --dry-run` first to see what would be sent.

Links it finds between requirements and files are marked **proposed** until `sra check` confirms them.

## Check requirements in your build

| Option | What it does |
| --- | --- |
| `--deep` | Confirms linked files still mention the requirement |
| `--suggest` | Suggests files for requirements with no link |
| `--strict` | Fails the build if anything is unverified |

## Other changes

- New commands to start an analysis, follow its progress, and list your work and the available formats.
- Publishing results now works for every writing format, and no longer changes the structure of your document.
- Fixed: edits to some formats were not being saved.

## If you are upgrading

- The package is now `@sra-srs/sra-cli`. Remove the old one first so you do not have two copies.
- An API key set in your environment is no longer saved to a file. If an older configuration file contains a key, replace that key.

## 4.1.0 (2026-07-23): Choose which AI writes your documents

## Your choice of AI

- Add your key under **Settings, AI providers** and choose the provider and model for each analysis.
- Keys are stored encrypted and are never shown in full again.
- If a key is missing, you are told which one. Another provider is never used in its place.

## Progress you can watch

Each step appears as it finishes, and replies in chat appear as they are written.

## One design

The website and the app now look and behave the same way.

## Removed

The code samples tab and the separate quality score tab were removed. Quality is still checked before a document reaches you, and problems appear in the validation report.

## 4.0.3 (2026-05-24): Clearer setup guides

- Setup and operating instructions now match how the product works.
- Requirements for installing it are stated up front.
- Broken links were fixed.

## 4.0.0 (2026-02-18): A command line tool for developers

## Keep code and specification together

- `sra init` links a folder to a specification.
- `sra sync` downloads it.
- `sra check` confirms that the files listed for each requirement exist.
- `sra push` sends the results back, where they appear next to each requirement.

The check shows that the linked files are there. It does not prove a requirement is built correctly.

## In the web app

Requirements show their verification status, and exported documents list the files behind each one.

## 3.2.1 (2026-02-14): Long documents finish more reliably

- A slow or rate-limited AI service no longer ends your run. It is retried.
- The workspace is ready to use sooner, because diagrams and tabs load when you open them.

## 3.2.0 (2026-02-12): Documents are written in steps and checked for quality

## Three steps

| Step | What happens |
| --- | --- |
| Product owner | Turns your notes into scope and features, most valuable first |
| Architect | Designs a technical approach |
| Developer | Writes the specification in your chosen format |

## Quality checks

Each draft is scored for clarity, completeness and consistency, and checked against the material it was based on. Weak drafts are improved before delivery.

## Stable requirement numbers

Requirements are numbered per project, so you can refer to them in change requests and test plans.

## 3.1.1 (2026-02-01): Fewer timeouts at busy times

We upgraded how the service stores and reads data. You should see fewer interruptions when many people are using it. There is nothing you need to do.

## 3.1.0 (2026-02-01): Faster recovery if something goes wrong

- The service can be rebuilt quickly and the same way every time.
- We wrote down how your data is encrypted and how incidents are handled.

## 3.0.9 (2026-02-01): Fixed: new projects could not be created

Version 3.0.0 introduced a fault that reported a new project as failed. It is fixed. Projects created during that time were saved and are available.

## 3.0.10 (2026-02-01): Encrypted backups and an activity record

- Weekly backups are encrypted and verified.
- Creating, deleting, finalizing and exporting are recorded, and unusual activity is flagged.
- Automated security checks run daily.
- Pages refresh their own data, so you see current results without reloading.

## 3.0.0 (2026-01-31): Security and speed review

- Stronger protection for signed-in actions.
- Large documents stay responsive while you edit.

This release also introduced a fault in creating projects, fixed in 3.0.9 the next day.

## 2.2.0 (2026-01-30): Automatic checks on every change

Every change is tested automatically before it reaches you, and the guides were rewritten.

## 2.1.0 (2026-01-29): Diagrams you can explore

- Pan and zoom data flow diagrams.
- Download any diagram as a high-resolution image.
- A diagram that fails to draw is repaired automatically.
- Loading screens show which step is running.

## 2.0.0 (2026-01-28): A step-by-step analysis that runs in the background

- Five defined steps, so you can see how a specification was produced.
- Earlier specifications can inform new ones, which keeps wording and structure consistent.
- Runs continue in the background. You can close the page and come back.

## 1.0.0 (2026-01-15): First release

The first public release of SRA. Turn rough notes into a structured requirements specification you can review, saved to your account.
