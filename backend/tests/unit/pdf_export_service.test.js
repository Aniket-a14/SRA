import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import fs from 'node:fs/promises';
import request from 'supertest';

const mockCompile = jest.fn();

jest.unstable_mockModule('node-tectonic', () => ({
    compile: mockCompile
}));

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
    beforeEach(() => {
        mockCompile.mockReset();
    });

    it('compiles LaTeX and image assets with untrusted mode into a PDF buffer', async () => {
        const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n');
        mockCompile.mockImplementation(async ({ texFile, untrusted }) => {
            expect(untrusted).toBe(true);
            const tex = await fs.readFile(texFile, 'utf8');
            expect(tex).toContain('\\documentclass{article}');
            return { success: true, pdfBuffer: fakePdf, stdout: '', stderr: '', failure: null };
        });

        const pdf = await compileLatexToPdf({
            tex: '\\documentclass{article}\\begin{document}Hi\\end{document}',
            assets: { 'diagrams/flowchart.png': `data:image/png;base64,${SAMPLE_PNG_BASE64}` }
        });

        expect(Buffer.isBuffer(pdf)).toBe(true);
        expect(pdf.toString('utf8')).toContain('%PDF-1.4');
    });

    it('rejects path traversal and disallowed asset filenames with 400', async () => {
        await expect(compileLatexToPdf({
            tex: '\\documentclass{article}',
            assets: { '../escape.png': SAMPLE_PNG_BASE64 }
        })).rejects.toMatchObject({ statusCode: 400 });

        await expect(compileLatexToPdf({
            tex: '\\documentclass{article}',
            assets: { 'script.sh': SAMPLE_PNG_BASE64 }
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
            tex: '\\documentclass{article}\\begin{document}\\boguscmd\\end{document}'
        })).rejects.toMatchObject({ statusCode: 422 });
    });

    it('serves compiled PDF binary over POST /api/analyze/export-pdf', async () => {
        const fakePdf = Buffer.from('%PDF-1.4\nMockPDF\n');
        mockCompile.mockResolvedValue({
            success: true,
            pdfBuffer: fakePdf,
            stdout: '',
            stderr: '',
            failure: null
        });

        const res = await request(app)
            .post('/api/analyze/export-pdf')
            .send({
                tex: '\\documentclass{article}\\begin{document}SRS\\end{document}',
                filename: 'Northstar_Fleet_IEEE830.tex'
            });

        expect(res.status).toBe(200);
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
