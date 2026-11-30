import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compile } from 'node-tectonic';
import logger from '../config/logger.js';

const MAX_TEX_BYTES = 2 * 1024 * 1024;
const MAX_ASSETS = 25;
const MAX_TOTAL_ASSET_BYTES = 8 * 1024 * 1024;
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
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.PDF_WORKER_SECRET) {
        headers['x-worker-secret'] = process.env.PDF_WORKER_SECRET;
    }
    const response = await fetch(`${workerBase}/compile`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ tex, assets }),
        signal: AbortSignal.timeout(180_000)
    });
    if (!response.ok) {
        const msg = await response.text().catch(() => '');
        throw Object.assign(new Error(`PDF worker compilation failed: ${msg || response.statusText}`), {
            statusCode: response.status >= 400 && response.status < 500 ? response.status : 502
        });
    }
    return Buffer.from(await response.arrayBuffer());
}
const SAFE_ASSET_PATH_RE = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9._-]+\.(?:png|jpe?g)$/;
const DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/;
const TEX_HEX_ESCAPE_RE = /\^\^[0-9a-f]{2}/i;
const FORBIDDEN_TEX_PRIMITIVE_RE = /\\(?:input|include|InputIfFileExists|verbatiminput|VerbatimInput|lstinputlisting|openin|openout|read|readline|immediate|write|newwrite|newread|special|directlua|latelua|luaexec|luadirect|catcode|csname|endcsname|scantokens)\b/i;
const FORBIDDEN_PACKAGES = new Set(['verbatim', 'catchfile', 'luacode', 'luatex', 'shellesc', 'write18', 'import', 'currfile']);

/**
 * Extract the brace argument following `\command[...]` using strict linear-time indexing
 * (zero backtracking regexes) to avoid ReDoS on malformed LaTeX inputs.
 */
function extractBraceArgsAfterCommand(tex, commandName) {
    const args = [];
    const cmdLen = commandName.length;
    let idx = 0;

    while ((idx = tex.indexOf(commandName, idx)) !== -1) {
        let pos = idx + cmdLen;
        const nextChar = tex[pos];
        // Ensure whole command name match (e.g. don't match \usepackagefoo)
        if (nextChar && /[a-zA-Z]/.test(nextChar)) {
            idx = pos;
            continue;
        }
        while (pos < tex.length && (tex[pos] === ' ' || tex[pos] === '\t' || tex[pos] === '\n' || tex[pos] === '\r')) pos++;
        if (tex[pos] === '[') {
            const closeBracket = tex.indexOf(']', pos + 1);
            if (closeBracket === -1) {
                idx = pos + 1;
                continue;
            }
            pos = closeBracket + 1;
            while (pos < tex.length && (tex[pos] === ' ' || tex[pos] === '\t' || tex[pos] === '\n' || tex[pos] === '\r')) pos++;
        }
        if (tex[pos] === '{') {
            const closeBrace = tex.indexOf('}', pos + 1);
            if (closeBrace === -1) {
                idx = pos + 1;
                continue;
            }
            args.push(tex.slice(pos + 1, closeBrace));
            idx = closeBrace + 1;
        } else {
            idx = pos;
        }
    }
    return args;
}

/**
 * Strip `data:image/...;base64,` if present and validate base64-encoded image bytes.
 */
function decodeAsset(raw) {
    if (typeof raw !== 'string' || !raw) {
        throw Object.assign(new Error('Invalid empty image asset'), { statusCode: 400 });
    }
    const match = raw.trim().match(DATA_URL_RE);
    const base64 = match ? match[1] : raw.trim();
    const buf = Buffer.from(base64, 'base64');
    if (buf.length === 0) {
        throw Object.assign(new Error('Image asset decoded to empty buffer'), { statusCode: 400 });
    }
    return buf;
}

/**
 * Reject LaTeX directives that attempt filesystem reads, writes, dynamic macro
 * resolution (`\csname`/`\catcode`), Lua execution, or undeclared graphics paths.
 */
