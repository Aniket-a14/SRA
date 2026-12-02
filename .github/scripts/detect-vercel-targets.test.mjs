import test from 'node:test';
import assert from 'node:assert/strict';
import { detectVercelTargets } from './detect-vercel-targets.mjs';

test('skips all targets for documentation-only changes', () => {
  const result = detectVercelTargets({ changedFiles: ['README.md', 'docs/overview.md'] });
  assert.deepEqual(result, {
    frontend: false,
    backend: false,
    pdfRenderer: false,
    migrations: false,
  });
});

test('routes frontend-only changes strictly to frontend', () => {
  const result = detectVercelTargets({ changedFiles: ['frontend/app/page.tsx', 'frontend/vercel.json'] });
  assert.deepEqual(result, {
    frontend: true,
    backend: false,
    pdfRenderer: false,
    migrations: false,
  });
});

test('marks migrations=true when prisma schema or migration files change', () => {
  const result = detectVercelTargets({
    changedFiles: ['backend/prisma/schema.prisma', 'backend/prisma/migrations/20261130_test/migration.sql'],
  });
  assert.deepEqual(result, {
    frontend: false,
    backend: true,
    pdfRenderer: false,
    migrations: true,
  });
});

test('routes pdf-renderer-only changes strictly to pdfRenderer', () => {
  const result = detectVercelTargets({
    changedFiles: ['services/pdf-renderer/src/app.js'],
  });
  assert.deepEqual(result, {
    frontend: false,
    backend: false,
    pdfRenderer: true,
    migrations: false,
  });
});

test('fans out root workspace and Vercel CI changes to all three deploy targets', () => {
  const result = detectVercelTargets({
    changedFiles: ['.github/workflows/vercel-ci.yml', '.vercelignore'],
  });
  assert.deepEqual(result, {
    frontend: true,
    backend: true,
    pdfRenderer: true,
    migrations: false,
  });
});

test('respects explicit workflow_dispatch target selection', () => {
  assert.deepEqual(detectVercelTargets({ dispatchTarget: 'backend' }), {
    frontend: false,
    backend: true,
    pdfRenderer: false,
    migrations: false,
  });
  assert.deepEqual(detectVercelTargets({ dispatchTarget: 'pdf-renderer' }), {
    frontend: false,
    backend: false,
    pdfRenderer: true,
    migrations: false,
  });
  assert.deepEqual(detectVercelTargets({ dispatchTarget: 'all' }), {
    frontend: true,
    backend: true,
    pdfRenderer: true,
    migrations: false,
  });
});

test('deploys everything and waits for migrations when base diff is unavailable', () => {
  const result = detectVercelTargets({ assumeAllChanged: true });
  assert.deepEqual(result, {
    frontend: true,
    backend: true,
    pdfRenderer: true,
    migrations: true,
  });
});

test('routes packages/mcp-server changes to backend', () => {
  const result = detectVercelTargets({ changedFiles: ['packages/mcp-server/src/index.js'] });
  assert.deepEqual(result, {
    frontend: false,
    backend: true,
    pdfRenderer: false,
    migrations: false,
  });
});
