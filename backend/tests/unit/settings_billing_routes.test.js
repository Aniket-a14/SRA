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
    'getModelQuota', 'getIndexing', 'putIndexing', 'getSharedKnowledgeSettings', 'putSharedKnowledgeSettings', 'getPlan', 'startTeamCheckout', 'startBillingPortal', 'previewUpgradeToTeam', 'upgradeToTeam', 'previewTeamSeats', 'updateTeamSeats'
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

    it('lets a read-only key see the shared knowledge switches but not change them (they decide who can draw on your text)', async () => {
        expect((await request(app).get('/api/settings/shared-knowledge').set('x-scopes', 'read')).status).toBe(200);
        expect((await request(app).put('/api/settings/shared-knowledge').set('x-scopes', 'read,write').send({ use: false })).status).toBe(403);
        expect((await request(app).put('/api/settings/shared-knowledge').set('x-scopes', 'admin').send({})).status).toBe(400);
        expect((await request(app).put('/api/settings/shared-knowledge').set('x-scopes', 'admin').send({ contribute: 'yes' })).status).toBe(400);
        expect((await request(app).put('/api/settings/shared-knowledge').set('x-scopes', 'admin').send({ use: false })).status).toBe(200);
    });

    it('lets a read-only key see the indexing choice but not change it (it decides where text is sent)', async () => {
        expect((await request(app).get('/api/settings/indexing').set('x-scopes', 'read')).status).toBe(200);
        const denied = await request(app).put('/api/settings/indexing').set('x-scopes', 'read,write').send({ provider: 'GEMINI' });
        expect(denied.status).toBe(403);
        expect((await request(app).put('/api/settings/indexing').set('x-scopes', 'read,write,admin').send({ provider: 'GEMINI' })).status).toBe(200);
        expect((await request(app).put('/api/settings/indexing').set('x-scopes', 'admin').send({ provider: 'CLAUDE' })).status).toBe(400);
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

    it.each([['read'], ['read,write'], ['']])('refuses team-seats, upgrade, and upgrade/preview to a key with scopes "%s"', async (scopes) => {
        const seatsRes = await request(app).post('/api/settings/billing/team-seats').set('x-scopes', scopes);
        expect(seatsRes.status).toBe(403);
        const seatsPreviewRes = await request(app).post('/api/settings/billing/team-seats/preview').set('x-scopes', scopes);
        expect(seatsPreviewRes.status).toBe(403);
        expect(seatsPreviewRes.body.handler).toBeUndefined();
        const previewRes = await request(app).post('/api/settings/billing/upgrade/preview').set('x-scopes', scopes);
        expect(previewRes.status).toBe(403);
        const upgRes = await request(app).post('/api/settings/billing/upgrade').set('x-scopes', scopes);
        expect(upgRes.status).toBe(403);
    });

    it('allows team-seats, upgrade, and upgrade/preview for an admin key or signed-in session', async () => {
        const seatsRes = await request(app).post('/api/settings/billing/team-seats').set('x-scopes', 'read,write,admin');
        expect(seatsRes.status).toBe(200);
        const seatsPreviewRes = await request(app).post('/api/settings/billing/team-seats/preview').set('x-scopes', 'read,write,admin');
        expect(seatsPreviewRes.status).toBe(200);
        const previewRes = await request(app).post('/api/settings/billing/upgrade/preview').set('x-scopes', 'read,write,admin');
        expect(previewRes.status).toBe(200);
        const upgRes = await request(app).post('/api/settings/billing/upgrade').set('x-scopes', 'read,write,admin');
        expect(upgRes.status).toBe(200);
    });
});
