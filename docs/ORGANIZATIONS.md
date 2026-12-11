# Organizations, templates, suites and spreadsheets

Behaviour that is not obvious from the API routes. Code is the source of truth; each section
names the file that decides it.

## Roles

Decided in `backend/src/utils/ownership.js`.

| Organization role | Project with no team | Project owned by a team | Create documents | Approve baselines | Manage templates | Manage members, keys, policies |
|---|---|---|---|---|---|---|
| OWNER, ADMIN | owner | owner | yes | yes | yes | yes |
| STANDARDS_ARCHITECT | editor | editor | yes | no | yes | no |
| APPROVER | editor | editor | yes | yes | no | no |
| MEMBER | editor | none, unless in the team | yes | no | no | no |
| AUDITOR | viewer | viewer | no | no | no | no |

- A team joins an organization only when the team's owner attaches it.
- API keys need the `read`, `write` or `admin` scope that matches the route.
- Removing a member also removes their project and team grants and pending invites inside the
  organization, and moves custody of their organization documents to the owner.
- An owner cannot delete their account while others are in the organization. Transfer first:
  `POST /organizations/:id/transfer-ownership` with `{ "userId": "..." }`.

## Policies

These policies are enforced by the server. Any other key is stored and ignored.

- `defaultFormatId`: used for a new analysis in the organization when the request names no format.
- `requireOrgProviderKeys`: organization work uses only the organization's provider keys.
- `security.restrictInvitesToDomain`: invites are refused unless the address is on the organization's domain.
- `baselineRulesByCategory.<category>.requiredApproverRole`: the role that may approve a baseline in that category (default `APPROVER`).
- `embeddings`: how the organization's documents are indexed (keyword only, its own server, a server
  run for it, or its own OpenAI or Gemini key). Nothing is sent to an outside indexing service unless
  the organization chooses a key.
- `allowSharedKnowledge`: whether the organization's own drafts may use the shared knowledge pool.
  Organization documents are never added to it, whatever this says.

An organization key is only ever used for a current member who may create documents.

## Spreadsheet round trip

`packages/contracts/src/sheet.js` builds every export (web, CLI, MCP, suite workbook) and reads
every merge and import. For all built-in formats:

- merging an unchanged export changes nothing and creates no version;
- merging the same edited file twice changes nothing the second time.

XLSX has a `Requirements` tab, one tab per table section and a `Traceability Matrix` tab. Do not
edit the `SRA Row Key` column: it identifies a table row when its visible values change.

A merge never deletes. A blank cell leaves the stored value alone. Anything that cannot be
written is listed in `diffSummary.unapplied` with the reason.

Import picks a format in this order: the chosen template or format; otherwise the format the file
declares (`_sra_meta` tab or `formatSpecSnapshot`); otherwise IEEE-830. An unknown format id, or a
declared format that cannot be read, is an error.

## Evolve

`POST` evolve asks the selected model for the changed sections only. Nothing is saved when the
call fails (the provider's error is returned), the reply is not usable JSON (422 `EVOLVE_INVALID_RESPONSE`), the document
does not fit the model (422 `DOCUMENT_TOO_LARGE`), or the reply drops an ID that the change
request did not name (422 `REQUIREMENT_IDS_LOST`).

## Suites

Whether a model runs depends on `mode`, and the two routes default differently on purpose:

- `POST /suites/:id/nodes/:slotKey/generate` defaults to `scaffold`, which does not call a model.
  It produces a draft scaffold (`resultQuality: PARTIAL`, `metadata.scaffold: true`): upstream
  requirements are carried over with trace links, coverage is `Pending`, and results, observed
  values and evidence are empty. Nothing in it is verified. Send `{ "mode": "ai" }` to have the
  writer model draft the document with the account's own provider key. The studio offers both
  buttons; `sra suites generate` sends no mode, so it creates a scaffold.
- `POST /suites/generate-chain` and `generate-all` default to `ai` and write the whole set
  together with the account's provider key. Send `{ "mode": "scaffold" }` for scaffolds only.

Generating a slot again adds a new version.

A trace link stores a hash of the upstream requirement. Reading the suite compares it with the
latest upstream version and marks the link suspect when the requirement changed or was removed,
however the edit was made. Resolving a link accepts the current wording
(`backend/src/services/suiteTraceService.js`).

## Upgrading

Run `pnpm --filter backend exec prisma migrate deploy` (needs `DIRECT_URL` on port 5432, not the
pooler). Two migrations apply:

- `20261208140000_organizations_templates_suites_and_convergence`
- `20261208150000_organizations_rls_and_user_fk_hardening`

The first file was edited during review. A database that already applied the earlier copy
upgrades correctly with the second migration; Prisma may report that the first one's checksum
differs.
