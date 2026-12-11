/**
 * The Redis password must never reach a log line, and a Redis outage must not switch rate
 * limiting off (Linear ANI-5).
 *
 * On 2026-12-09 the Redis password was refused for about two minutes. ioredis attaches the failed
 * command to the error (`command: { name: 'auth', args: ['default', '<password>'] }`), and
 * express-rate-limit's default logger printed each error in full, so the password was written to
 * the runtime logs 39 times. Because the limiters used `passOnStoreError: true`, every request in
 * that window also went through unthrottled, including the login brute-force guard.
 */
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { Writable } from 'node:stream';
import express from 'express';
import request from 'supertest';
import pino from 'pino';

const SECRET = 'not-a-real-redis-password-123';

/** What ioredis rejects with when the AUTH handshake is refused. */
function wrongPassError() {
    const err = new Error('WRONGPASS invalid username-password pair or user is disabled');
    err.name = 'ReplyError';
    err.command = { name: 'auth', args: ['default', SECRET] };
    return err;
}

// Plain functions rather than jest.fn, so the suite's clearMocks/restoreMocks settings cannot
// reset them between tests.
const logged = [];
const capture = (level) => (...args) => { logged.push({ level, args }); };
const mockLog = { warn: capture('warn'), error: capture('error'), info: capture('info'), debug: capture('debug') };
let redisCalls = 0;
const mockCall = () => { redisCalls += 1; return Promise.reject(wrongPassError()); };

jest.unstable_mockModule('../../src/middleware/logger.js', () => ({ log: mockLog, logger: (_q, _s, n) => n() }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => ({ call: mockCall }) }));

const { redactRedisError, scrubRedisUrl } = await import('../../src/utils/redisErrors.js');
const { RedisWithMemoryFallbackStore } = await import('../../src/middleware/rateLimitStore.js');
// loginLimiter reads LOGIN_RATE_LIMIT once, at import. Pin it so a value exported in the shell or
// in CI cannot change the 10 attempts the throttling test below counts on.
process.env.LOGIN_RATE_LIMIT = '10';
const { loginLimiter, rateLimitLogger } = await import('../../src/middleware/rateLimiters.js');
const { REDACTED_PATHS } = await import('../../src/config/logger.js');

const everythingLogged = () => JSON.stringify(logged.map((entry) => entry.args), (_k, v) => (v instanceof Error ? { ...v, message: v.message } : v));

beforeEach(() => {
    logged.length = 0;
});

describe('redactRedisError', () => {
    it('keeps the name, message, code and command name, and drops the command arguments', () => {
        const err = wrongPassError();
        err.code = 'WRONGPASS';
        const safe = redactRedisError(err);
        expect(safe).toEqual({
            name: 'ReplyError',
            message: 'WRONGPASS invalid username-password pair or user is disabled',
            code: 'WRONGPASS',
            command: 'auth'
        });
        expect(JSON.stringify(safe)).not.toContain(SECRET);
    });

    it('masks credentials in a Redis URL inside the message', () => {
        expect(scrubRedisUrl(`connect failed for rediss://default:${SECRET}@eu1.upstash.io:6379`))
            .toBe('connect failed for rediss://[Redacted]@eu1.upstash.io:6379');
        expect(JSON.stringify(redactRedisError(new Error(`bad redis://:${SECRET}@host`)))).not.toContain(SECRET);
    });

    it('masks the whole password when it contains a slash or an at sign', () => {
        for (const password of ['ab/cd', 'ab@cd', 'a/b@c/d']) {
            const scrubbed = scrubRedisUrl(`connect failed for redis://default:${password}@eu1.upstash.io:6379`);
            expect(scrubbed).toBe('connect failed for redis://[Redacted]@eu1.upstash.io:6379');
            expect(scrubbed).not.toContain('cd');
        }
    });

    it('masks the whole password when it contains a question mark or a hash', () => {
        for (const password of ['ab?cd', 'ab#cd', 'a?b@c#d']) {
            const scrubbed = scrubRedisUrl(`connect failed for redis://default:${password}@eu1.upstash.io:6379`);
            expect(scrubbed).toBe('connect failed for redis://[Redacted]@eu1.upstash.io:6379');
            expect(scrubbed).not.toContain('cd');
        }
        expect(scrubRedisUrl(`redis://:ab#cd@host`)).toBe('redis://[Redacted]@host');
    });

    it('masks everything up to the last @ when the password contains one', () => {
        expect(scrubRedisUrl('rediss://default:abc@def@host:6379')).toBe('rediss://[Redacted]@host:6379');
    });

    it('leaves an @ in a query or fragment alone when there are no credentials', () => {
        for (const url of ['redis://cache?next=user@other', 'redis://cache#user@other', 'redis://cache/0?x=a#b@c']) {
            expect(scrubRedisUrl(`see ${url} now`)).toBe(`see ${url} now`);
        }
    });

    it('still masks credentials that are followed by a query or fragment with an @', () => {
        const scrubbed = scrubRedisUrl(`redis://default:${SECRET}@host:6379/0?next=user@other`);
        expect(scrubbed).not.toContain(SECRET);
        expect(scrubbed.startsWith('redis://[Redacted]@')).toBe(true);
    });

    it('passes through values that are not errors', () => {
        expect(redactRedisError(undefined)).toBeUndefined();
        expect(redactRedisError(`redis://u:${SECRET}@h`)).toBe('redis://[Redacted]@h');
    });
});

