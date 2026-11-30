import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';
import request from 'supertest';
import { createApp } from '../src/app.js';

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
});
