import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compile } from 'node-tectonic';
import logger from '../config/logger.js';

const MAX_TEX_BYTES = 2 * 1024 * 1024;
const MAX_ASSETS = 25;
const MAX_TOTAL_ASSET_BYTES = 8 * 1024 * 1024;
const SAFE_ASSET_PATH_RE = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9._-]+\.(?:png|jpe?g)$/;
const DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/;
const TEX_HEX_ESCAPE_RE = /\^\^[0-9a-f]{2}/i;
const FORBIDDEN_TEX_PRIMITIVE_RE = /\\(?:input|include|InputIfFileExists|verbatiminput|VerbatimInput|lstinputlisting|openin|openout|read|readline|immediate|write|newwrite|newread|special|directlua|latelua|luaexec|luadirect|catcode|csname|endcsname|scantokens)\b/i;
const FORBIDDEN_PACKAGE_RE = /\\usepackage(?:\s*\[[^\]]*\])?\s*\{[^}]*\b(?:verbatim|catchfile|luacode|luatex|shellesc|write18|import|currfile)\b[^}]*\}/i;
const INCLUDEGRAPHICS_RE = /\\includegraphics(?:\s*\[[^\]]*\])?\s*\{([^}]+)\}/g;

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
    const forbiddenPkg = tex.match(FORBIDDEN_PACKAGE_RE);
    if (forbiddenPkg) {
        throw Object.assign(new Error('Disallowed LaTeX package in export source'), { statusCode: 400 });
    }
    for (const match of tex.matchAll(INCLUDEGRAPHICS_RE)) {
        const refPath = (match[1] || '').trim();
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
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
}
