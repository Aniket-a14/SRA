import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

function extractTriggerPaths(yamlText, eventName) {
  const lines = yamlText.split(/\r?\n/);
  const paths = [];
  let inOn = false;
  let inEvent = false;
  let inPaths = false;

  for (const line of lines) {
    if (/^on:\s*$/.test(line)) {
      inOn = true;
      continue;
    }
    if (inOn && /^[a-zA-Z0-9_-]+:/.test(line)) break;
    if (!inOn) continue;

    const eventMatch = line.match(/^  ([a-zA-Z0-9_-]+):\s*$/);
    if (eventMatch) {
      inEvent = eventMatch[1] === eventName;
      inPaths = false;
      continue;
    }
    if (!inEvent) continue;

    if (/^    paths:\s*$/.test(line)) {
      inPaths = true;
      continue;
    }
    if (inPaths && /^    [a-zA-Z0-9_-]+:/.test(line)) {
      inPaths = false;
      continue;
    }
    if (inPaths) {
      const itemMatch = line.match(/^\s*-\s*["']?([^"']+)["']?\s*$/);
      if (itemMatch) paths.push(itemMatch[1]);
    }
  }
  return paths;
}

const matchesAnyPattern = (filePath, patterns) =>
  patterns.some((pattern) => path.posix.matchesGlob(filePath, pattern));

test('CLI CI triggers on workspace dependencies, contracts, and workflow changes while skipping frontend and docs', () => {
  const cliWorkflow = fs.readFileSync(path.join(ROOT, '.github/workflows/cli.yml'), 'utf8');
  const pushPaths = extractTriggerPaths(cliWorkflow, 'push');
  const prPaths = extractTriggerPaths(cliWorkflow, 'pull_request');

  const expectedPatterns = [
    'cli/**',
    '.github/workflows/cli.yml',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    '.npmrc',
    'packages/contracts/**',
    'packages/mcp-server/**',
    'scripts/sync-contracts.mjs',
  ];

  assert.deepEqual(pushPaths, expectedPatterns);
  assert.deepEqual(prPaths, expectedPatterns);

  const shouldTrigger = [
    'cli/src/commands/mcp.js',
    'pnpm-lock.yaml',
    '.github/workflows/cli.yml',
    'packages/contracts/src/requirements.js',
    'packages/mcp-server/src/index.js',
    'scripts/sync-contracts.mjs',
    'package.json',
    'pnpm-workspace.yaml',
    '.npmrc',
  ];
  for (const file of shouldTrigger) {
    assert.equal(matchesAnyPattern(file, prPaths), true, `Expected ${file} to trigger CLI CI`);
  }

  const shouldSkip = [
    'frontend/app/page.tsx',
    'docs/ARCHITECTURE.md',
    'README.md',
  ];
  for (const file of shouldSkip) {
    assert.equal(matchesAnyPattern(file, prPaths), false, `Expected ${file} to skip CLI CI`);
  }

  assert.match(cliWorkflow, /pnpm run contracts:check/);
  assert.match(cliWorkflow, /pnpm run test:cli/);
});

const stepNames = (workflow) => [...workflow.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1].trim());

test('the backup drill builds its database from the backup, with no hardcoded extension layout', () => {
  const backupWorkflow = fs.readFileSync(path.join(ROOT, '.github/workflows/automated-backup.yml'), 'utf8');
  const prepare = fs.readFileSync(path.join(ROOT, '.github/scripts/prepare-restore-drill.sh'), 'utf8');

  // The 2026-12-11 failure: a hardcoded `pg_trgm SCHEMA public` while production had moved it.
  // Neither file may name an extension in a CREATE EXTENSION line; both read it from the dump.
  assert.doesNotMatch(backupWorkflow, /CREATE EXTENSION/);
  assert.match(backupWorkflow, /backup-cli\.js inspect "\$BACKUP_NAME"/);
  assert.match(backupWorkflow, /prepare-restore-drill\.sh/);
  assert.doesNotMatch(prepare, /CREATE EXTENSION IF NOT EXISTS (?!%I)/);
  assert.match(prepare, /format\('CREATE EXTENSION IF NOT EXISTS %I SCHEMA %I', :'ext', :'sch'\)/);

  // The app schema cannot exist without the vector type; a dump that lists none is an error.
  assert.match(prepare, /\$2=="vector"/);
});

test('the backup drill checks every table, not a floor', () => {
  const backupWorkflow = fs.readFileSync(path.join(ROOT, '.github/workflows/automated-backup.yml'), 'utf8');
  assert.match(backupWorkflow, /\[ "\$TABLE_COUNT" -eq "\$EXPECTED" \]/);
  assert.doesNotMatch(backupWorkflow, /Expected >= 15 restored tables/);
});

test('the backup is uploaded before the drill, so a drill problem cannot discard it', () => {
  const backupWorkflow = fs.readFileSync(path.join(ROOT, '.github/workflows/automated-backup.yml'), 'utf8');
  const names = stepNames(backupWorkflow);
  const at = (prefix) => {
    const index = names.findIndex((name) => name.startsWith(prefix));
    assert.notEqual(index, -1, `step "${prefix}" not found in: ${names.join(' | ')}`);
    return index;
  };
  assert.ok(at('Verify backup integrity') < at('Upload verified backup to artifact storage'));
  assert.ok(at('Upload verified backup to artifact storage') < at('Restore drill'));
  assert.ok(at('Upload verified backup to S3/R2') < at('Restore drill'));
  // The drill still gates the run: failure notice and success notice come after it.
  assert.ok(at('Restore drill') < at('Notify on failure'));
  assert.ok(at('Restore drill') < at('Send success notification'));
});

test('every migration that moves or creates an extension is covered by the drill reading the dump', () => {
  // Any such migration changes where the dump says an extension lives. That is safe only while
  // the drill derives its layout from the dump, which the first test pins. This test makes the
  // coupling visible: it lists the migrations in question so a reviewer sees what the drill
  // is following, and fails if the drill ever stops reading the dump.
  const migrationsDir = path.join(ROOT, 'backend/prisma/migrations');
  const touching = fs.readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => {
      const file = path.join(migrationsDir, entry.name, 'migration.sql');
      return fs.existsSync(file)
        && /(ALTER|CREATE) EXTENSION/i.test(fs.readFileSync(file, 'utf8'));
    })
    .map((entry) => entry.name);
  assert.ok(touching.length > 0, 'expected at least the migrations that create vector and pg_trgm');
  const backupWorkflow = fs.readFileSync(path.join(ROOT, '.github/workflows/automated-backup.yml'), 'utf8');
  assert.match(backupWorkflow, /backup-cli\.js inspect/, `drill must read the dump; extension migrations: ${touching.join(', ')}`);
});
