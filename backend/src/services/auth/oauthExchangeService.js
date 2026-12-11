import crypto from 'crypto';
import { getRedisClient } from '../../config/redis.js';
import logger from '../../config/logger.js';

const EXCHANGE_TTL_SECONDS = 60;
const KEY_PREFIX = 'oauth_exchange:';
const SEALED_PREFIX = 'sealed.';

// Fallback stores when Redis isn't configured:
// - Non-production: single-process Map keyed by random nonce.
// - Production without REDIS_URL: AES-256-GCM sealed short-TTL exchange token (valid 60s)
//   paired with per-instance spent-jti tracking so OAuth works even in multi-instance
//   serverless deployments that omit Redis.
const memoryStore = new Map();
const spentJtis = new Map();

const buildKey = (code) => `${KEY_PREFIX}${code}`;

const deriveSealingKey = () => {
    const secret = process.env.ENCRYPTION_KEY || process.env.JWT_SECRET || process.env.COOKIE_SECRET;
    if (!secret) {
        throw new Error('[OAuth Exchange] ENCRYPTION_KEY or JWT_SECRET is required when REDIS_URL is not configured');
    }
    return crypto.createHash('sha256').update(`oauth-exchange:${secret}`).digest();
};

const sealPayload = (payload) => {
    const key = deriveSealingKey();
    const iv = crypto.randomBytes(12);
    const jti = crypto.randomBytes(16).toString('hex');
    const exp = Date.now() + EXCHANGE_TTL_SECONDS * 1000;
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = Buffer.from(JSON.stringify({ jti, exp, payload }), 'utf8');
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${SEALED_PREFIX}${Buffer.concat([iv, authTag, encrypted]).toString('base64url')}`;
};

const unsealPayload = (code) => {
    try {
        const raw = Buffer.from(code.slice(SEALED_PREFIX.length), 'base64url');
        if (raw.length < 28) return null;
        const iv = raw.subarray(0, 12);
        const authTag = raw.subarray(12, 28);
        const ciphertext = raw.subarray(28);
        const key = deriveSealingKey();
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(authTag);
        const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
        const parsed = JSON.parse(decrypted);
        if (!parsed?.jti || !parsed?.exp || Date.now() > parsed.exp) return null;
        if (spentJtis.has(parsed.jti)) return null;
        spentJtis.set(parsed.jti, parsed.exp);
        const timer = setTimeout(() => spentJtis.delete(parsed.jti), Math.max(0, parsed.exp - Date.now()));
        timer.unref?.();
        return parsed.payload ?? null;
    } catch {
        return null;
    }
};

/**
 * Stores a payload (JWT + refresh token) behind a short-lived, single-use code,
 * so OAuth callbacks can redirect with an opaque token instead of live tokens in the URL.
 */
export const createExchangeCode = async (payload) => {
    const code = crypto.randomBytes(32).toString('hex');
    const key = buildKey(code);
    const serialized = JSON.stringify(payload);
    const redis = getRedisClient();

    if (redis) {
        await redis.set(key, serialized, 'EX', EXCHANGE_TTL_SECONDS);
        return code;
    }

    if (process.env.NODE_ENV === 'production') {
        logger.warn('[OAuth Exchange] REDIS_URL unavailable in production — issuing short-TTL sealed exchange code');
        return sealPayload(payload);
    }

    logger.warn('[OAuth Exchange] Redis unavailable — using in-process fallback store (single-instance only)');
    memoryStore.set(key, serialized);
    const timer = setTimeout(() => memoryStore.delete(key), EXCHANGE_TTL_SECONDS * 1000);
    timer.unref?.();
    return code;
};

/**
 * Consumes (single-use) an exchange code, returning the stored payload or null if
 * missing/expired/already used.
 */
export const consumeExchangeCode = async (code) => {
    if (!code) return null;
    if (code.startsWith(SEALED_PREFIX)) {
        return unsealPayload(code);
    }

    const key = buildKey(code);
    const redis = getRedisClient();

    if (redis) {
        // One atomic read-and-delete. GET then DEL let two requests carrying the same code
        // both read it before either deleted it, so one code could sign in twice.
        const value = await redis.getdel(key);
        if (!value) return null;
        return JSON.parse(value);
    }

    const value = memoryStore.get(key);
    if (!value) return null;
    memoryStore.delete(key);
    return JSON.parse(value);
};
