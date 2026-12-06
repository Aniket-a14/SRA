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

test('automated-backup workflow provisions pg_trgm, vector, and uuid-ossp before pg_restore', () => {
  const backupWorkflow = fs.readFileSync(path.join(ROOT, '.github/workflows/automated-backup.yml'), 'utf8');
  assert.match(backupWorkflow, /CREATE EXTENSION IF NOT EXISTS vector SCHEMA extensions;/);
  assert.match(backupWorkflow, /CREATE EXTENSION IF NOT EXISTS \\"uuid-ossp\\" SCHEMA extensions;/);
  assert.match(backupWorkflow, /CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public;/);
});
