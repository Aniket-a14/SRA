import { execFileSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compileWithTectonic, ensureTlsCertEnv } from '../src/tectonicCompiler.js';

const TECTONIC_VERSION = '0.16.9';
const LINUX_X64_MUSL_URL = `https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%40${TECTONIC_VERSION}/tectonic-${TECTONIC_VERSION}-x86_64-unknown-linux-musl.tar.gz`;
const DEFAULT_FETCH_ATTEMPTS = 4;
const DEFAULT_RETRY_DELAY_MS = 1500;
const DEFAULT_FETCH_TIMEOUT_MS = 45_000;

export async function fetchWithRetry(
    url,
    {
        attempts = DEFAULT_FETCH_ATTEMPTS,
        baseDelayMs = DEFAULT_RETRY_DELAY_MS,
        timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
        fetchImpl = fetch,
        sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        onRetry
    } = {}
) {
    let lastError;
    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            const response = await fetchImpl(url, {
                redirect: 'follow',
                signal: AbortSignal.timeout(timeoutMs)
            });
            if (response.ok) {
                return response;
            }
            lastError = new Error(`Failed to fetch static Tectonic binary (${response.status} ${response.statusText})`);
        } catch (err) {
            lastError = err instanceof Error ? err : new Error(String(err));
        }

        if (attempt < attempts) {
            const delayMs = baseDelayMs * (2 ** (attempt - 1));
            onRetry?.({ attempt, attempts, delayMs, error: lastError });
            await sleepImpl(delayMs);
        }
    }
    throw lastError;
}

async function ensureStaticLinuxX64Binary(workDir) {
    if (process.platform !== 'linux' || process.arch !== 'x64') return null;

    const binDir = path.resolve(process.cwd(), 'bin');
    const binPath = path.join(binDir, 'tectonic');
    if (fsSync.existsSync(binPath)) {
        await fs.chmod(binPath, 0o755);
        return binPath;
    }

    console.log(`[pdf-renderer] Downloading static Linux x64 musl Tectonic ${TECTONIC_VERSION}...`);
    const response = await fetchWithRetry(LINUX_X64_MUSL_URL, {
        onRetry: ({ attempt, attempts, delayMs, error }) => {
            console.warn(
                `[pdf-renderer] Download attempt ${attempt}/${attempts} failed (${error.message}); retrying in ${delayMs}ms...`
            );
        }
    });
    const archiveBytes = Buffer.from(await response.arrayBuffer());
    const archivePath = path.join(workDir, 'tectonic-musl.tar.gz');
    const extractDir = path.join(workDir, 'tectonic-extract');
    await fs.writeFile(archivePath, archiveBytes);
    await fs.mkdir(extractDir, { recursive: true });

    execFileSync('tar', ['-xzf', archivePath, '-C', extractDir], { stdio: 'inherit' });
    const extractedBin = path.join(extractDir, 'tectonic');
    if (!fsSync.existsSync(extractedBin)) {
        throw new Error('Extracted musl tarball did not contain expected `tectonic` binary.');
    }

    await fs.mkdir(binDir, { recursive: true });
    await fs.copyFile(extractedBin, binPath);
    await fs.chmod(binPath, 0o755);

    const versionOut = execFileSync(binPath, ['--version'], { encoding: 'utf8' }).trim();
    console.log(`[pdf-renderer] Installed static binary: ${versionOut}`);
    return binPath;
}

async function getDirectoryBytes(dirPath) {
    if (!fsSync.existsSync(dirPath)) return 0;
    let total = 0;
    for (const entry of await fs.readdir(dirPath, { withFileTypes: true })) {
        const fullPath = path.join(dirPath, entry.name);
        if (entry.isDirectory()) total += await getDirectoryBytes(fullPath);
        else if (entry.isFile()) total += (await fs.stat(fullPath)).size;
    }
    return total;
}

