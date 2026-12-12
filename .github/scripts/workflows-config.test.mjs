import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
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

const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const stepNames = (workflow) => [...workflow.matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1].trim());

test('the backup drill builds its database from the backup, with no hardcoded layout', () => {
  const backupWorkflow = read('.github/workflows/automated-backup.yml');
  const run = read('.github/scripts/run-restore-drill.sh');
  const prepare = read('.github/scripts/prepare-restore-drill.sh');

  // The 2026-12-11 failure: a hardcoded `pg_trgm SCHEMA public` while production had moved it.
  // Nothing may name an extension or a role in SQL; all of it comes from `backup-cli inspect`.
  assert.doesNotMatch(backupWorkflow, /CREATE EXTENSION/);
  assert.doesNotMatch(run, /CREATE EXTENSION|CREATE ROLE/);
  assert.doesNotMatch(prepare, /CREATE EXTENSION IF NOT EXISTS (?!%I)/);
  assert.doesNotMatch(prepare, /sra_(api|worker)_role/);
  assert.match(backupWorkflow, /run-restore-drill\.sh/);
  assert.match(run, /backup-cli\.js inspect "\$BACKUP_NAME"/);
  assert.match(run, /prepare-restore-drill\.sh/);
  assert.match(prepare, /format\('CREATE EXTENSION IF NOT EXISTS %I SCHEMA %I', :'ext', :'sch'\)/);
  assert.match(prepare, /format\('CREATE ROLE %I NOLOGIN', :'role'\)/);
  // The app schema cannot exist without the vector type; a dump that lists none is an error.
  assert.match(prepare, /\$2=="vector"/);
});

test('the backup drill checks every table, not a floor', () => {
  const run = read('.github/scripts/run-restore-drill.sh');
  assert.match(run, /\[ "\$TABLE_COUNT" -eq "\$EXPECTED" \]/);
  // Tables an extension creates itself are not in the dump's table of contents.
  assert.match(run, /deptype = 'e'/);
  assert.doesNotMatch(read('.github/workflows/automated-backup.yml'), /Expected >= 15 restored tables/);
});

test('the backup is opened and uploaded before the drill, so a drill problem cannot discard it', () => {
  const backupWorkflow = read('.github/workflows/automated-backup.yml');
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
  // `verify` only checksums; the gate before upload must also decrypt and read the dump.
  const verifyStep = backupWorkflow.slice(
    backupWorkflow.indexOf('- name: Verify backup integrity'),
    backupWorkflow.indexOf('- name: Upload verified backup to artifact storage')
  );
  assert.match(verifyStep, /backup-cli\.js inspect/);
});

test('the drill can only ever touch the drill database', () => {
  const run = read('.github/scripts/run-restore-drill.sh');
  // backup-cli loads backend/.env without overriding; a production DATABASE_URL there must not
  // reach the drill. The export has to come before the first backup-cli call.
  const pin = run.indexOf('export DATABASE_URL="$DIRECT_URL"');
  assert.notEqual(pin, -1, 'run-restore-drill.sh must pin DATABASE_URL to DIRECT_URL');
  assert.ok(pin < run.indexOf('backup-cli.js'), 'the pin must come before the first backup-cli call');
});

test('"no backup found" guards can fire: xargs never runs ls with no files', () => {
  const backupWorkflow = read('.github/workflows/automated-backup.yml');
  // Without -r, GNU xargs runs `ls -t` once with no arguments, which lists the current
  // directory, so LATEST_BACKUP was never empty and an unrelated file could be uploaded.
  assert.doesNotMatch(backupWorkflow, /xargs -0 ls/);
  assert.equal([...backupWorkflow.matchAll(/xargs -0r ls -t/g)].length, 3);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xargs-'));
  fs.mkdirSync(path.join(dir, 'backups'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  const latest = (flags) => spawnSync('bash', ['-c',
    `find backups -maxdepth 1 -name '*.enc' -type f -print0 | xargs ${flags} ls -t | head -1`],
    { cwd: dir, encoding: 'utf8' }).stdout.trim();
  assert.equal(latest('-0r'), '');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the drill scripts are valid bash', () => {
  for (const script of ['run-restore-drill.sh', 'prepare-restore-drill.sh']) {
    const result = spawnSync('bash', ['-n', path.join(ROOT, '.github/scripts', script)], { encoding: 'utf8' });
    assert.equal(result.status, 0, `${script}: ${result.stderr}`);
  }
});

test('a CI job runs the real drill whenever something that can break it changes', () => {
  const drillWorkflow = read('.github/workflows/backup-drill.yml');
  // Everything the drill depends on must trigger it: the nightly workflow, the scripts, the
  // composite action, any migration (a new extension or a moved one changes the dump), and the
  // backup code. `workflows-config.test.mjs` otherwise only ran on CLI changes.
  const required = [
    '.github/workflows/automated-backup.yml',
    '.github/scripts/**',
    '.github/actions/install-pg17-client/**',
    'backend/prisma/migrations/**',
    'backend/src/services/backupService.js',
    'backend/scripts/backup-cli.js',
  ];
  for (const trigger of required) {
    assert.ok(drillWorkflow.includes(`'${trigger}'`), `backup-drill.yml must trigger on ${trigger}`);
  }
  assert.match(drillWorkflow, /node --test \.github\/scripts\/workflows-config\.test\.mjs/);
  // The same script as the nightly run, not a copy.
  assert.match(drillWorkflow, /bash \.\.\/\.github\/scripts\/run-restore-drill\.sh/);
  // Source and drill are separate servers, because roles are cluster-wide.
  assert.match(drillWorkflow, /5433:5432/);
  assert.match(drillWorkflow, /5434:5432/);
  // Both layouts production can be in.
  assert.match(drillWorkflow, /skip_migration: ''/);
  assert.match(drillWorkflow, /skip_migration: '20261211180000'/);
});

test('the pg_trgm move migration the drill is exercised with still exists', () => {
  const migrationsDir = path.join(ROOT, 'backend/prisma/migrations');
  assert.ok(
    fs.readdirSync(migrationsDir).some((name) => name.startsWith('20261211180000_')),
    'backup-drill.yml skips migration 20261211180000 to test the layout where the move was refused'
  );
});
