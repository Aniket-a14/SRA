import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { getRedisClient } from '../config/redis.js';
import { redactRedisError } from '../utils/redisErrors.js';
import { RedisWithMemoryFallbackStore } from './rateLimitStore.js';
import { log } from './logger.js';
import { isWorkerPath } from '../utils/workerPath.js';

// Setup Redis Store Factory
const redisClient = getRedisClient();

const createStore = (prefix) => {
    if (!redisClient) {
        log.warn(`Redis client not initialized, falling back to memory rate limiting for ${prefix}.`);
        return undefined;
    }
    // While Redis errors, the fallback store keeps counting in memory, so a Redis outage no longer
    // switches rate limiting off. See rateLimitStore.js.
    return new RedisWithMemoryFallbackStore(new RedisStore({
        sendCommand: (...args) => redisClient.call(...args),
        prefix: prefix,
    }), { logger: log });
};

/**
 * express-rate-limit's default logger is console.error with the whole error object, which printed
 * ioredis's `command.args` (the AUTH password) into the logs on 2026-12-09. Every limiter logs
 * through pino instead, with Redis errors redacted first. express-rate-limit calls it pino-style:
 * `(error, message)`, or `(validationError)` alone for its configuration checks.
 */
export const rateLimitLogger = {
    warn: (err, message) => log.warn({ error: redactRedisError(err) }, message ?? err?.message),
    error: (err, message) => log.error({ error: redactRedisError(err) }, message ?? err?.message),
};

// Moderate limiter for the auth router as a whole (OAuth, /me, /refresh, /sessions, /keys).
// Deliberately NOT the brute-force guard — credential endpoints get the stricter
// loginLimiter below. Kept relatively high so token refresh + session/key management
// under normal use don't trip it.
export const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: true,
    logger: rateLimitLogger,
    store: createStore('rl:auth:'),
    message: {
        error: "Too many authentication requests, please try again after 15 minutes",
    },
});

// Strict brute-force guard for credential submission (POST /login, /signup). A separate,
// tight budget so password-guessing is throttled independently of benign auth traffic like
// token refresh or API-key management (which previously shared the same 100/15min bucket).
export const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    limit: Number(process.env.LOGIN_RATE_LIMIT) || 10,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: true,
    logger: rateLimitLogger,
    // Only failed attempts count toward the limit — a user who logs in successfully
    // isn't penalized, but repeated wrong-password attempts are throttled quickly.
    skipSuccessfulRequests: true,
    store: createStore('rl:login:'),
    message: {
        error: "Too many login attempts. Please wait 15 minutes and try again.",
    },
});

// Moderate limiter for AI generation routes to prevent resource abuse
export const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    limit: 500, // Increased to support polling and active generation
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: true,
    logger: rateLimitLogger,
    store: createStore('rl:ai:'), // Unique store with prefix
    message: {
        error: "AI generation limit reached. Please wait a few minutes before generating more requirements.",
    },
});

// Strict limiter for PDF export delegation to @sra/pdf-renderer
export const pdfLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: true,
    logger: rateLimitLogger,
    store: createStore('rl:pdf:'),
    message: {
        error: "Too many PDF export requests, please try again shortly.",
    },
});

// General purpose limiter for standard API routes.
// Worker routes are skipped: every QStash delivery arrives from the same few QStash addresses,
// so counting them per address put all background jobs in one bucket, and a burst of jobs got
// 429s and was retried. Worker routes are guarded by workerUnverifiedLimiter instead.
export const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 1000, // Higher limit for general API usage
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: true,
    logger: rateLimitLogger,
    skip: (req) => isWorkerPath(req.originalUrl || req.url),
    store: createStore('rl:api:'), // Unique store with prefix
    message: {
        error: "Too many requests, please try again later.",
        message: "Too many requests, please try again later.",
    },
});

// High-ceiling rate limiter for infrastructure readiness & metrics routes that touch DB/Redis/auth.
export const healthLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: Number(process.env.HEALTH_RATE_LIMIT) || 300,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: true,
    logger: rateLimitLogger,
    store: createStore('rl:health:'),
    message: {
        error: "Too many health probe requests, please slow down.",
    },
});

// Billing price previews each ask Dodo for a quote, so one person clicking around cannot run up calls.
// Keyed by signed-in user (falls back to IP) so two people behind one office address are not pooled.
export const billingPreviewLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: Number(process.env.BILLING_PREVIEW_RATE_LIMIT) || 30,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: true,
    logger: rateLimitLogger,
    store: createStore('rl:billing-preview:'),
    keyGenerator: (req) => (req.user?.userId ? `u:${req.user.userId}` : ipKeyGenerator(req.ip)),
    message: {
        error: "Too many price checks. Please wait a minute and try again.",
        message: "Too many price checks. Please wait a minute and try again.",
    },
});

// Each quote request emails our team, so one person cannot send many.
export const quoteRequestLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: Number(process.env.QUOTE_REQUEST_RATE_LIMIT) || 5,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: true,
    logger: rateLimitLogger,
    store: createStore('rl:quote-request:'),
    keyGenerator: (req) => (req.user?.userId ? `u:${req.user.userId}` : ipKeyGenerator(req.ip)),
    message: {
        error: "You have sent several quote requests. We have them and will reply by email.",
        message: "You have sent several quote requests. We have them and will reply by email.",
    },
});

// Worker routes: only requests that end with an error and no verified QStash signature count,
// per address (verifyQStash sets req.qstashVerified). A genuine delivery is signed, so it never
// uses up the budget, however many jobs QStash sends at once, even when the job itself fails;
// someone probing the worker without a valid signature, or with a body the parser rejects, is
// cut off after a few tries. Mounted in app.js before express.json().
export const workerUnverifiedLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: Number(process.env.WORKER_UNVERIFIED_RATE_LIMIT) || 100,
    standardHeaders: true,
    legacyHeaders: false,
    passOnStoreError: true,
    logger: rateLimitLogger,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (req, res) => req.qstashVerified === true || res.statusCode < 400,
    store: createStore('rl:worker-unverified:'),
    message: {
        error: "Too many unsigned worker requests.",
        message: "Too many unsigned worker requests.",
    },
});
