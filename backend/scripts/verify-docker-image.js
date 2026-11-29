import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const suffix = `${process.pid}-${Date.now()}`;
const image = `sra-backend:verify-${suffix}`;
const container = `sra-backend-verify-${suffix}`;

function docker(args, { allowFailure = false } = {}) {
    const result = spawnSync('docker', args, { cwd: repoRoot, encoding: 'utf8' });
    if (result.error) throw result.error;
    if (!allowFailure && result.status !== 0) {
        throw new Error(`docker ${args[0]} failed (${result.status}): ${result.stderr || result.stdout}`);
    }
    return result.stdout.trim();
}

let containerAttempted = false;
let imageBuilt = false;
let interrupted = false;
process.once('SIGINT', () => { interrupted = true; });
process.once('SIGTERM', () => { interrupted = true; });

try {
    console.log('Building the backend Docker image');
    docker(['build', '-f', 'backend/Dockerfile', '-t', image, '.']);
    imageBuilt = true;

    if (interrupted) throw new Error('Interrupted after image build');
    containerAttempted = true;
    docker([
        'run', '-d', '--name', container,
        '-p', '127.0.0.1::3000',
        '-e', 'NODE_ENV=production',
        '-e', 'MOCK_QSTASH=true',
        '-e', 'DATABASE_URL=postgresql://local:placeholder@127.0.0.1:5432/sra_test',
        '-e', 'GEMINI_API_KEY=local-placeholder-only',
        '-e', 'JWT_SECRET=local-placeholder-jwt-secret-0123456789abcd',
        '-e', 'COOKIE_SECRET=local-placeholder-cookie-secret',
        '-e', 'ENCRYPTION_KEY=local-placeholder-encryption-key',
        '-e', 'ENCRYPTION_SALT=local-placeholder-salt',
        '-e', 'QSTASH_TOKEN=local-placeholder-qstash',
        '-e', 'BACKUP_ENCRYPTION_SALT=local-placeholder-backup-salt',
        '-e', 'BACKEND_URL=https://sra-api.invalid',
        '-e', 'FRONTEND_URL=https://sra.invalid',
        '-e', 'QSTASH_CURRENT_SIGNING_KEY=local-placeholder-current-signing-key',
        '-e', 'QSTASH_NEXT_SIGNING_KEY=local-placeholder-next-signing-key',
        image
    ]);

    const portMapping = docker(['port', container, '3000/tcp']);
    const port = portMapping.match(/^127\.0\.0\.1:(\d+)$/)?.[1];
    if (!port) throw new Error(`Could not determine the host port for ${container}: ${portMapping}`);
    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
        if (interrupted) throw new Error('Interrupted while waiting for backend startup');
        try {
            const response = await fetch(`${baseUrl}/api/health/live`, { signal: AbortSignal.timeout(1000) });
            if (response.ok) {
                await response.json();
                ready = true;
                break;
            }
        } catch (error) {
            if (!(error instanceof Error)) throw error;
        }
        await delay(1000);
    }
    if (!ready) {
        throw new Error(`Container did not answer /api/health/live. Logs:\n${docker(['logs', container], { allowFailure: true })}`);
    }

    for (const path of ['/api/health/live', '/api/formats', '/']) {
        const response = await fetch(`${baseUrl}${path}`, { signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
        await response.json();
        console.log(`${path}: HTTP ${response.status}, valid JSON`);
    }
} finally {
    try {
        if (containerAttempted) {
            const containerId = docker(['ps', '-aq', '--filter', `name=^/${container}$`]);
            if (containerId) {
                const runningId = docker(['ps', '-q', '--filter', `name=^/${container}$`]);
                if (runningId) docker(['stop', '--time', '40', container]);
                docker(['rm', container]);
            }
        }
    } finally {
        if (imageBuilt) {
            const images = docker(['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}']);
            if (images.split('\n').includes(image)) docker(['image', 'rm', image]);
        }
    }
}