describe('pino redaction backstop', () => {
    it('censors command.args whether the error is logged as err or as error', () => {
        const lines = [];
        const sink = new Writable({ write(chunk, _enc, done) { lines.push(chunk.toString()); done(); } });
        const logger = pino({ redact: { paths: REDACTED_PATHS, censor: '[Redacted]' } }, sink);

        logger.error({ err: wrongPassError() }, 'as err');
        logger.error({ error: wrongPassError() }, 'as error');
        logger.error({ error: { command: { name: 'auth', args: ['default', SECRET] } } }, 'as plain object');

        expect(lines).toHaveLength(3);
        for (const line of lines) expect(line).not.toContain(SECRET);
    });

    it('censors command.args when the error is nested deeper in the log object', () => {
        const lines = [];
        const sink = new Writable({ write(chunk, _enc, done) { lines.push(chunk.toString()); done(); } });
        const logger = pino({ redact: { paths: REDACTED_PATHS, censor: '[Redacted]' } }, sink);

        logger.error({ ctx: { err: wrongPassError() } }, 'two levels');
        logger.error({ ctx: { request: { error: wrongPassError() } } }, 'three levels');

        expect(lines).toHaveLength(2);
        for (const line of lines) {
            expect(line).not.toContain(SECRET);
            expect(line).toContain('[Redacted]');
        }
    });
});

describe('rate limiting while Redis refuses the password', () => {
    function loginApp() {
        const app = express();
        // Every attempt fails, so every attempt counts against the brute-force guard.
        app.post('/login', loginLimiter, (_req, res) => res.status(401).json({ error: 'bad credentials' }));
        return app;
    }

    it('keeps throttling failed logins in memory instead of letting every request through', async () => {
        const app = loginApp();
        for (let i = 0; i < 10; i += 1) {
            expect((await request(app).post('/login')).status).toBe(401);
        }
        const blocked = await request(app).post('/login');
        expect(blocked.status).toBe(429);
        expect(blocked.body.error).toMatch(/Too many login attempts/);
        expect(redisCalls).toBeGreaterThan(0);
    });

    it('never writes the Redis password to the log', async () => {
        const app = loginApp();
        await request(app).post('/login');
        rateLimitLogger.error(wrongPassError(), 'express-rate-limit: error from store, allowing request without rate-limiting.');
        rateLimitLogger.warn(wrongPassError());

        expect(logged.length).toBeGreaterThan(0);
        expect(everythingLogged()).not.toContain(SECRET);
        expect(everythingLogged()).toContain('WRONGPASS');
    });
});

