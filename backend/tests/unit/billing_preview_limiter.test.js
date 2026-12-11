/**
 * The billing price-check limiter: 30 a minute per signed-in person (not per address), so one
 * person clicking around cannot run up Dodo calls, and two colleagues behind one office address
 * are not counted together.
 */
import { jest, describe, it, expect } from '@jest/globals';
import express from 'express';
import request from 'supertest';

jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
const { billingPreviewLimiter, quoteRequestLimiter } = await import('../../src/middleware/rateLimiters.js');

function appWith(limiter) {
    const app = express();
    app.use((req, _res, next) => { req.user = { userId: req.headers['x-user'] }; next(); });
    app.post('/hit', limiter, (_req, res) => res.json({ ok: true }));
    return app;
}
const hit = (app, user) => request(app).post('/hit').set('x-user', user);

describe('billingPreviewLimiter', () => {
    it('allows 30 a minute for one person, then refuses with a plain message', async () => {
        const app = appWith(billingPreviewLimiter);
        for (let i = 0; i < 30; i += 1) expect((await hit(app, 'alice')).status).toBe(200);
        const res = await hit(app, 'alice');
        expect(res.status).toBe(429);
        expect(res.body.message).toMatch(/Too many price checks/);
    });

    it('counts each person separately', async () => {
        const app = appWith(billingPreviewLimiter);
        for (let i = 0; i < 31; i += 1) await hit(app, 'carol');
        expect((await hit(app, 'carol')).status).toBe(429);
        expect((await hit(app, 'dave')).status).toBe(200);
    });
});

describe('quoteRequestLimiter', () => {
    it('allows 5 an hour for one person', async () => {
        const app = appWith(quoteRequestLimiter);
        for (let i = 0; i < 5; i += 1) expect((await hit(app, 'erin')).status).toBe(200);
        expect((await hit(app, 'erin')).status).toBe(429);
        expect((await hit(app, 'frank')).status).toBe(200);
    });
});
