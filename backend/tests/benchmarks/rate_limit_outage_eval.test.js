import { expect, it } from '@jest/globals';
import { RedisWithMemoryFallbackStore } from '../../src/middleware/rateLimitStore.js';

/**
 * Replays a brute-force run against the login limit while Redis is healthy, down, recovering or
 * flapping (Linear ANI-5). Each run sends 60 failed logins from one address inside one window.
 * The pass threshold is that no run lets through more than the limit, and that the Redis
 * password never appears in anything the store logs.
 */
const LIMIT = 10;
const ATTEMPTS = 60;
const SECRET = 'eval-only-redis-password';

function refusedAuth() {
    const err = new Error('WRONGPASS invalid username-password pair or user is disabled');
    err.name = 'ReplyError';
    err.command = { name: 'auth', args: ['default', SECRET] };
    return err;
}

/** A Redis store stand-in with one shared counter, failing whenever `healthy(attempt)` is false. */
function fakeRedis(healthy) {
    const counts = new Map();
    let attempt = 0;
    const guard = () => {
        if (!healthy(attempt)) throw refusedAuth();
    };
    return {
        prefix: 'rl:login:',
        setAttempt: (n) => { attempt = n; },
        init: async () => guard(),
        increment: async (key) => {
            guard();
            const hits = (counts.get(key) ?? 0) + 1;
            counts.set(key, hits);
            return { totalHits: hits, resetTime: new Date(Date.now() + 15 * 60_000) };
        },
        decrement: async (key) => {
            guard();
            counts.set(key, Math.max(0, (counts.get(key) ?? 0) - 1));
        },
        resetKey: async (key) => {
            guard();
            counts.delete(key);
        }
    };
}

it.each([
    { name: 'Redis healthy throughout', healthy: () => true },
    { name: 'Redis refusing the password throughout', healthy: () => false },
    { name: 'Redis recovering after the attempts allowed in memory', healthy: (n) => n >= 12 },
    { name: 'Redis recovering part way through the allowance', healthy: (n) => n >= 5 },
    { name: 'Redis failing again after a recovery', healthy: (n) => n >= 3 && n < 8 },
    { name: 'Redis flapping every three attempts', healthy: (n) => Math.floor(n / 3) % 2 === 1 },
    { name: 'Redis flapping on every attempt', healthy: (n) => n % 2 === 0 }
])('$name: lets through at most the limit', async ({ healthy }) => {
    const logged = [];
    const record = (entry) => logged.push(entry);
    const redis = fakeRedis(healthy);
    const store = new RedisWithMemoryFallbackStore(redis, { logger: { warn: record, info: record }, warnIntervalMs: 0 });
    await store.init({ windowMs: 15 * 60_000 });

    let allowed = 0;
    for (let n = 0; n < ATTEMPTS; n += 1) {
        redis.setAttempt(n);
        const { totalHits } = await store.increment('203.0.113.7');
        if (totalHits <= LIMIT) allowed += 1;
    }

    expect(allowed).toBe(LIMIT);
    expect(JSON.stringify(logged)).not.toContain(SECRET);
});