function assertSafeLatexSource(tex, assets) {
    if (TEX_HEX_ESCAPE_RE.test(tex)) {
        throw Object.assign(new Error('Disallowed LaTeX character escape sequence'), { statusCode: 400 });
    }
    const primitive = tex.match(FORBIDDEN_TEX_PRIMITIVE_RE);
    if (primitive) {
        throw Object.assign(new Error(`Disallowed LaTeX command: ${primitive[0]}`), { statusCode: 400 });
    }
    for (const pkgGroup of extractBraceArgsAfterCommand(tex, '\\usepackage')) {
        for (const pkg of pkgGroup.split(',')) {
            if (FORBIDDEN_PACKAGES.has(pkg.trim().toLowerCase())) {
                throw Object.assign(new Error(`Disallowed LaTeX package in export source: ${pkg.trim()}`), { statusCode: 400 });
            }
        }
    }
    for (const ref of extractBraceArgsAfterCommand(tex, '\\includegraphics')) {
        const refPath = ref.trim();
        if (!SAFE_ASSET_PATH_RE.test(refPath) || refPath.includes('..') || !Object.hasOwn(assets, refPath)) {
            throw Object.assign(new Error(`Undeclared or unsafe \\includegraphics reference: ${refPath}`), { statusCode: 400 });
        }
    }
}

/**
 * Ensure `relPath` stays strictly inside `workDir` with no path traversal.
 */
function resolveSafeAssetPath(workDir, relPath) {
    if (typeof relPath !== 'string' || !SAFE_ASSET_PATH_RE.test(relPath) || relPath.includes('..')) {
        throw Object.assign(new Error(`Unsafe or unsupported asset path: ${relPath}`), { statusCode: 400 });
    }
    const resolved = path.resolve(workDir, relPath);
    const rootWithSep = workDir.endsWith(path.sep) ? workDir : `${workDir}${path.sep}`;
    if (!resolved.startsWith(rootWithSep)) {
        throw Object.assign(new Error(`Asset path escapes work directory: ${relPath}`), { statusCode: 400 });
    }
    return resolved;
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
        // Serverless runtimes (Vercel Lambda) only guarantee write access under /tmp.
        env.XDG_CACHE_HOME = path.join(os.tmpdir(), 'sra-tectonic-cache');
    }
    return env;
}

/**
 * Compile a LaTeX `.tex` document (and optional relative image assets) into a PDF buffer
 * using Tectonic with `--untrusted` enabled and an isolated per-request workspace.
 *
 * @param {{ tex: string, assets?: Record<string, string> }} input
 * @returns {Promise<Buffer>}
 */
export async function compileLatexToPdf({ tex, assets = {} } = {}) {
    if (typeof tex !== 'string' || tex.trim().length === 0) {
        throw Object.assign(new Error('LaTeX source is required'), { statusCode: 400 });
    }
    if (Buffer.byteLength(tex, 'utf8') > MAX_TEX_BYTES) {
        throw Object.assign(new Error('LaTeX source exceeds 2 MB limit'), { statusCode: 400 });
    }

    const safeAssets = assets && typeof assets === 'object' ? assets : {};
    assertSafeLatexSource(tex, safeAssets);

    const assetEntries = Object.entries(safeAssets);
    if (assetEntries.length > MAX_ASSETS) {
        throw Object.assign(new Error(`Too many diagram assets (max ${MAX_ASSETS})`), { statusCode: 400 });
    }

    if (process.env.PDF_WORKER_URL) {
        return compileViaRemoteWorker({ tex, assets: safeAssets });
    }

    await acquirePdfSlot();
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sra-pdf-'));
    try {
        const texFile = path.join(workDir, 'main.tex');
        await fs.writeFile(texFile, tex, 'utf8');

        let totalAssetBytes = 0;
        for (const [relPath, rawData] of assetEntries) {
            const targetPath = resolveSafeAssetPath(workDir, relPath);
            const buf = decodeAsset(rawData);
            totalAssetBytes += buf.length;
            if (totalAssetBytes > MAX_TOTAL_ASSET_BYTES) {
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
            timeout: 180_000,
            env: buildTectonicEnv(workDir),
        });

        if (!result.success || !result.pdfBuffer) {
            const code = result.failure?.code;
            const statusCode = code === 'compile' || code === 'missing-output' ? 422 : 502;
            const detail = result.failure?.message || 'Tectonic failed to produce a PDF';
            logger.warn({ msg: 'LaTeX PDF compilation failed', code, detail, stderr: result.stderr?.slice(0, 600) });
            throw Object.assign(new Error(`LaTeX compilation failed: ${detail}`), { statusCode });
        }

        return result.pdfBuffer;
    } finally {
        releasePdfSlot();
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
}
