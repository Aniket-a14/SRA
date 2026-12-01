import { getRedisClient } from '../config/redis.js';
import logger from '../config/logger.js';

export const DASHBOARD_CACHE_TTL_S = 3600;

export const userAnalysesCacheKeys = (userId) => ({
    dataKey: `user:analyses:v2:${userId}`,
    verKey: `user:analyses:ver:${userId}`
});

export const userProjectsCacheKeys = (userId) => ({
    dataKey: `user:projects:v1:${userId}`,
    verKey: `user:projects:ver:${userId}`
});

export const userTeamsCacheKeys = (userId) => ({
    dataKey: `user:teams:v1:${userId}`,
    verKey: `user:teams:ver:${userId}`
});

const LUA_CAS_SET = `
    local cur = redis.call('get', KEYS[1])
    if (not cur and ARGV[1] == '') or (cur == ARGV[1]) then
        return redis.call('set', KEYS[2], ARGV[2], 'EX', tonumber(ARGV[3]))
    end
    return nil
`;

/**
 * Read a version-fenced JSON payload from Redis in a single round-trip when mget is available.
 */
export async function readVersionedUserCache(keys, redis = getRedisClient()) {
    if (!redis || !keys) return { verBefore: null, cached: null };
    try {
        let verBefore = null;
        let raw = null;
        if (typeof redis.mget === 'function') {
            const values = await redis.mget(keys.verKey, keys.dataKey);
            verBefore = values?.[0] ?? null;
            raw = values?.[1] ?? null;
        } else {
            verBefore = typeof redis.get === 'function' ? await redis.get(keys.verKey) : null;
            raw = typeof redis.get === 'function' ? await redis.get(keys.dataKey) : null;
        }
        return {
            verBefore,
            cached: raw ? JSON.parse(raw) : null
        };
    } catch (err) {
        logger.warn({ msg: 'Redis Cache Read Error', error: err.message });
        return { verBefore: null, cached: null };
    }
}

/**
 * Persist a cache payload only if its version fence has not advanced since readVersionedUserCache.
 */
export async function writeVersionedUserCache(keys, verBefore, payload, ttlSeconds = DASHBOARD_CACHE_TTL_S, redis = getRedisClient()) {
    if (!redis || !keys) return;
    try {
        const payloadStr = JSON.stringify(payload);
        if (typeof redis.eval === 'function') {
            await redis.eval(
                LUA_CAS_SET,
                2,
                keys.verKey,
                keys.dataKey,
                verBefore ?? '',
                payloadStr,
                String(ttlSeconds)
            );
            return;
        }
        const verAfter = typeof redis.get === 'function' ? await redis.get(keys.verKey) : verBefore;
        if (verAfter === verBefore && typeof redis.set === 'function') {
            await redis.set(keys.dataKey, payloadStr, 'EX', ttlSeconds);
        }
    } catch (err) {
        logger.warn({ msg: 'Redis Cache Write Error', error: err.message });
    }
}

export async function invalidateVersionedUserCache(keys, redis = getRedisClient()) {
    if (!redis || !keys) return;
    try {
        if (typeof redis.incr === 'function') {
            await redis.incr(keys.verKey).catch(() => {});
        }
        await redis.del?.(keys.dataKey);
    } catch {
        // Cache invalidation is best-effort.
    }
}

export async function invalidateUserDashboardCaches(userId) {
    if (!userId) return;
    const redis = getRedisClient();
    if (!redis) return;
    await Promise.all([
        invalidateVersionedUserCache(userAnalysesCacheKeys(userId), redis),
        invalidateVersionedUserCache(userProjectsCacheKeys(userId), redis),
        invalidateVersionedUserCache(userTeamsCacheKeys(userId), redis)
    ]);
}
