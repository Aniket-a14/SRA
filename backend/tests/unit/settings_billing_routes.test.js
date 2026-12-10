import { jest, describe, it, expect } from '@jest/globals';
import express from 'express';
import request from 'supertest';

/**
 * The billing portal can cancel a subscription and change the card on it, so an API key
 * without 'admin' (a CI key) must not be able to open one. Checkout stays open to any
 * authenticated caller: it charges nothing until the buyer confirms on Dodo's page.
 */

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
jest.unstable_mockModule('../../src/services/auth/apiKeyService.js', () => ({
    verifyApiKey: jest.fn(),
    API_KEY_SCOPES: ['read', 'write', 'admin']
}));

const realAuth = await import('../../src/middleware/authMiddleware.js');
jest.unstable_mockModule('../../src/middleware/authMiddleware.js', () => ({
    requireScope: realAuth.requireScope,
    authenticate: (req, _res, next) => {
        req.user = { userId: 'u1', scopes: String(req.headers['x-scopes'] || '').split(',').filter(Boolean) };
        next();
    }
}));

const respond = (req, res) => res.status(200).json({ handler: true });
jest.unstable_mockModule('../../src/controllers/settingsController.js', () => Object.fromEntries([
    'getProviderKeys', 'putProviderKey', 'removeProviderKey', 'verifyProviderKey', 'refreshProviderKeyModels',
    'getModelQuota', 'getPlan', 'startTeamCheckout', 'startBillingPortal'
].map((n) => [n, respond])));

const { default: settingsRoutes } = await import('../../src/routes/settingsRoutes.js');

const app = express();
app.use(express.json());
app.use('/api/settings', settingsRoutes);
app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ error: err.message }));

describe('settings billing routes', () => {
    it.each([['read'], ['read,write'], ['']])('refuses the billing portal to a key with scopes "%s"', async (scopes) => {
        const res = await request(app).post('/api/settings/billing/portal').set('x-scopes', scopes);
        expect(res.status).toBe(403);
        expect(res.body.handler).toBeUndefined();
    });

    it('opens the billing portal for an admin key or a signed-in session (which holds every scope)', async () => {
        const res = await request(app).post('/api/settings/billing/portal').set('x-scopes', 'read,write,admin');
        expect(res.status).toBe(200);
        expect(res.body.handler).toBe(true);
    });

    it('still lets any authenticated caller start a checkout', async () => {
        const res = await request(app).post('/api/settings/billing/checkout').set('x-scopes', 'read');
        expect(res.status).toBe(200);
    });
});
