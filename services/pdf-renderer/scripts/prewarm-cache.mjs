import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compile } from 'node-tectonic';

/**
 * Best-effort build-time Tectonic cache pre-warmer for Docker and Vercel deployments.
 * Populates `./.tectonic-cache` during build so runtime cold starts hydrate `/tmp` locally
 * without blocking on live CTAN fetches. Never fails offline local builds cleanly.
 */
async function prewarm() {
    if (process.env.SKIP_TECTONIC_PREWARM === 'true') return;
    const cacheDir = path.resolve(process.cwd(), '.tectonic-cache');
    const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tectonic-warm-'));
    try {
        await fs.mkdir(cacheDir, { recursive: true });
        const texFile = path.join(workDir, 'warm.tex');
        await fs.writeFile(
            texFile,
            '\\documentclass{article}\\usepackage{geometry}\\usepackage{tabularx}\\usepackage{hyperref}\\begin{document}SRA\\end{document}',
            'utf8'
        );
        await compile({
            texFile,
            outputDir: workDir,
            cwd: workDir,
            returnBuffer: false,
            untrusted: true,
            timeout: 45_000,
            env: {
                ...process.env,
                XDG_CACHE_HOME: cacheDir,
                TMPDIR: workDir,
                HOME: process.platform === 'darwin' && process.env.HOME ? process.env.HOME : workDir
            }
        });
        console.log('[pdf-renderer] Pre-warmed Tectonic cache.');
    } catch (err) {
        console.warn(`[pdf-renderer] Skipping Tectonic cache prewarm: ${err?.message || err}`);
    } finally {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
}

await prewarm();
