import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import request from 'supertest';

jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
const { createApp } = await import('../../src/app.js');

const secret = 'local-test-webhook-secret';
const previousSecret = process.env.GITHUB_WEBHOOK_SECRET;

beforeEach(() => {
    process.env.GITHUB_WEBHOOK_SECRET = secret;
});

afterEach(() => {
    if (previousSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
    else process.env.GITHUB_WEBHOOK_SECRET = previousSecret;
});

test.each([
    '/api/integrations/github/webhook',
    '/api/integrations/github/Webhook',
    '/API/V1/Integrations/GitHub/Webhook?source=github'
])('verifies the exact signed JSON bytes at %s', async (path) => {
    const payload = '{\n  "zen": "Keep it simple."\n}';
    const signature = createHmac('sha256', secret).update(payload).digest('hex');

    const response = await request(createApp({ serviceRole: 'api' })).post(path)
        .set('Content-Type', 'application/json')
        .set('X-GitHub-Event', 'ping')
        .set('X-Hub-Signature-256', `sha256=${signature}`)
        .send(payload);

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ handled: false, eventName: 'ping' });
});
