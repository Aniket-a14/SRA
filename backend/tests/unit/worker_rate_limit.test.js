/**
 * Worker routes used to be rate limited per address, after the signature check. Every QStash
 * delivery comes from the same few QStash addresses, so all background jobs shared one bucket
 * and a burst of jobs got 429s and was retried. Now only requests that fail the signature check
 * count toward the worker's limit, and the global API limiter skips worker paths.
 */
import { jest, describe, it, expect } from '@jest/globals';
import express from 'express';
import request from 'supertest';

process.env.WORKER_UNVERIFIED_RATE_LIMIT = '5';
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
const { workerUnverifiedLimiter } = await import('../../src/middleware/rateLimiters.js');
const { isWorkerPath } = await import('../../src/utils/workerPath.js');

// Stand-in for verifyQStash: a request carrying `x-signed: yes` is genuine, anything else is 401.
// Like the real one, it marks a verified request with req.qstashVerified.
const fakeVerify = (req, res, next) => {
    if (req.headers['x-signed'] !== 'yes') return res.status(401).send('Invalid Signature');
    req.qstashVerified = true;
    return next();
};

// Same order as app.js: the limiter runs before the JSON parser, verification after it.
function workerApp({ jobStatus = 200 } = {}) {
    const app = express();
    app.set('trust proxy', 1);
    app.use('/api/worker', workerUnverifiedLimiter);
    app.use(express.json());
    app.post('/api/worker/process', fakeVerify, (_req, res) => res.status(jobStatus).json({ ok: true }));
    return app;
}
const deliver = (app, ip, signed) => {
    const r = request(app).post('/api/worker/process').set('X-Forwarded-For', ip);
    return signed ? r.set('x-signed', 'yes') : r;
};

describe('workerUnverifiedLimiter', () => {
    it('never refuses signed deliveries, however many arrive from one address', async () => {
        const app = workerApp();
        for (let i = 0; i < 20; i += 1) expect((await deliver(app, '10.0.0.1', true)).status).toBe(200);
    });

    it('does not count a signed job that fails with a server error', async () => {
        const app = workerApp({ jobStatus: 500 });
        for (let i = 0; i < 10; i += 1) expect((await deliver(app, '10.0.0.2', true)).status).toBe(500);
    });

    it('cuts off unsigned requests from one address after the limit', async () => {
        const app = workerApp();
        for (let i = 0; i < 5; i += 1) expect((await deliver(app, '10.0.0.3', false)).status).toBe(401);
        const res = await deliver(app, '10.0.0.3', false);
        expect(res.status).toBe(429);
        expect(res.body.message).toMatch(/Too many unsigned worker requests/);
    });

    it('does not count a signed job that rejects its payload with 400', async () => {
        const app = workerApp({ jobStatus: 400 });
        for (let i = 0; i < 10; i += 1) expect((await deliver(app, '10.0.0.6', true)).status).toBe(400);
    });

    it('counts unsigned requests whose JSON the parser rejects', async () => {
        const app = workerApp();
        const broken = () => request(app).post('/api/worker/process').set('X-Forwarded-For', '10.0.0.7')
            .set('Content-Type', 'application/json').send('{"broken":');
        for (let i = 0; i < 5; i += 1) expect((await broken()).status).toBe(400);
        expect((await broken()).status).toBe(429);
    });

    it("one address's unsigned probing does not block QStash at another address", async () => {
        const app = workerApp();
        for (let i = 0; i < 6; i += 1) await deliver(app, '10.0.0.4', false);
        expect((await deliver(app, '10.0.0.4', false)).status).toBe(429);
        expect((await deliver(app, '10.0.0.5', true)).status).toBe(200);
    });
});

describe('isWorkerPath', () => {
    it('matches every worker mount point and nothing else', () => {
        for (const p of ['/worker/process', '/api/worker/process', '/api/v1/worker/dlq', '/worker', '/api/worker?x=1']) {
            expect(isWorkerPath(p)).toBe(true);
        }
        for (const p of ['/workers', '/api/workerx', '/analyze', '/api/v1/projects/worker']) {
            expect(isWorkerPath(p)).toBe(false);
        }
    });
});
