import { spawn } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import { compile as nodeTectonicCompile } from 'node-tectonic';

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const LINUX_CA_CANDIDATES = [
    '/etc/ssl/certs/ca-certificates.crt',
    '/etc/pki/tls/certs/ca-bundle.crt',
    '/etc/ssl/certs/ca-bundle.crt',
    '/etc/ssl/cert.pem'
];

export function resolveBundledPath(relativePath, { cwd = process.cwd(), existsSync = fsSync.existsSync } = {}) {
    const candidates = [
        path.resolve(cwd, relativePath),
        path.resolve(MODULE_ROOT, relativePath)
    ];
    for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate;
    }
    return null;
}

export function ensureTlsCertEnv(env = {}, { existsSync = fsSync.existsSync } = {}) {
    if (env.SSL_CERT_FILE || process.platform === 'darwin') return env;
    for (const candidate of LINUX_CA_CANDIDATES) {
        if (existsSync(candidate)) {
            return { ...env, SSL_CERT_FILE: candidate };
        }
    }
    try {
        const fallbackCaPath = path.join(os.tmpdir(), 'sra-node-root-cas.pem');
        if (!existsSync(fallbackCaPath) && Array.isArray(tls.rootCertificates) && tls.rootCertificates.length > 0) {
            fsSync.writeFileSync(fallbackCaPath, `${tls.rootCertificates.join('\n')}\n`, 'utf8');
        }
        if (existsSync(fallbackCaPath)) {
            return { ...env, SSL_CERT_FILE: fallbackCaPath };
        }
    } catch {
        // Best-effort fallback when system CA store is absent.
    }
    return env;
}

export function buildTectonicCliArgs({ inputPath, outputDir, onlyCached = false, untrusted = true, args = [] }) {
    const cliArgs = [...args];
    if (onlyCached) cliArgs.push('--only-cached');
    if (untrusted) cliArgs.push('--untrusted');
    cliArgs.push('--outdir', outputDir, inputPath);
    return cliArgs;
}

function runTectonicBinary({ binPath, args, cwd, env, timeout, spawnImpl = spawn }) {
    return new Promise((resolve, reject) => {
        const child = spawnImpl(binPath, args, {
            cwd,
            env,
            windowsHide: true
        });

        let stdout = '';
        let stderr = '';
        let settled = false;
        let timedOut = false;
        let timeoutId = null;

        if (timeout != null && Number.isFinite(timeout) && timeout > 0) {
            timeoutId = setTimeout(() => {
                timedOut = child.kill('SIGTERM');
            }, timeout);
            timeoutId.unref();
        }

        child.stdout?.on('data', (chunk) => {
            stdout += chunk.toString();
        });
        child.stderr?.on('data', (chunk) => {
            stderr += chunk.toString();
        });
        child.on('error', (err) => {
            if (settled) return;
            settled = true;
            if (timeoutId) clearTimeout(timeoutId);
            reject(err);
        });
        child.on('close', (code) => {
            if (settled) return;
            settled = true;
            if (timeoutId) clearTimeout(timeoutId);
            resolve({ exitCode: code, timedOut, stdout, stderr });
        });

        child.stdin?.end();
    });
}

function diagnoseFailure({ exitCode, timedOut, stderr }, pdfExists) {
    if (timedOut) {
        return { code: 'timeout', message: 'Tectonic compilation timed out.' };
    }
    if (exitCode !== 0) {
        const trimmed = String(stderr || '').trim().split('\n').slice(-4).join(' ');
        const isBinaryLoadError = exitCode === 127 || /error while loading shared libraries|cannot open shared object file/i.test(trimmed);
        return {
            code: isBinaryLoadError ? 'binary-error' : 'compile',
            message: trimmed
                ? `Tectonic exited with code ${exitCode}: ${trimmed}`
                : `Tectonic exited with code ${exitCode}.`
        };
    }
    if (!pdfExists) {
        return { code: 'missing-output', message: 'Tectonic completed without producing a PDF file.' };
    }
    return null;
}

/**
 * Compiles a `.tex` file using the statically linked bundled `bin/tectonic` binary
 * when present (Linux x64 Vercel/Docker), falling back cleanly to `node-tectonic`
 * on platforms whose native package runs out of the box (macOS arm64, Linux arm64).
 */
export async function compileWithTectonic(config = {}, deps = {}) {
    const existsSync = deps.existsSync || fsSync.existsSync;
    const binPath = deps.bundledBinPath !== undefined
        ? deps.bundledBinPath
        : resolveBundledPath('bin/tectonic', { existsSync });

    if (!binPath || !existsSync(binPath)) {
        const fallback = deps.nodeTectonicCompile || nodeTectonicCompile;
        return fallback(config);
    }

    const inputPath = path.resolve(config.texFile);
    const outputDir = path.resolve(config.outputDir || path.dirname(inputPath));
    await fs.mkdir(outputDir, { recursive: true });

    const args = buildTectonicCliArgs({
        inputPath,
        outputDir,
        onlyCached: Boolean(config.onlyCached),
        untrusted: config.untrusted !== false,
        args: Array.isArray(config.args) ? config.args : []
    });

    const runResult = await runTectonicBinary({
        binPath,
        args,
        cwd: config.cwd || path.dirname(inputPath),
        env: ensureTlsCertEnv(config.env || process.env, { existsSync }),
        timeout: config.timeout,
        spawnImpl: deps.spawnImpl || spawn
    });

    const baseName = path.basename(inputPath, path.extname(inputPath));
    const pdfPath = path.join(outputDir, `${baseName}.pdf`);
    const pdfExists = existsSync(pdfPath);
    const success = runResult.exitCode === 0 && pdfExists;
    const failure = diagnoseFailure(runResult, pdfExists);
    const pdfBuffer = success && config.returnBuffer ? await fs.readFile(pdfPath) : null;

    return {
        exitCode: runResult.exitCode,
        success,
        pdfBuffer,
        stdout: runResult.stdout,
        stderr: runResult.stderr,
        failure
    };
}
