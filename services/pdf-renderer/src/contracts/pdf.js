// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
import path from 'node:path';

export const PDF_CONTRACT_VERSION = 1;

export const PDF_LIMITS = Object.freeze({
    MAX_TEX_BYTES: 2 * 1024 * 1024,
    MAX_ASSETS: 25,
    MAX_TOTAL_ASSET_BYTES: 8 * 1024 * 1024,
    COMPILE_TIMEOUT_MS: 180_000
});

export const SAFE_ASSET_PATH_RE = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9._-]+\.(?:png|jpe?g)$/;
export const DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg);base64,([A-Za-z0-9+/=]+)$/;
export const TEX_HEX_ESCAPE_RE = /\^\^[0-9a-f]{2}/i;
export const FORBIDDEN_TEX_PRIMITIVE_RE = /\\(?:input|include|InputIfFileExists|verbatiminput|VerbatimInput|lstinputlisting|openin|openout|read|readline|immediate|write|newwrite|newread|special|directlua|latelua|luaexec|luadirect|catcode|csname|endcsname|scantokens)\b/i;
export const FORBIDDEN_PACKAGES = new Set(['verbatim', 'catchfile', 'luacode', 'luatex', 'shellesc', 'write18', 'import', 'currfile']);

/**
 * Extract brace arguments following `\command[...]` using strict linear-time indexing
 * (zero backtracking regexes) to prevent ReDoS on malformed LaTeX inputs.
 */
export function extractBraceArgsAfterCommand(tex, commandName) {
    const args = [];
    const cmdLen = commandName.length;
    let idx = 0;

    while ((idx = tex.indexOf(commandName, idx)) !== -1) {
        let pos = idx + cmdLen;
        const nextChar = tex[pos];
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
 * Decode a base64 or data-URL image asset into a validated non-empty Buffer.
 */
export function decodePdfAsset(raw) {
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
 * Reject LaTeX directives attempting filesystem reads/writes, dynamic macro execution,
 * Lua escapes, or undeclared graphics paths.
 */
export function assertSafeLatexSource(tex, assets = {}) {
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
 * Ensure relative asset path remains confined strictly inside `workDir`.
 */
export function resolveSafeAssetPath(workDir, relPath) {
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

/**
 * Validate incoming `{ tex, assets }` PDF compile payloads at service boundaries.
 */
export function validatePdfCompileRequest({ tex, assets = {} } = {}) {
    if (typeof tex !== 'string' || tex.trim().length === 0) {
        throw Object.assign(new Error('LaTeX source is required'), { statusCode: 400 });
    }
    if (Buffer.byteLength(tex, 'utf8') > PDF_LIMITS.MAX_TEX_BYTES) {
        throw Object.assign(new Error('LaTeX source exceeds 2 MB limit'), { statusCode: 400 });
    }
    const safeAssets = assets && typeof assets === 'object' && !Array.isArray(assets) ? assets : {};
    assertSafeLatexSource(tex, safeAssets);
    const entries = Object.entries(safeAssets);
    if (entries.length > PDF_LIMITS.MAX_ASSETS) {
        throw Object.assign(new Error(`Too many diagram assets (max ${PDF_LIMITS.MAX_ASSETS})`), { statusCode: 400 });
    }
    return { tex, assets: safeAssets, assetEntries: entries };
}
