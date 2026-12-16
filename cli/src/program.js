import { Command } from 'commander';

import { CLI_VERSION } from './lib/version.js';
import { SUPPORTED_PROVIDER_LIST } from './lib/providers.js';
import { init } from './commands/init.js';
import { sync } from './commands/sync.js';
import { check } from './commands/check.js';
import { reverse } from './commands/reverse.js';
import { push } from './commands/push.js';
import { doctor } from './commands/doctor.js';
import { review } from './commands/review.js';
import { analyze } from './commands/analyze.js';
import { resume } from './commands/resume.js';
import { providers } from './commands/providers.js';
import { status } from './commands/status.js';
import { list, projects } from './commands/list.js';
import { formats } from './commands/formats.js';
import { hook } from './commands/hook.js';
import { generate } from './commands/generate.js';
import { impact } from './commands/impact.js';
import { mcpServe, mcpSetup } from './commands/mcp.js';
import { issues } from './commands/issues.js';
import { exportSpec } from './commands/export.js';
import { importArtifact } from './commands/import.js';
import { templatesCommand } from './commands/templates.js';
import { registerPlatformCommands } from './commands/platform/index.js';

/** The whole command tree. Built without running it, so tests can check docs against it. */
export function buildProgram() {
    const program = new Command();

    program
        .name('sra')
        .description('SRA CLI — bridging requirements and code')
        .version(CLI_VERSION);

    program
        .command('init')
        .description('Link this folder to an analysis on the SRA platform')
        .option('-a, --analysis <id>', 'link a specific analysis without prompting')
        .option('-p, --project <id>', 'restrict the choice to one project')
        .option('--backend-url <url>', 'override the platform URL')
        .action(init);

    program
        .command('analyze [source]')
        .description('Start an analysis from a file (or stdin) and wait for the spec')
        .option('-f, --format <id>', 'output format (see `sra formats`)')
        .option('-p, --project <id>', 'attach the analysis to a project')
        .option('--provider <name>', SUPPORTED_PROVIDER_LIST)
        .option('--model <name>', 'model id to run on (must belong to your key)')
        .option('--fallback <specs...>', 'ordered fallback <provider>:<model> pairs on rate/quota failure')
        .option('--profile <name>', 'generation persona')
        .option('--depth <n>', 'detail level, 1-5')
        .option('--strictness <n>', 'quality strictness, 1-5')
        .option('--reconcile', 'check the finished document for internal contradictions (show-only)')
        .option('--quick', 'skip review passes for a faster quick draft')
        .option('--max-tokens <n>', 'stop the run cleanly after spending this many tokens (20000-10000000)')
        .option('--gemini-plan <tier>', 'Gemini key plan (free | paid)')
        .option('--no-wait', 'queue and exit instead of following the run')
        .option('--json', 'machine-readable output')
        .action(analyze);

    program
        .command('resume')
        .description('Resume a failed or paused analysis from its saved checkpoint')
        .option('-a, --analysis <id>', 'resume a specific analysis')
        .option('--provider <name>', `switch provider (${SUPPORTED_PROVIDER_LIST})`)
        .option('--model <name>', 'model id on the selected provider')
        .option('--max-tokens <n|none>', 'set a token limit (20000-10000000), or none to remove it')
        .option('--no-wait', 'queue and exit instead of following the run')
        .option('--json', 'machine-readable output')
        .action(resume);

    program
        .command('reverse')
        .description('Generate a requirements spec from an existing codebase')
        .option('--path <dir>', 'directory to scan (defaults to the working directory)')
        .option('-f, --format <id>', 'output format (see `sra formats`)')
        .option('-p, --project <id>', 'attach the analysis to a project')
        .option('-n, --notes <text>', 'context the code cannot convey (audience, domain, goals)')
        .option('-y, --yes', 'skip the confirmation prompt')
        .option('--dry-run', 'write the digest locally without calling the platform')
        .option('--provider <name>', SUPPORTED_PROVIDER_LIST)
        .option('--model <name>', 'model id to run on (must belong to your key)')
        .option('--fallback <specs...>', 'ordered fallback <provider>:<model> pairs on rate/quota failure')
        .option('--no-wait', 'queue and exit instead of following the run')
        .option('--json', 'machine-readable output')
        .action(reverse);

    program
        .command('sync')
        .description('Pull the latest specification from the platform')
        .option('-a, --analysis <id>', 'sync a specific analysis and link it')
        .option('--json', 'machine-readable output')
        .action(sync);

    program
        .command('check')
        .description('Verify that requirements trace to files in this working tree')
        .option('-d, --deep', 'also confirm linked files mention the requirement\'s own terms')
        .option('-s, --suggest', 'propose files for requirement groups that have none')
        .option('--verify-tests', 'scan test files for @sra-req tags and reject unimplemented stubs')
        .option('--test-dir <dirs...>', 'directories to scan when using --verify-tests')
        .option('--strict', 'exit non-zero on any unlinked, missing, rotted link, or unimplemented test stub')
        .option('--json', 'machine-readable output')
        .action(check);

    program
        .command('generate')
        .description('Generate deterministic OpenAPI 3.1, Prisma/SQL drafts, and test scaffolds from your spec')
        .option('-a, --analysis <id>', 'fetch contracts from a specific analysis')
        .option('--out <dir>', 'output directory (default: .sra/generated)')
        .option('--openapi', 'generate OpenAPI 3.1 YAML scaffold')
        .option('--schema', 'generate Prisma and PostgreSQL DDL draft proposals')
        .option('--tests [targets]', 'generate test stubs (vitest,playwright,gherkin)')
        .option('--check', 'exit non-zero if committed generated files differ from the spec')
        .option('--dry-run', 'preview generated files without writing to disk')
        .option('--force', 'overwrite implemented test files when regenerating')
        .option('--offline', 'generate directly from local sra.spec.json without API calls')
        .option('--json', 'machine-readable output')
        .action(generate);

    program
        .command('impact [reqIds...]')
        .description('Analyze downstream Knowledge Graph and linked codebase impact for changed requirements')
        .option('-a, --analysis <id>', 'inspect a specific analysis')
        .option('-d, --depth <n>', 'max graph traversal depth (1-5)', '3')
        .option('--json', 'machine-readable output')
        .action(impact);

    program
        .command('push')
        .description('Publish local verification results and review decisions')
        .option('--new-version', 'create a new analysis version instead of updating in place')
        .option('--json', 'machine-readable output')
        .action(push);

    program
        .command('review')
        .description('Interactively approve or reject AI-generated requirements')
        .option('--all', 'revisit requirements that were already decided')
        .option('--push', 'publish the decisions when the review ends')
        .action(review);

    program
        .command('status')
        .description('Show the linked analysis, and optionally follow it live')
        .option('-a, --analysis <id>', 'inspect a specific analysis')
        .option('-w, --watch', 'stream pipeline progress until the run finishes')
        .option('--json', 'machine-readable output')
        .action(status);

    const providersCommand = program
        .command('providers')
        .alias('models')
        .description('List configured BYOK provider keys, discovered models, and live quotas')
        .option('--org <id>', 'show the keys of this organization')
        .option('--json', 'machine-readable output')
        .action(providers);

    program
        .command('list')
        .description('List the analyses on your account')
        .option('-l, --limit <n>', 'how many to show', '20')
        .option('--json', 'machine-readable output')
        .action(list);

    const projectsCommand = program
        .command('projects')
        .description('List your projects, or create, share and delete them')
        .option('--json', 'machine-readable output')
        .action(projects);

    program
        .command('formats')
        .description('Show the specification formats the platform can generate')
        .option('--json', 'machine-readable output')
        .action(formats);

    program
        .command('doctor')
        .description('Diagnose local setup, credentials and platform connectivity')
        .option('--org <id>', 'check the provider keys of this organization')
        .option('--json', 'machine-readable output')
        .action(doctor);

    program
        .command('hook [action]')
        .description('Install git pre-commit hook or GitHub Action workflow (install | uninstall | status | github-action)')
        .option('--json', 'machine-readable output')
        .action(hook);

    program
        .command('issues [action]')
        .description('Export portable backlog CSV/Markdown or sync GitHub Issues & PR comments via GITHUB_TOKEN (export | sync | pr-comment)')
        .option('-a, --analysis <id>', 'target analysis id')
        .option('-f, --format <fmt>', 'export format (markdown | csv | json)', 'markdown')
        .option('-o, --out <path>', 'write exported work items to file')
        .option('-r, --repo <owner/repo>', 'target GitHub repository')
        .option('--pr <number>', 'pull request number for pr-comment')
        .option('--offline', 'read directly from local sra.spec.json')
        .option('--dry-run', 'preview GitHub Issues or PR comment without mutating GitHub')
        .option('--json', 'machine-readable output')
        .action(issues);

    program
        .command('mcp')
        .description('Start SRA Model Context Protocol (MCP) server over stdio for Codex, Claude Code, and Cursor')
        .action(mcpServe);

    program
        .command('mcp-setup')
        .description('Write env-var-only MCP client configs (.codex/config.toml, .mcp.json, .cursor/mcp.json)')
        .option('--dir <path>', 'target project directory')
        .option('--json', 'machine-readable output')
        .action(mcpSetup);

    program
        .command('export')
        .description('Export specification to multi-sheet XLSX, CSV, TSV, or ReqIF 1.2 XML')
        .option('-a, --analysis <id>', 'target analysis id')
        .option('-f, --format <fmt>', 'output format (xlsx | csv | tsv | reqif)', 'xlsx')
        .option('-o, --out <path>', 'output file path')
        .option('--force', 'overwrite an existing output file')
        .option('--offline', 'export from local sra.spec.json without API calls')
        .option('--json', 'machine-readable output')
        .action(exportSpec);

    program
        .command('import <file>')
        .description('Import or merge an existing Excel, CSV, ReqIF, Word, PDF, or Markdown SRS into the platform')
        .option('-p, --project <id>', 'target project id')
        .option('--org <id>', 'organization id scope')
        .option('-t, --template <id>', 'template id or slug to enforce')
        .option('-f, --format <id>', 'built-in format id (ieee830, iso29148, volere, agile-prd, urs, frs, ds, iq, oq, pq, rtm)')
        .option('--infer', 'infer a custom FormatSpecV2 schema from the uploaded artifact')
        .option('--link', 'link the newly imported analysis in sra.config.json')
        .option('--merge', 'run 3-way spreadsheet/ReqIF merge update against an existing analysis')
        .option('-a, --analysis <id>', 'target analysis id when using --merge')
        .option('--in-place', 'apply merge in place instead of creating a new version')
        .option('--dry-run', 'preview parsed rows / diff without creating or modifying analyses')
        .option('--json', 'machine-readable output')
        .action(importArtifact);

    program
        .command('templates')
        .description('List FormatSpecV2 templates or compile an uploaded Excel/CSV/Word/Markdown file into a template')
        .option('--org <id>', 'organization id filter or owner scope')
        .option('-c, --category <cat>', 'document category (URS, FRS, DS, IQ, OQ, PQ, RTM, SRS, CUSTOM)')
        .option('--compile <file>', 'compile a company template file into a FormatSpecV2 schema')
        .option('--name <name>', 'compiled template name')
        .option('--prefix <prefix>', 'requirement ID prefix (e.g. URS, IQ)')
        .option('--save', 'save compiled template immediately')
        .option('--json', 'machine-readable output')
        .action(templatesCommand);

    registerPlatformCommands(program, { projects: projectsCommand, providers: providersCommand });

    return program;
}
