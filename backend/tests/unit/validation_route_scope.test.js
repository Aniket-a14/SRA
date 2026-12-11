import { jest, describe, it, expect } from '@jest/globals';
import express from 'express';
import request from 'supertest';

/**
 * POST /api/validation makes the same LLM call as POST /analysis/:id/validate, charged to the
 * caller's own provider key, so it carries the same gates: 'write' scope and the AI limiter.
 */

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
const validateRequirements = jest.fn();
jest.unstable_mockModule('../../src/services/validationService.js', () => ({ validateRequirements }));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderForUser: jest.fn(async () => ({ provider: 'test' }))
}));
const realAuth = await import('../../src/middleware/authMiddleware.js');
jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
    requireScope: realAuth.requireScope,
    authenticate: (req, _res, next) => {
        req.user = { userId: 'u1', scopes: String(req.headers['x-scopes'] || '').split(',').filter(Boolean) };
        next();
    }
}));

const { default: validationRoutes } = await import('../../src/routes/validationRoutes.js');
const app = express();
app.use(express.json());
app.use('/api/validation', validationRoutes);
app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ error: err.message }));

const body = { details: { fullDescription: { content: 'A login page.' } } };

describe('POST /api/validation', () => {
    it('refuses a read-only key before any LLM call', async () => {
        const res = await request(app).post('/api/validation').set('x-scopes', 'read').send(body);
        expect(res.status).toBe(403);
        expect(validateRequirements).not.toHaveBeenCalled();
    });

    it('runs the validation for a key with write scope', async () => {
        validateRequirements.mockResolvedValueOnce({ issues: [] });
        const res = await request(app).post('/api/validation').set('x-scopes', 'read,write').send(body);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ issues: [] });
        expect(validateRequirements).toHaveBeenCalledTimes(1);
    });
});
