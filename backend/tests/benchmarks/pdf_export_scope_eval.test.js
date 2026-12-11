import { jest, describe, it, expect } from '@jest/globals';
import request from 'supertest';

/**
 * Eval: only a caller holding 'write' gets caller-supplied LaTeX compiled. Swept across every
 * scope set an API key can hold, plus a browser session (which holds every scope), at each of
 * the three mount points. Pass: the renderer is called exactly for the sets that include write.
 */

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null, default: null }));
const compileLatexToPdf = jest.fn(async () => Buffer.from('%PDF-1.4\n'));
jest.unstable_mockModule('../../src/services/pdfExportService.js', () => ({ compileLatexToPdf }));
const realAuth = await import('../../src/middleware/authMiddleware.js');
const { API_KEY_SCOPES } = await import('../../src/services/auth/apiKeyService.js');
jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
    ...realAuth,
    authenticate: (req, _res, next) => {
        const session = req.headers['x-session'] === 'yes';
        const scopes = session
            ? API_KEY_SCOPES
            : String(req.headers['x-scopes'] || '').split(',').filter(Boolean);
        req.user = { userId: 'u1', scopes };
        next();
    }
}));

const { default: app } = await import('../../src/app.js');
const tex = '\\documentclass{article}\\begin{document}SRS\\end{document}';

const SCOPE_SETS = ['', 'read', 'admin', 'read,admin', 'write', 'read,write', 'write,admin', 'read,write,admin'];
const MOUNTS = ['/analyze/export-pdf', '/api/analyze/export-pdf', '/api/v1/analyze/export-pdf'];

describe('eval: export-pdf compiles only for callers holding write', () => {
    const cases = MOUNTS.flatMap((path) => SCOPE_SETS.map((scopes) => ({ path, scopes, allowed: scopes.split(',').includes('write') })));

    it.each(cases)('$path with scopes "$scopes"', async ({ path, scopes, allowed }) => {
        compileLatexToPdf.mockClear();
        const res = await request(app).post(path).set('x-scopes', scopes).send({ tex });
        expect(res.status).toBe(allowed ? 200 : 403);
        expect(compileLatexToPdf).toHaveBeenCalledTimes(allowed ? 1 : 0);
    });

    it.each(MOUNTS)('%s from a browser session still compiles', async (path) => {
        compileLatexToPdf.mockClear();
        const res = await request(app).post(path).set('x-session', 'yes').send({ tex });
        expect(res.status).toBe(200);
        expect(compileLatexToPdf).toHaveBeenCalledTimes(1);
    });
});
