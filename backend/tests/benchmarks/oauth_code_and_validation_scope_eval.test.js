import { jest, expect, it, describe } from '@jest/globals';
import express from 'express';
import request from 'supertest';

/**
 * Two properties from one security fix, swept across their inputs.
 *
 * 1. An OAuth exchange code hands its payload to exactly one consumer, however many requests
 *    carry it at once and however their Redis calls interleave. Pass: one payload per code.
 * 2. POST /api/validation spends the caller's provider credits, so only a key holding 'write'
 *    reaches the LLM. Pass: every scope set without 'write' is refused before the call.
 */

const store = new Map();
const pause = () => new Promise((r) => setImmediate(r));
const fakeRedis = {
    set: async (key, value) => { store.set(key, value); return 'OK'; },
    // Yields before and after the read so concurrent consumers interleave as they would on the wire.
    getdel: async (key) => {
        await pause();
        const value = store.has(key) ? store.get(key) : null;
        store.delete(key);
        await pause();
        return value;
    },
    get: async (key) => { await pause(); return store.has(key) ? store.get(key) : null; },
    del: async (key) => { await pause(); return store.delete(key) ? 1 : 0; }
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => fakeRedis }));
const validateRequirements = jest.fn(async () => ({ issues: [] }));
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

const { createExchangeCode, consumeExchangeCode } = await import('../../src/services/auth/oauthExchangeService.js');
const { default: validationRoutes } = await import('../../src/routes/validationRoutes.js');

describe('OAuth exchange code under concurrent consumers', () => {
    it.each([2, 3, 5, 10, 25])('%i simultaneous consumers: exactly one gets the payload', async (n) => {
        const code = await createExchangeCode({ token: `jwt-${n}`, refreshToken: `rt-${n}` });
        const results = await Promise.all(Array.from({ length: n }, () => consumeExchangeCode(code)));

        expect(results.filter(Boolean)).toEqual([{ token: `jwt-${n}`, refreshToken: `rt-${n}` }]);
        await expect(consumeExchangeCode(code)).resolves.toBeNull();
    });
});

describe('POST /api/validation by API key scope', () => {
    const app = express();
    app.use(express.json());
    app.use('/api/validation', validationRoutes);
    app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ error: err.message }));
    const body = { details: { fullDescription: { content: 'A login page.' } } };

    it.each([
        { scopes: '', allowed: false },
        { scopes: 'read', allowed: false },
        { scopes: 'admin', allowed: false },
        { scopes: 'read,admin', allowed: false },
        { scopes: 'write', allowed: true },
        { scopes: 'read,write', allowed: true },
        { scopes: 'read,write,admin', allowed: true }
    ])('scopes "$scopes": reaches the LLM only with write', async ({ scopes, allowed }) => {
        validateRequirements.mockClear();
        const res = await request(app).post('/api/validation').set('x-scopes', scopes).send(body);

        expect(res.status).toBe(allowed ? 200 : 403);
        expect(validateRequirements).toHaveBeenCalledTimes(allowed ? 1 : 0);
    });
});
