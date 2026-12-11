import { jest, describe, it, expect } from '@jest/globals';
import request from 'supertest';

/**
 * POST /analyze/export-pdf compiles caller-supplied LaTeX (up to 2MB) on the PDF renderer.
 * It accepted any key with 'read' scope, so a read-only key could keep the renderer busy with
 * arbitrary TeX. It now needs 'write', like the other routes that do work on caller input.
 */

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null, default: null }));
const compileLatexToPdf = jest.fn(async () => Buffer.from('%PDF-1.4\n'));
jest.unstable_mockModule('../../src/services/pdfExportService.js', () => ({ compileLatexToPdf }));
const realAuth = await import('../../src/middleware/authMiddleware.js');
jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
    ...realAuth,
    authenticate: (req, _res, next) => {
        req.user = { userId: 'u1', scopes: String(req.headers['x-scopes'] || '').split(',').filter(Boolean) };
        next();
    }
}));

const { default: app } = await import('../../src/app.js');
const tex = '\\documentclass{article}\\begin{document}SRS\\end{document}';

describe('POST /api/analyze/export-pdf scope', () => {
    it('refuses a read-only key before compiling anything', async () => {
        compileLatexToPdf.mockClear();
        const res = await request(app).post('/api/analyze/export-pdf').set('x-scopes', 'read').send({ tex });
        expect(res.status).toBe(403);
        expect(compileLatexToPdf).not.toHaveBeenCalled();
    });

    it('compiles for a caller holding write', async () => {
        compileLatexToPdf.mockClear();
        const res = await request(app).post('/api/analyze/export-pdf').set('x-scopes', 'read,write').send({ tex });
        expect(res.status).toBe(200);
        expect(compileLatexToPdf).toHaveBeenCalledTimes(1);
    });
});