describe('RedisWithMemoryFallbackStore', () => {
    const options = { windowMs: 60_000 };

    function failingPrimary() {
        return {
            prefix: 'rl:test:',
            init: jest.fn(() => Promise.reject(wrongPassError())),
            get: jest.fn(() => Promise.reject(wrongPassError())),
            increment: jest.fn(() => Promise.reject(wrongPassError())),
            decrement: jest.fn(() => Promise.reject(wrongPassError())),
            resetKey: jest.fn(() => Promise.reject(wrongPassError()))
        };
    }

    it('uses Redis while it works', async () => {
        const primary = {
            prefix: 'rl:ok:',
            init: jest.fn(),
            increment: jest.fn().mockResolvedValue({ totalHits: 7, resetTime: new Date() }),
            decrement: jest.fn().mockResolvedValue(undefined),
            resetKey: jest.fn().mockResolvedValue(undefined)
        };
        const warn = jest.fn();
        const store = new RedisWithMemoryFallbackStore(primary, { logger: { warn } });
        await store.init(options);
        await expect(store.increment('1.2.3.4')).resolves.toMatchObject({ totalHits: 7 });
        expect(store.prefix).toBe('rl:ok:');
        expect(store.localKeys).toBe(false);
        expect(warn).not.toHaveBeenCalled();
    });

    it('counts in memory when Redis fails, and logs once per interval, redacted', async () => {
        let now = 0;
        const warn = jest.fn();
        const store = new RedisWithMemoryFallbackStore(failingPrimary(), { logger: { warn }, warnIntervalMs: 1000, now: () => now });
        await store.init(options);

        expect((await store.increment('k')).totalHits).toBe(1);
        expect((await store.increment('k')).totalHits).toBe(2);
        await store.decrement('k');
        expect((await store.get('k')).totalHits).toBe(1);

        // init + first increment fall in the same interval: one warning so far.
        expect(warn).toHaveBeenCalledTimes(1);
        now = 1500;
        await store.increment('k');
        expect(warn).toHaveBeenCalledTimes(2);
        expect(warn.mock.calls[1][0].suppressedErrors).toBeGreaterThan(0);
        expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET);
    });

    it('retries Redis init after a failure so the Redis path recovers on its own', async () => {
        let now = 0;
        const primary = failingPrimary();
        const store = new RedisWithMemoryFallbackStore(primary, { logger: { warn: jest.fn() }, warnIntervalMs: 1000, now: () => now });
        await store.init(options);
        expect(primary.init).toHaveBeenCalledTimes(1);

        await store.increment('k');
        expect(primary.init).toHaveBeenCalledTimes(1); // throttled

        now = 2000;
        primary.init.mockResolvedValue(undefined);
        primary.increment.mockResolvedValue({ totalHits: 1, resetTime: new Date() });
        primary.increment.mockRejectedValueOnce(wrongPassError());
        await store.increment('k');
        expect(primary.init).toHaveBeenCalledTimes(2);
        expect(primary.init).toHaveBeenLastCalledWith(options);
        // Redis counts 1, plus the 2 hits counted in memory during the outage (still in window).
        await expect(store.increment('k')).resolves.toMatchObject({ totalHits: 3 });
    });

    it('keeps counting hits from the outage after Redis recovers, until their window ends', async () => {
        let redisHits = 0;
        let healthy = false;
        const primary = {
            prefix: 'rl:recover:',
            init: jest.fn(() => Promise.resolve()),
            increment: jest.fn(() => (healthy
                ? Promise.resolve({ totalHits: ++redisHits, resetTime: new Date(Date.now() + 60_000) })
                : Promise.reject(wrongPassError()))),
            decrement: jest.fn(() => Promise.resolve()),
            resetKey: jest.fn(() => Promise.resolve())
        };
        const info = jest.fn();
        const store = new RedisWithMemoryFallbackStore(primary, { logger: { warn: jest.fn(), info } });
        await store.init({ windowMs: 60_000 });

        for (let i = 0; i < 10; i += 1) await store.increment('1.2.3.4');
        healthy = true;
        const next = await store.increment('1.2.3.4');
        expect(next.totalHits).toBe(11);

        // The recovery is reported once, with the errors the warning throttle held back.
        expect(info).toHaveBeenCalledTimes(1);
        expect(info.mock.calls[0][0].suppressedErrors).toBeGreaterThan(0);
        await store.increment('1.2.3.4');
        expect(info).toHaveBeenCalledTimes(1);

        // Once the outage window has ended, only Redis's count is used.
        const realNow = Date.now();
        jest.spyOn(Date, 'now').mockReturnValue(realNow + 61_000);
        expect((await store.increment('1.2.3.4')).totalHits).toBe(3);
    });
});
