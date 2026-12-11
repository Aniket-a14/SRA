import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import rateLimit from 'express-rate-limit';
import {
    compileWithTectonic,
    ensureTlsCertEnv,
    resolveBundledPath
} from './tectonicCompiler.js';
import {
    PDF_LIMITS,
    decodePdfAsset,
    resolveSafeAssetPath,
    validatePdfCompileRequest
} from './contracts/pdf.js';

const MAX_CONCURRENT_PDF_JOBS = Number(process.env.PDF_MAX_CONCURRENCY) || 2;
const MAX_QUEUED_PDF_JOBS = Number(process.env.PDF_MAX_QUEUED_JOBS) || 10;
const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/i;

function timingSafeMatchAny(candidate, configuredCsv) {
    if (typeof candidate !== 'string' || !candidate) return false;
    const secrets = String(configuredCsv || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    if (secrets.length === 0) return false;

    const candBuf = Buffer.from(candidate, 'utf8');
    let matched = false;
    for (const secret of secrets) {
        const secBuf = Buffer.from(secret, 'utf8');
        if (candBuf.length === secBuf.length && crypto.timingSafeEqual(candBuf, secBuf)) {
            matched = true;
        }
    }
    return matched;
}

function hydrateTectonicCacheDir() {
    if (process.env.TECTONIC_CACHE_DIR) return process.env.TECTONIC_CACHE_DIR;
    if (process.platform === 'darwin') return null;

    const runtimeCache = path.join(os.tmpdir(), 'sra-tectonic-cache');
    const bundledCache = resolveBundledPath('.tectonic-cache');
    try {
        if (!fsSync.existsSync(runtimeCache) && bundledCache && fsSync.existsSync(bundledCache)) {
            fsSync.cpSync(bundledCache, runtimeCache, { recursive: true });
        }
    } catch {
        // Best-effort copy; Tectonic will populate /tmp if bundled cache is absent.
    }
    return runtimeCache;
}

function buildTectonicEnv(workDir) {
    const env = {
        PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin',
        TMPDIR: workDir,
        TEMP: workDir,
        TMP: workDir,
        HOME: process.platform === 'darwin' && process.env.HOME ? process.env.HOME : workDir,
        openin_any: 'p',
        openout_any: 'p'
    };
    for (const key of ['LANG', 'LC_ALL', 'SSL_CERT_FILE', 'SSL_CERT_DIR']) {
        if (process.env[key]) env[key] = process.env[key];
    }
    const cacheDir = hydrateTectonicCacheDir();
    if (cacheDir) env.XDG_CACHE_HOME = cacheDir;
    return ensureTlsCertEnv(env);
}

export function createApp({ compiler = compileWithTectonic } = {}) {
    const app = express();
    // Vercel puts one proxy in front of the function and sends the caller's address in
    // X-Forwarded-For. Without this, req.ip is the proxy's address, so the compile limiter put
    // every caller in one bucket, and express-rate-limit logged a validation error on each request
    // (Linear ANI-6). Trust exactly one hop, the same as backend/src/app.js; trusting more would let
    // a caller pick its own key by sending a forged X-Forwarded-For.
    app.set('trust proxy', 1);
    let activeJobs = 0;
    const waitQueue = [];

    const acquireSlot = async () => {
        if (activeJobs < MAX_CONCURRENT_PDF_JOBS) {
            activeJobs++;
            return;
        }
        if (waitQueue.length >= MAX_QUEUED_PDF_JOBS) {
            throw Object.assign(new Error('PDF renderer busy. Try again shortly.'), { statusCode: 503 });
        }
        await new Promise((resolve) => waitQueue.push(resolve));
        activeJobs++;
    };

    const releaseSlot = () => {
        activeJobs = Math.max(0, activeJobs - 1);
        const next = waitQueue.shift();
        if (next) next();
    };

    app.use(express.json({ limit: '15mb' }));

    app.use((req, res, next) => {
        const traceparent = req.headers.traceparent;
        if (typeof traceparent === 'string' && TRACEPARENT_RE.test(traceparent)) {
            res.setHeader('traceparent', traceparent.toLowerCase());
        }
        next();
    });

    app.get('/health/live', (_req, res) => {
        res.status(200).json({ status: 'UP', service: 'sra-pdf-renderer', uptime: process.uptime() });
    });

    app.get('/health/ready', (_req, res) => {
        res.status(200).json({
            status: 'UP',
            service: 'sra-pdf-renderer',
            activeJobs,
            queuedJobs: waitQueue.length,
            maxConcurrency: MAX_CONCURRENT_PDF_JOBS
        });
    });

    const compileLimiter = rateLimit({
        windowMs: 60 * 1000,
        limit: Number(process.env.PDF_RATE_LIMIT) || 120,
        standardHeaders: true,
        legacyHeaders: false,
    });

    app.post('/compile', compileLimiter, async (req, res) => {
        const configuredSecrets = process.env.PDF_WORKER_SECRETS || process.env.PDF_WORKER_SECRET || '';
        if (process.env.NODE_ENV === 'production' && !configuredSecrets.trim()) {
            return res.status(503).json({ error: 'PDF renderer secret is not configured' });
        }
        if (configuredSecrets.trim()) {
            const supplied = req.headers['x-worker-secret'];
            if (!timingSafeMatchAny(supplied, configuredSecrets)) {
                return res.status(401).json({ error: 'Unauthorized PDF worker request' });
            }
        }

        let validated;
        try {
            validated = validatePdfCompileRequest(req.body || {});
        } catch (err) {
            return res.status(err.statusCode || 400).json({ error: err.message });
        }

        try {
            await acquireSlot();
        } catch (busyErr) {
            res.setHeader('Retry-After', '5');
            return res.status(busyErr.statusCode || 503).json({ error: busyErr.message });
        }

        // workDir is made inside the try, so the finally below always gives the slot back. Made
        // before it, a failed mkdtemp (disk full, tmp unwritable) leaked the slot for good, and
        // after MAX_CONCURRENT_PDF_JOBS such failures every request queued forever.
        let workDir;
        try {
            workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-pdf-'));
            const bundledFontsDir = resolveBundledPath('assets/fonts');
            if (bundledFontsDir && fsSync.existsSync(bundledFontsDir)) {
                const targetFontsDir = path.join(workDir, 'fonts');
                await fs.cp(bundledFontsDir, targetFontsDir, { recursive: true }).catch(() => {});
            }

            const texFile = path.join(workDir, 'main.tex');
            await fs.writeFile(texFile, validated.tex, 'utf8');

            let totalAssetBytes = 0;
            for (const [relPath, rawData] of validated.assetEntries) {
                const targetPath = resolveSafeAssetPath(workDir, relPath);
                const buf = decodePdfAsset(rawData);
                totalAssetBytes += buf.length;
                if (totalAssetBytes > PDF_LIMITS.MAX_TOTAL_ASSET_BYTES) {
                    return res.status(400).json({ error: 'Combined diagram assets exceed 8 MB limit' });
                }
                await fs.mkdir(path.dirname(targetPath), { recursive: true });
                await fs.writeFile(targetPath, buf);
            }

            const result = await compiler({
                texFile,
                outputDir: workDir,
                cwd: workDir,
                returnBuffer: true,
                untrusted: true,
                timeout: PDF_LIMITS.COMPILE_TIMEOUT_MS,
                env: buildTectonicEnv(workDir)
            });

            if (!result?.success || !result?.pdfBuffer) {
                const code = result?.failure?.code;
                const statusCode = code === 'compile' || code === 'missing-output' ? 422 : 502;
                const errMessage = result?.failure?.message || 'Tectonic failed to produce PDF';
                if (process.env.NODE_ENV !== 'test') {
                    console.warn(`[pdf-renderer] Compile failed (${code || 'unknown'}): ${errMessage}`);
                }
                return res.status(statusCode).json({ error: errMessage });
            }

            res.setHeader('Content-Type', 'application/pdf');
            return res.status(200).send(result.pdfBuffer);
        } catch (err) {
            return res.status(err.statusCode || 500).json({ error: err.message || 'PDF compilation error' });
        } finally {
            releaseSlot();
            if (workDir) await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
        }
    });

    return app;
}

export default createApp();
