// Classifies changed repository paths into the Vercel deployment targets
// and determines whether Supabase schema migrations must finish before deploy.

const SHARED_WORKFLOW_PATHS = new Set([
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  '.vercelignore',
  '.github/workflows/vercel-ci.yml',
  '.github/scripts/detect-vercel-targets.mjs',
  '.github/scripts/detect-vercel-targets.test.mjs',
]);

const FRONTEND_PATHS = new Set([
  'scripts/sync-contracts.mjs',
]);

const BACKEND_PATHS = new Set([
  'vercel.json',
]);

/**
 * Determine which Vercel targets and migration gates apply.
 *
 * @param {object} options
 * @param {string[]} [options.changedFiles]
 * @param {string} [options.dispatchTarget] - 'all' | 'frontend' | 'backend' | 'pdf-renderer'
 * @param {boolean} [options.assumeAllChanged]
 * @returns {{ frontend: boolean, backend: boolean, pdfRenderer: boolean, migrations: boolean }}
 */
export function detectVercelTargets({
  changedFiles = [],
  dispatchTarget = '',
  assumeAllChanged = false,
} = {}) {
  const normalizedTarget = (dispatchTarget || '').trim();
  if (normalizedTarget === 'all') {
    return { frontend: true, backend: true, pdfRenderer: true, migrations: false };
  }
  if (normalizedTarget === 'frontend') {
    return { frontend: true, backend: false, pdfRenderer: false, migrations: false };
  }
  if (normalizedTarget === 'backend') {
    return { frontend: false, backend: true, pdfRenderer: false, migrations: false };
  }
  if (normalizedTarget === 'pdf-renderer') {
    return { frontend: false, backend: false, pdfRenderer: true, migrations: false };
  }

  if (assumeAllChanged) {
    return { frontend: true, backend: true, pdfRenderer: true, migrations: true };
  }

  let frontend = false;
  let backend = false;
  let pdfRenderer = false;
  let migrations = false;

  for (const rawFile of changedFiles) {
    const file = rawFile.trim();
    if (!file) continue;

    if (SHARED_WORKFLOW_PATHS.has(file)) {
      frontend = true;
      backend = true;
      pdfRenderer = true;
      continue;
    }

    if (file.startsWith('frontend/') || FRONTEND_PATHS.has(file)) {
      frontend = true;
    }

    if (file.startsWith('backend/') || file.startsWith('packages/contracts/') || file.startsWith('packages/mcp-server/') || BACKEND_PATHS.has(file)) {
      backend = true;
    }

    if (file.startsWith('services/pdf-renderer/') || file.startsWith('packages/contracts/')) {
      pdfRenderer = true;
    }

    if (file === 'backend/prisma/schema.prisma' || file.startsWith('backend/prisma/migrations/')) {
      migrations = true;
    }
  }

  return { frontend, backend, pdfRenderer, migrations };
}

function main() {
  const rawList = process.env.CHANGED_FILES || '';
  const dispatchTarget = process.env.DISPATCH_TARGET || '';
  const assumeAllChanged = process.env.ASSUME_ALL_CHANGED === 'true';

  const result = detectVercelTargets({
    changedFiles: rawList.split(/\r?\n/),
    dispatchTarget,
    assumeAllChanged,
  });

  const lines = [
    `frontend=${result.frontend}`,
    `backend=${result.backend}`,
    `pdf_renderer=${result.pdfRenderer}`,
    `migrations=${result.migrations}`,
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