/**
 * Build-time installer & Tectonic cache pre-warmer for Docker and Vercel deployments.
 * Installs the static Linux x64 musl binary on glibc-incompatible serverless builders
 * (Vercel Amazon Linux 2023 lacks `libgraphite2.so.3` needed by `node-tectonic-linux-x64`)
 * and warms `./.tectonic-cache` cleanly. Fails build loudly on Linux x64 if compilation fails
 * so broken serverless bundles never deploy silently.
 */
async function prewarm() {
    if (process.env.SKIP_TECTONIC_PREWARM === 'true') return;
    const cacheDir = path.resolve(process.cwd(), '.tectonic-cache');
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tectonic-warm-'));
    try {
        const bundledBinPath = await ensureStaticLinuxX64Binary(workDir);
        await fs.mkdir(cacheDir, { recursive: true });

        const texFile = path.join(workDir, 'warm.tex');
        const bundledFonts = path.resolve(process.cwd(), 'assets/fonts');
        if (fsSync.existsSync(bundledFonts)) {
            await fs.cp(bundledFonts, path.join(workDir, 'fonts'), { recursive: true }).catch(() => {});
        }
        await fs.writeFile(
            texFile,
            [
                '\\documentclass[10.5pt,a4paper]{article}',
                '\\usepackage{fontspec}',
                '\\usepackage[margin=0.95in,headheight=16pt,footskip=28pt]{geometry}',
                '\\usepackage{booktabs,longtable,tabularx,graphicx,float,tcolorbox,fancyhdr,xcolor,enumitem,microtype,listings,parskip,lastpage,titlesec}',
                '\\usepackage[hidelinks]{hyperref}',
                '\\tcbuselibrary{breakable,skins}',
                '\\IfFileExists{./fonts/InstrumentSans-Regular.ttf}{\\setmainfont{InstrumentSans}[Path=./fonts/,Extension=.ttf,UprightFont=*-Regular,BoldFont=*-Bold,ItalicFont=*-Italic,BoldItalicFont=*-SemiBold]\\newfontfamily\\displayfont{InstrumentSerif}[Path=./fonts/,Extension=.ttf,UprightFont=*-Regular,ItalicFont=*-Italic]\\setmonofont{JetBrainsMono}[Path=./fonts/,Extension=.ttf,UprightFont=*-Regular,BoldFont=*-Bold,Scale=0.88]}{\\usepackage{lmodern}}',
                '\\begin{document}{\\displayfont SRA}\\texttt{URS-1}\\end{document}'
            ].join('\n'),
            'utf8'
        );

        const env = ensureTlsCertEnv({
            ...process.env,
            XDG_CACHE_HOME: cacheDir,
            TMPDIR: workDir,
            HOME: process.platform === 'darwin' && process.env.HOME ? process.env.HOME : workDir
        });

        const result = await compileWithTectonic({
            texFile,
            outputDir: workDir,
            cwd: workDir,
            returnBuffer: false,
            untrusted: true,
            timeout: 120_000,
            env
        }, bundledBinPath ? { bundledBinPath } : {});

        if (!result?.success) {
            throw new Error(result?.failure?.message || result?.stderr || 'Unknown Tectonic prewarm error');
        }

        const cacheMb = ((await getDirectoryBytes(cacheDir)) / (1024 * 1024)).toFixed(1);
        const binMb = ((await getDirectoryBytes(path.resolve(process.cwd(), 'bin'))) / (1024 * 1024)).toFixed(1);
        console.log(`[pdf-renderer] Pre-warmed Tectonic cache (${cacheMb} MB cache, ${binMb} MB bin).`);
    } catch (err) {
        if (process.platform === 'linux' && process.arch === 'x64') {
            console.error(`[pdf-renderer] Prewarm failed on linux-x64: ${err?.message || err}`);
            process.exitCode = 1;
            return;
        }
        console.warn(`[pdf-renderer] Skipping Tectonic cache prewarm: ${err?.message || err}`);
    } finally {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
}

if (import.meta.url === `file://${process.argv[1]}`) {
    await prewarm();
}
