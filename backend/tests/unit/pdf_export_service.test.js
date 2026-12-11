import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import fs from 'node:fs/promises';
import request from 'supertest';

const mockCompile = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $transaction: jest.fn(cb => cb({})),
        $queryRaw: jest.fn(),
        analysis: { findFirst: jest.fn(), findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
        project: { findFirst: jest.fn(), create: jest.fn() },
        user: { findUnique: jest.fn() }
    }
}));

jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
    authenticate: (req, _res, next) => {
        req.user = { userId: 'test-user', email: 'test@example.com', scopes: ['read', 'write'] };
        next();
    },
    requireScope: () => (_req, _res, next) => next()
}));

const { compileLatexToPdf } = await import('../../src/services/pdfExportService.js');
const { default: app } = await import('../../src/app.js');

const SAMPLE_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('pdfExportService & POST /api/analyze/export-pdf', () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
        mockCompile.mockReset();
        process.env = { ...originalEnv };
        delete process.env.PDF_WORKER_URL;
    });

    afterEach(() => {
        jest.restoreAllMocks();
        process.env = originalEnv;
    });

    it('compiles LaTeX and image assets with untrusted mode and stripped env into a PDF buffer', async () => {
        const prevSecret = process.env.JWT_SECRET;
        process.env.JWT_SECRET = 'must-never-leak-to-tectonic';
        const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
        mockCompile.mockImplementation(async ({ texFile, untrusted, env }) => {
            expect(untrusted).toBe(true);
            expect(env.JWT_SECRET).toBeUndefined();
            expect(env.openin_any).toBe('p');
            expect(env.openout_any).toBe('p');
            const tex = await fs.readFile(texFile, 'utf8');
            expect(tex).toContain('\\documentclass{article}');
            return { success: true, pdfBuffer: fakePdf, stdout: '', stderr: '', failure: null };
        });

        try {
            const pdf = await compileLatexToPdf({
                tex: '\\documentclass{article}\\usepackage{graphicx}\\begin{document}\\includegraphics{diagrams/flowchart.png}\\end{document}',
                assets: { 'diagrams/flowchart.png': `data:image/png;base64,${SAMPLE_PNG_BASE64}` },
                compiler: mockCompile
            });

            expect(Buffer.isBuffer(pdf)).toBe(true);
            expect(pdf.toString('utf8')).toContain('%PDF-1.4');
        } finally {
            if (prevSecret === undefined) delete process.env.JWT_SECRET;
            else process.env.JWT_SECRET = prevSecret;
        }
    });

    it.each([
        '\\documentclass{article}\\begin{document}\\verbatiminput{/etc/passwd}\\end{document}',
        '\\documentclass{article}\\begin{document}\\input{/etc/passwd}\\end{document}',
        '\\documentclass{article}\\begin{document}\\csname input\\endcsname{/etc/passwd}\\end{document}',
        '\\documentclass{article}\\usepackage{verbatim}\\begin{document}x\\end{document}',
        '\\documentclass{article}\\begin{document}^^5cinput{/etc/passwd}\\end{document}',
        '\\documentclass{article}\\begin{document}\\includegraphics{/etc/passwd.png}\\end{document}',
        '\\documentclass{article}\\begin{document}\\includegraphics{diagrams/undeclared.png}\\end{document}',
        '\\documentclass{article}\\usepackage[utf8]{inputenc,catchfile}\\begin{document}x\\end{document}',
        '\\documentclass{article}\\usepackage[unclosed\n\\usepackage{verbatim}\\begin{document}x\\end{document}',
        '\\documentclass{article}\\begin{document}\\includegraphics[unclosed\n\\includegraphics{/etc/passwd.png}\\end{document}',
    ])('blocks unsafe LaTeX file-read or undeclared asset directive before invoking Tectonic: %s', async (dangerousTex) => {
        await expect(compileLatexToPdf({
            tex: dangerousTex,
            assets: { 'diagrams/flowchart.png': `data:image/png;base64,${SAMPLE_PNG_BASE64}` },
            compiler: mockCompile
        })).rejects.toMatchObject({ statusCode: 400 });

        expect(mockCompile).not.toHaveBeenCalled();
    });

    it('scans pathological repeated \\usepackage[ / \\includegraphics[ prefixes in linear time', async () => {
        mockCompile.mockResolvedValue({ success: true, pdfBuffer: Buffer.from('%PDF-1.4'), stdout: '', stderr: '', failure: null });
        const t0 = Date.now();
        await compileLatexToPdf({
            tex: '\\documentclass{article}\\begin{document}' + '\\usepackage['.repeat(5000) + '\\includegraphics['.repeat(5000) + '\\end{document}',
            compiler: mockCompile
        });
        // Generous bound: it only has to catch a runaway scan, and a busy CI machine must not trip it.
        expect(Date.now() - t0).toBeLessThan(2000);
    });

    it('rejects path traversal and disallowed asset filenames with 400', async () => {
        await expect(compileLatexToPdf({
            tex: '\\documentclass{article}',
            assets: { '../escape.png': SAMPLE_PNG_BASE64 },
            compiler: mockCompile
        })).rejects.toMatchObject({ statusCode: 400 });

        await expect(compileLatexToPdf({
            tex: '\\documentclass{article}',
            assets: { 'script.sh': SAMPLE_PNG_BASE64 },
            compiler: mockCompile
        })).rejects.toMatchObject({ statusCode: 400 });

        expect(mockCompile).not.toHaveBeenCalled();
    });

    it('maps LaTeX syntax/compile failures to 422', async () => {
        mockCompile.mockResolvedValue({
            success: false,
            pdfBuffer: null,
            stderr: '! Undefined control sequence.',
            failure: { code: 'compile', message: 'Undefined control sequence' }
        });

        await expect(compileLatexToPdf({
            tex: '\\documentclass{article}\\begin{document}\\boguscmd\\end{document}',
            compiler: mockCompile
        })).rejects.toMatchObject({ statusCode: 422 });
    });

    it('returns 503 when remote PDF_WORKER_URL is unconfigured without an injected compiler', async () => {
        await expect(compileLatexToPdf({
            tex: '\\documentclass{article}\\begin{document}SRS\\end{document}'
        })).rejects.toMatchObject({ statusCode: 503 });
    });

    it('serves compiled PDF binary over POST /api/analyze/export-pdf via PDF_WORKER_URL', async () => {
        process.env.PDF_WORKER_URL = 'https://pdf-renderer.example.com';
        process.env.PDF_WORKER_SECRET = 'worker-secret';
        const fakePdf = Buffer.from('%PDF-1.4\nMockPDF\n');
        const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
            ok: true,
            arrayBuffer: async () => fakePdf
        });

        const res = await request(app)
            .post('/api/analyze/export-pdf')
            .send({
                tex: '\\documentclass{article}\\begin{document}SRS\\end{document}',
                filename: 'Northstar_Fleet_IEEE830.tex'
            });

        expect(res.status).toBe(200);
        expect(fetchSpy).toHaveBeenCalledWith(
            'https://pdf-renderer.example.com/compile',
            expect.objectContaining({ method: 'POST' })
        );
        expect(res.headers['content-type']).toContain('application/pdf');
        expect(res.headers['content-disposition']).toContain('Northstar_Fleet_IEEE830.pdf');
        expect(Buffer.from(res.body).toString('utf8')).toBe('%PDF-1.4\nMockPDF\n');
    });

    it('returns 400 when tex is empty on POST /api/analyze/export-pdf', async () => {
        const res = await request(app)
            .post('/api/analyze/export-pdf')
            .send({ tex: '' });

        expect(res.status).toBe(400);
        expect(mockCompile).not.toHaveBeenCalled();
    });
});
