import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { buildTectonicCliArgs, compileWithTectonic } from '../src/tectonicCompiler.js';

describe('@sra/pdf-renderer service', () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
        process.env = { ...originalEnv };
    });

    afterEach(() => {
        process.env = originalEnv;
    });

    test('supports timing-safe rotated x-worker-secret tokens and propagates traceparent', async () => {
        process.env.NODE_ENV = 'production';
        process.env.PDF_WORKER_SECRETS = 'next-secret, active-secret';
        const mockCompiler = jest.fn().mockResolvedValue({ success: true, pdfBuffer: Buffer.from('%PDF-1.7 ok') });
        const app = createApp({ compiler: mockCompiler });

        const unauth = await request(app)
            .post('/compile')
            .send({ tex: '\\documentclass{article}\\begin{document}Hi\\end{document}' });
        expect(unauth.status).toBe(401);

        const traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
        const res = await request(app)
            .post('/compile')
            .set('x-worker-secret', 'active-secret')
            .set('traceparent', traceparent)
            .send({ tex: '\\documentclass{article}\\begin{document}Hi\\end{document}' });

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/application\/pdf/);
        expect(res.headers.traceparent).toBe(traceparent);
        expect(mockCompiler).toHaveBeenCalledTimes(1);
    });

    test('enforces shared @sra/contracts LaTeX safety guards', async () => {
        process.env.NODE_ENV = 'test';
        const mockCompiler = jest.fn();
        const app = createApp({ compiler: mockCompiler });

        const res = await request(app)
            .post('/compile')
            .send({ tex: '\\documentclass{article}\\usepackage{write18}\\begin{document}Hi\\end{document}' });

        expect(res.status).toBe(400);
        expect(mockCompiler).not.toHaveBeenCalled();
    });

    test('returns 503 with Retry-After when concurrency semaphore and queue are saturated', async () => {
        process.env.NODE_ENV = 'test';
        const releases = [];
        const mockCompiler = jest.fn(() => new Promise((resolve) => {
            releases.push(() => resolve({ success: true, pdfBuffer: Buffer.from('%PDF-ok') }));
        }));
        const app = createApp({ compiler: mockCompiler });

        const tex = '\\documentclass{article}\\begin{document}x\\end{document}';
        const pending = Array.from({ length: 12 }, () =>
            request(app).post('/compile').send({ tex }).then((r) => r)
        );
        // Let the 2 active + 10 queued Supertest requests enter the semaphore before overflowing.
        await new Promise((r) => setTimeout(r, 80));
        const overflow = await request(app).post('/compile').send({ tex });

        expect(overflow.status).toBe(503);
        expect(overflow.headers['retry-after']).toBe('5');

        while (releases.length > 0 || mockCompiler.mock.calls.length < 12) {
            if (releases.length > 0) releases.shift()();
            await new Promise((r) => setTimeout(r, 5));
        }
        const results = await Promise.all(pending);
        expect(results.every((r) => r.status === 200)).toBe(true);
    });

    test('gives the slot back when the work directory cannot be created', async () => {
        process.env.NODE_ENV = 'test';
        const mockCompiler = jest.fn().mockResolvedValue({ success: true, pdfBuffer: Buffer.from('%PDF-ok') });
        const app = createApp({ compiler: mockCompiler });
        const tex = '\\documentclass{article}\\begin{document}x\\end{document}';

        // More failures than there are slots: with the slot leaked, the next request would
        // queue forever instead of compiling.
        const mkdtemp = jest.spyOn(fs, 'mkdtemp');
        for (let i = 0; i < 3; i++) mkdtemp.mockRejectedValueOnce(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }));
        try {
            for (let i = 0; i < 3; i++) {
                const failed = await request(app).post('/compile').send({ tex });
                expect(failed.status).toBe(500);
            }

            const ok = await request(app).post('/compile').send({ tex });
            expect(ok.status).toBe(200);
            expect(mockCompiler).toHaveBeenCalledTimes(1);
        } finally {
            mkdtemp.mockRestore();
        }
    });

    test('tectonicCompiler builds safe CLI flags and prefers bundled static binary when present', async () => {
        expect(buildTectonicCliArgs({
            inputPath: '/tmp/main.tex',
            outputDir: '/tmp/out',
            onlyCached: true,
            untrusted: true
        })).toEqual(['--only-cached', '--untrusted', '--outdir', '/tmp/out', '/tmp/main.tex']);

        const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-compiler-test-'));
        try {
            const fakeBin = path.join(workDir, 'tectonic');
            const texFile = path.join(workDir, 'main.tex');
            await fs.writeFile(fakeBin, '#!/bin/sh\n', 'utf8');
            await fs.writeFile(texFile, '\\documentclass{article}\\begin{document}Hi\\end{document}', 'utf8');

            const fallbackCompile = jest.fn();
            const spawnImpl = jest.fn((bin, args) => {
                const emitter = new EventEmitter();
                emitter.stdout = new EventEmitter();
                emitter.stderr = new EventEmitter();
                emitter.stdin = { end: jest.fn() };
                emitter.kill = jest.fn(() => true);
                queueMicrotask(async () => {
                    expect(bin).toBe(fakeBin);
                    expect(args).toEqual(['--untrusted', '--outdir', workDir, texFile]);
                    await fs.writeFile(path.join(workDir, 'main.pdf'), Buffer.from('%PDF-1.7 static'));
                    emitter.emit('close', 0);
                });
                return emitter;
            });

            const res = await compileWithTectonic(
                { texFile, outputDir: workDir, returnBuffer: true, untrusted: true },
                { bundledBinPath: fakeBin, spawnImpl, nodeTectonicCompile: fallbackCompile }
            );

            expect(res.success).toBe(true);
            expect(res.pdfBuffer.toString()).toBe('%PDF-1.7 static');
            expect(fallbackCompile).not.toHaveBeenCalled();

            // When no bundled binary is present, falls back cleanly to node-tectonic.
            fallbackCompile.mockResolvedValueOnce({ success: true, pdfBuffer: Buffer.from('%PDF-fallback') });
            const fbRes = await compileWithTectonic(
                { texFile, outputDir: workDir, returnBuffer: true },
                { bundledBinPath: null, nodeTectonicCompile: fallbackCompile }
            );
            expect(fallbackCompile).toHaveBeenCalledTimes(1);
            expect(fbRes.pdfBuffer.toString()).toBe('%PDF-fallback');
        } finally {
            await fs.rm(workDir, { recursive: true, force: true });
        }
    });

    test('classifies exit code 127 binary load failure as 502 instead of 422 LaTeX syntax error', async () => {
        const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-binerr-test-'));
        try {
            const fakeBin = path.join(workDir, 'tectonic');
            const texFile = path.join(workDir, 'main.tex');
            await fs.writeFile(fakeBin, '', 'utf8');
            await fs.writeFile(texFile, '\\documentclass{article}\\begin{document}Hi\\end{document}', 'utf8');

            const spawnImpl = jest.fn(() => {
                const emitter = new EventEmitter();
                emitter.stdout = new EventEmitter();
                emitter.stderr = new EventEmitter();
                emitter.stdin = { end: jest.fn() };
                emitter.kill = jest.fn(() => true);
                queueMicrotask(() => {
                    emitter.stderr.emit('data', Buffer.from('error while loading shared libraries: libgraphite2.so.3'));
                    emitter.emit('close', 127);
                });
                return emitter;
            });

            const app = createApp({
                compiler: (cfg) => compileWithTectonic(cfg, { bundledBinPath: fakeBin, spawnImpl })
            });
            process.env.NODE_ENV = 'test';
            const res = await request(app)
                .post('/compile')
                .send({ tex: '\\documentclass{article}\\begin{document}Hi\\end{document}' });

            expect(res.status).toBe(502);
            expect(res.body.error).toContain('Tectonic exited with code 127');
        } finally {
            await fs.rm(workDir, { recursive: true, force: true });
        }
    });

    describe('behind the Vercel proxy (ANI-6)', () => {
        const tex = '\\documentclass{article}\\begin{document}Hi\\end{document}';

        test('trusts exactly one proxy hop', () => {
            const app = createApp({ compiler: jest.fn() });
            expect(app.get('trust proxy')).toBe(1);
        });

        test('counts each forwarded client address separately for the compile limit', async () => {
            process.env.NODE_ENV = 'test';
            delete process.env.PDF_WORKER_SECRETS;
            delete process.env.PDF_WORKER_SECRET;
            process.env.PDF_RATE_LIMIT = '1';
            const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
            try {
                const mockCompiler = jest.fn().mockResolvedValue({ success: true, pdfBuffer: Buffer.from('%PDF-1.7 ok') });
                const app = createApp({ compiler: mockCompiler });
                const compile = (ip) => request(app).post('/compile').set('X-Forwarded-For', ip).send({ tex });

                expect((await compile('203.0.113.10')).status).toBe(200);
                expect((await compile('203.0.113.10')).status).toBe(429);
                // A different caller behind the same proxy still has its own budget.
                expect((await compile('198.51.100.7')).status).toBe(200);

                // express-rate-limit reports a misconfigured trust proxy through console.error.
                const validationErrors = errors.mock.calls.filter((args) => args.some((a) => `${a?.code ?? ''} ${a?.message ?? a}`.includes('ERR_ERL')));
                expect(validationErrors).toEqual([]);
            } finally {
                // Restored even when an assertion above fails, so later tests keep console.error.
                errors.mockRestore();
            }
        });
    });
});
