import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compile } from 'node-tectonic';
import logger from '../config/logger.js';
import { injectTraceHeaders, withSpan } from '../telemetry/otel.js';
import { recordHistogramMetric, incrementCounter } from '../utils/telemetry.js';
import {
    PDF_LIMITS,
    decodePdfAsset,
    resolveSafeAssetPath,
    validatePdfCompileRequest
} from '../contracts/pdf.js';

const MAX_CONCURRENT_PDF_JOBS = Number(process.env.PDF_MAX_CONCURRENCY) || 2;
const MAX_QUEUED_PDF_JOBS = 10;
let activePdfJobs = 0;
const pdfWaitQueue = [];

async function acquirePdfSlot() {
    if (activePdfJobs < MAX_CONCURRENT_PDF_JOBS) {
        activePdfJobs++;
        return;
    }
    if (pdfWaitQueue.length >= MAX_QUEUED_PDF_JOBS) {
        throw Object.assign(new Error('PDF compilation service busy. Try again shortly.'), { statusCode: 503 });
    }
    await new Promise((resolve) => pdfWaitQueue.push(resolve));
    activePdfJobs++;
}

function releasePdfSlot() {
    activePdfJobs = Math.max(0, activePdfJobs - 1);
    const next = pdfWaitQueue.shift();
    if (next) next();
}

async function compileViaRemoteWorker({ tex, assets }) {
    const workerBase = process.env.PDF_WORKER_URL.replace(/\/$/, '');
    const headers = injectTraceHeaders({ 'Content-Type': 'application/json' });
    if (process.env.PDF_WORKER_SECRET) {
        headers['x-worker-secret'] = process.env.PDF_WORKER_SECRET;
    }
    if (process.env.PDF_WORKER_BYPASS_SECRET) {
        headers['x-vercel-protection-bypass'] = process.env.PDF_WORKER_BYPASS_SECRET;
    }

    const started = Date.now();
    return withSpan('pdf.remote_compile', {
        kind: 3, // CLIENT
        attributes: { 'pdf.asset_count': Object.keys(assets || {}).length }
    }, async () => {
        const response = await fetch(`${workerBase}/compile`, {
            method: 'POST',
            headers,
            body: JSON.stringify({ tex, assets }),
            signal: AbortSignal.timeout(PDF_LIMITS.COMPILE_TIMEOUT_MS)
        });
        recordHistogramMetric('pdf_compile_ms', Date.now() - started);
        if (!response.ok) {
            incrementCounter('pdf_compile_failures_total', 1);
            const msg = await response.text().catch(() => '');
            throw Object.assign(new Error(`PDF worker compilation failed: ${msg || response.statusText}`), {
                statusCode: response.status >= 400 && response.status < 500 ? response.status : (response.status === 503 ? 503 : 502)
            });
        }
        incrementCounter('pdf_compile_success_total', 1);
        return Buffer.from(await response.arrayBuffer());
    });
}

function buildTectonicEnv(workDir) {
    // Pass only a minimal, secret-free environment to the Tectonic subprocess.
    const env = {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        TMPDIR: workDir,
        TEMP: workDir,
        TMP: workDir,
        HOME: process.platform === 'darwin' && process.env.HOME ? process.env.HOME : workDir,
        openin_any: 'p',
        openout_any: 'p',
    };
    for (const key of ['LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR']) {
        if (process.env[key]) env[key] = process.env[key];
    }
    if (process.env.TECTONIC_CACHE_DIR) {
        env.XDG_CACHE_HOME = process.env.TECTONIC_CACHE_DIR;
    } else if (process.platform !== 'darwin') {
        env.XDG_CACHE_HOME = path.join(os.tmpdir(), 'sra-tectonic-cache');
    }
    return env;
}

/**
 * Compile a LaTeX `.tex` document (and optional relative image assets) into a PDF buffer.
 * Delegates to standalone `PDF_WORKER_URL` when configured, or falls back to local
 * Tectonic compilation unless `PDF_ALLOW_LOCAL_FALLBACK=false`.
 */
export async function compileLatexToPdf({ tex, assets = {} } = {}) {
    const validated = validatePdfCompileRequest({ tex, assets });

    if (process.env.PDF_WORKER_URL) {
        return compileViaRemoteWorker({ tex: validated.tex, assets: validated.assets });
    }
    if (process.env.PDF_ALLOW_LOCAL_FALLBACK === 'false') {
        throw Object.assign(new Error('Remote PDF renderer is not configured'), { statusCode: 503 });
    }

    await acquirePdfSlot();
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-pdf-'));
    const started = Date.now();
    try {
        const texFile = path.join(workDir, 'main.tex');
        await fs.writeFile(texFile, validated.tex, 'utf8');

        let totalAssetBytes = 0;
        for (const [relPath, rawData] of validated.assetEntries) {
            const targetPath = resolveSafeAssetPath(workDir, relPath);
            const buf = decodePdfAsset(rawData);
            totalAssetBytes += buf.length;
            if (totalAssetBytes > PDF_LIMITS.MAX_TOTAL_ASSET_BYTES) {
                throw Object.assign(new Error('Combined diagram assets exceed 8 MB limit'), { statusCode: 400 });
            }
            await fs.mkdir(path.dirname(targetPath), { recursive: true });
            await fs.writeFile(targetPath, buf);
        }

        const result = await compile({
            texFile,
            outputDir: workDir,
            cwd: workDir,
            returnBuffer: true,
            untrusted: true,
            timeout: PDF_LIMITS.COMPILE_TIMEOUT_MS,
            env: buildTectonicEnv(workDir),
        });

        recordHistogramMetric('pdf_compile_ms', Date.now() - started);

        if (!result.success || !result.pdfBuffer) {
            incrementCounter('pdf_compile_failures_total', 1);
            const code = result.failure?.code;
            const statusCode = code === 'compile' || code === 'missing-output' ? 422 : 502;
            const detail = result.failure?.message || 'Tectonic failed to produce a PDF';
            logger.warn({ msg: 'LaTeX PDF compilation failed', code, detail, stderr: result.stderr?.slice(0, 600) });
            throw Object.assign(new Error(`LaTeX compilation failed: ${detail}`), { statusCode });
        }

        incrementCounter('pdf_compile_success_total', 1);
        return result.pdfBuffer;
    } finally {
        releasePdfSlot();
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
}
