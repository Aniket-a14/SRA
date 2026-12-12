/**
 * Eval: a burst of genuine QStash deliveries all arrive from one QStash address. Before the fix
 * the global API limiter (1,000 per 15 minutes per address) and the AI limiter on /process
 * (500) counted them together, so the 501st job in a window got 429 and was retried. This sweeps
 * the whole app, with real signatures checked by the real @upstash/qstash Receiver, through
 * every worker route past both old ceilings, and checks unsigned probing is still cut off.
 */
import http from 'node:http';
import { jest, describe, it, expect } from '@jest/globals';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

const SIGNING_KEY = 'sig_eval_current_key';
const BACKEND_URL = 'http://backend.test';

process.env.NODE_ENV = 'production';
process.env.BACKEND_URL = BACKEND_URL;
process.env.QSTASH_CURRENT_SIGNING_KEY = SIGNING_KEY;
process.env.QSTASH_NEXT_SIGNING_KEY = 'sig_eval_next_key';

const ok = () => jest.fn((_req, res) => res.status(200).json({ ok: true }));
jest.unstable_mockModule('../../src/controllers/workerController.js', () => ({
    processJob: ok(),
    reconcileJobs: ok(),
    billingRemindersJob: ok(),
    extractGraphJob: ok(),
    backfillKnowledgeJob: ok(),
    handleDeadLetterJob: ok(),
}));
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null, default: null }));

const { default: request } = await import('supertest');
const { default: app } = await import('../../src/app.js');

const sign = (rawBody, path) => jwt.sign({
    iss: 'Upstash',
    sub: `${BACKEND_URL}${path}`,
    body: crypto.createHash('sha256').update(rawBody).digest('base64url'),
    nbf: Math.floor(Date.now() / 1000) - 5,
    exp: Math.floor(Date.now() / 1000) + 300,
}, SIGNING_KEY, { algorithm: 'HS256' });

const QSTASH_IP = '203.0.113.10';
const deliver = (path, i, { signed = true, ip = QSTASH_IP } = {}) => {
    const raw = JSON.stringify({ jobId: `job-${i}` });
    const r = request(app).post(path).set('Content-Type', 'application/json').set('X-Forwarded-For', ip);
    return (signed ? r.set('Upstash-Signature', sign(raw, path)) : r.set('Upstash-Signature', 'not-a-signature')).send(raw);
};

const ROUTES = ['/api/worker/process', '/api/worker/extract-graph', '/api/worker/backfill-knowledge',
    '/api/worker/reconcile', '/api/worker/billing-reminders', '/api/worker/dlq'];

describe('eval: a QStash burst from one address is never refused', () => {
    it('accepts 1,100 signed deliveries across every worker route from one address', async () => {
        const statuses = new Map();
        for (let i = 0; i < 1100; i += 1) {
            // Weighted toward /process, which also carried the 500-per-window AI limiter.
            const path = i % 2 === 0 ? ROUTES[0] : ROUTES[(i >> 1) % ROUTES.length];
            const { status } = await deliver(path, i);
            statuses.set(status, (statuses.get(status) ?? 0) + 1);
        }
        expect(Object.fromEntries(statuses)).toEqual({ 200: 1100 });
    }, 60_000);

    it('still cuts off unsigned requests from another address after 100', async () => {
        const ip = '198.51.100.7';
        const seen = [];
        for (let i = 0; i < 101; i += 1) seen.push((await deliver(ROUTES[3], i, { signed: false, ip })).status);
        expect(seen.slice(0, 100).every((s) => s === 401)).toBe(true);
        expect(seen[100]).toBe(429);
        // The QStash address is unaffected by someone else's probing.
        expect((await deliver(ROUTES[0], 'after', {})).status).toBe(200);
    }, 30_000);

    it('refuses a request with no signature before reading its body', async () => {
        // Only the headers are sent. A server that waited for the body would never answer, and one
        // that parsed it would get 413: 16 MB is over the 15 MB JSON limit. Sending the 16 MB made
        // the client's write race the server closing the connection (ECONNRESET under load).
        const server = app.listen(0);
        try {
            const status = await new Promise((resolve, reject) => {
                const req = http.request({
                    host: '127.0.0.1', port: server.address().port, path: ROUTES[0], method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Content-Length': 16 * 1024 * 1024, 'X-Forwarded-For': '192.0.2.44' }
                }, (res) => {
                    resolve(res.statusCode);
                    req.destroy();
                });
                req.on('error', reject);
                req.flushHeaders();
            });
            expect(status).toBe(401);
        } finally {
            server.closeAllConnections();
            server.close();
        }
    }, 30_000);

    it('counts unsigned requests with bodies the parser rejects, and stops them at the limit', async () => {
        const ip = '192.0.2.55';
        const seen = [];
        for (let i = 0; i < 101; i += 1) {
            seen.push((await request(app).post(ROUTES[1]).set('Content-Type', 'application/json')
                .set('X-Forwarded-For', ip).set('Upstash-Signature', 'not-a-signature').send('{"broken":')).status);
        }
        expect(seen.slice(0, 100).every((s) => s === 400)).toBe(true);
        expect(seen[100]).toBe(429);
        expect((await deliver(ROUTES[1], 'after-broken', {})).status).toBe(200);
    }, 30_000);
});
