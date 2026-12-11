import { MemoryStore } from 'express-rate-limit';
import { redactRedisError } from '../utils/redisErrors.js';

const DEFAULT_WARN_INTERVAL_MS = 60_000;

/**
 * A rate-limit store that counts in Redis, and keeps counting in memory while Redis is failing.
 *
 * Before this, every limiter used the Redis store with `passOnStoreError: true`, so a Redis
 * outage turned rate limiting off: on 2026-12-09 a refused Redis password let every request
 * through for the length of the incident, the login and signup brute-force guard included
 * (Linear ANI-5). Failing closed instead (refusing all traffic) would turn a Redis problem into
 * a full outage, so the middle path is taken: while Redis errors, each instance keeps its own
 * in-memory count. That is weaker than a shared count across instances, but an attacker still
 * gets throttled, and nobody is locked out for something that is not their fault.
 *
 * Two more things this store fixes:
 * - Errors are logged once a minute, redacted (see utils/redisErrors.js), instead of once per
 *   request in full. The full form is what wrote the Redis password into the logs.
 * - `RedisStore.init()` loads its Lua scripts once. If Redis was unreachable at that moment, the
 *   store kept the rejected script promise forever, so the limiter stayed broken for the life
 *   of the instance even after Redis came back. This store re-runs init (throttled) after a
 *   failure, so the Redis path recovers on its own.
 */
export class RedisWithMemoryFallbackStore {
    /**
     * @param {import('express-rate-limit').Store} primary - the Redis-backed store
     * @param {{ logger: { warn: Function }, warnIntervalMs?: number, now?: () => number }} options
     */
    constructor(primary, { logger, warnIntervalMs = DEFAULT_WARN_INTERVAL_MS, now = Date.now } = {}) {
        this.primary = primary;
        this.memory = new MemoryStore();
        // Counts live in Redis, shared across instances, so keys are not local to this process.
        this.localKeys = false;
        this.prefix = primary.prefix;
        this.logger = logger;
        this.warnIntervalMs = warnIntervalMs;
        this.now = now;
        this.options = undefined;
        this.lastWarnAt = -Infinity;
        this.lastReinitAt = -Infinity;
        this.suppressedSinceWarn = 0;
    }

    async init(options) {
        this.options = options;
        this.memory.init(options);
        await this.#initPrimary();
    }

    async #initPrimary() {
        if (typeof this.primary.init !== 'function') return;
        this.lastReinitAt = this.now();
        try {
            await this.primary.init(this.options);
        } catch (err) {
            this.#warn('init', err);
        }
    }

    #warn(operation, err) {
        const now = this.now();
        if (now - this.lastWarnAt < this.warnIntervalMs) {
            this.suppressedSinceWarn += 1;
            return;
        }
        this.lastWarnAt = now;
        const suppressed = this.suppressedSinceWarn;
        this.suppressedSinceWarn = 0;
        this.logger?.warn({
            msg: 'Rate limit store unavailable; counting in memory on this instance until Redis recovers.',
            prefix: this.prefix,
            operation,
            ...(suppressed ? { suppressedErrors: suppressed } : {}),
            error: redactRedisError(err)
        });
    }

    #onPrimaryError(operation, err) {
        this.#warn(operation, err);
        if (this.options && this.now() - this.lastReinitAt >= this.warnIntervalMs) {
            void this.#initPrimary();
        }
    }

    async get(key) {
        if (typeof this.primary.get !== 'function') return this.memory.get(key);
        try {
            return await this.primary.get(key);
        } catch (err) {
            this.#onPrimaryError('get', err);
            return this.memory.get(key);
        }
    }

    async increment(key) {
        try {
            return await this.primary.increment(key);
        } catch (err) {
            this.#onPrimaryError('increment', err);
            return this.memory.increment(key);
        }
    }

    async decrement(key) {
        try {
            await this.primary.decrement(key);
        } catch (err) {
            this.#onPrimaryError('decrement', err);
            await this.memory.decrement(key);
        }
    }

    async resetKey(key) {
        await this.memory.resetKey(key);
        try {
            await this.primary.resetKey(key);
        } catch (err) {
            this.#onPrimaryError('resetKey', err);
        }
    }
}
