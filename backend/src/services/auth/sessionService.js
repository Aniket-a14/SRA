import prisma from '../../config/prisma.js';
import { getRedisClient } from '../../config/redis.js';
import crypto from 'crypto';
import logger from '../../config/logger.js';
import {
    computeSlidingSessionExpiry,
    getSessionMaxAgeMs,
    getSessionTtlMs
} from '../../config/sessionPolicy.js';

const SESSION_LIVE_CACHE_MAX_TTL_S = 60;
// How long after a rotation its response is treated as still in flight (see rotateSession).
export const ROTATION_IN_FLIGHT_MS = 30 * 1000;
const sessionCacheKey = (sessionId) => `sess:live:${sessionId}`;

const SESSION_USER_SELECT = {
    id: true,
    email: true,
    name: true,
    image: true,
    createdAt: true,
    deletedAt: true
};

const cacheLiveSession = (sessionId, userId, expiresAt) => {
    const redis = getRedisClient();
    if (!redis || !sessionId || !userId || !expiresAt) return;
    const expiryDate = expiresAt instanceof Date ? expiresAt : new Date(expiresAt);
    const remainingS = Math.floor((expiryDate.getTime() - Date.now()) / 1000);
    if (remainingS <= 0) return;
    const ttl = Math.min(SESSION_LIVE_CACHE_MAX_TTL_S, Math.max(1, remainingS));
    redis.set(
        sessionCacheKey(sessionId),
        JSON.stringify({ userId, expiresAt: expiryDate.toISOString() }),
        'EX',
        ttl
    ).catch(() => {});
};

const LOOPBACK_IPS = new Set(['::1', '127.0.0.1', '::ffff:127.0.0.1']);

const getFastLocation = (ip, headers = {}) => {
    if (!ip || LOOPBACK_IPS.has(ip)) return 'Localhost';
    const city = headers['x-vercel-ip-city'] || headers['cf-ipcity'];
    const country = headers['x-vercel-ip-country'] || headers['cf-ipcountry'];
    if (city && country) return `${decodeURIComponent(String(city))}, ${String(country)}`;
    if (country) return String(country);
    return 'Unknown Location';
};

/**
 * Creates a new session/refresh token for a user.
 * @param {string} userId - ID of the user.
 * @param {string} userAgent - Browser user agent.
 * @param {string} ipAddress - Client IP.
 * @returns {Promise<{refreshToken: string, sessionId: string}>}
 */
/**
 * Digest of a refresh token, as stored.
 *
 * The token is 40 bytes from a CSPRNG, so there is no low-entropy secret here for anyone to
 * guess and a plain SHA-256 is the right tool — bcrypt/scrypt would buy nothing and cost a
 * KDF on every refresh. What this defends is the database at rest: stored in clear text,
 * `Session.token` made a dump a live session for every user in it, presentable as-is with
 * no cracking step.
 */
export const hashRefreshToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export const createSession = async (userId, userAgent, ipAddress, options = {}) => {
    const { db = prisma, skipCache = false } = options;
    const now = new Date();
    const refreshToken = crypto.randomBytes(40).toString('hex');
    const expiresAt = new Date(now.getTime() + getSessionTtlMs());
    const absoluteExpiresAt = new Date(now.getTime() + getSessionMaxAgeMs());

    const location = getFastLocation(ipAddress);

    // Nothing else ever deletes a session that simply ran out, so they piled up for good.
    // Sign-in is the natural moment to sweep this account's dead rows. Housekeeping only: a
    // failure here must not stop someone signing in.
    try {
        await db.session.deleteMany({ where: { userId, expiresAt: { lt: new Date() } } });
    } catch (error) {
        logger.warn({ msg: 'Could not remove expired sessions', error: error.message });
    }

    const session = await db.session.create({
        data: {
            userId,
            // Only the digest is persisted; the token itself is returned to the caller and
            // otherwise exists nowhere on the server.
            tokenHash: hashRefreshToken(refreshToken),
            userAgent,
            ipAddress,
            location,
            expiresAt,
            absoluteExpiresAt
        }
    });

    if (!skipCache) {
        cacheLiveSession(session.id, userId, expiresAt);
    }
    return { refreshToken, sessionId: session.id, expiresAt };
};

/**
 * Validates a refresh token and returns the session if valid.
 * @param {string} refreshToken
 * @returns {Promise<Object|null>}
 */
export const validateSession = async (refreshToken) => {
    if (!refreshToken) return null;

    const hash = hashRefreshToken(refreshToken);

    let session = await prisma.session.findUnique({
        where: { tokenHash: hash },
        include: { user: { select: SESSION_USER_SELECT } }
    });

    if (session) {
        // Holding the current token proves the last rotation response arrived, which retires
        // its predecessor for good and re-arms replay detection below.
        if (!session.successorConfirmed) {
            await prisma.session.update({
                where: { id: session.id },
                data: { successorConfirmed: true }
            });
            // rotateSession reads this object, not the row. Left stale, it carries the old
            // predecessor forward and the first token of a session never stops working.
            session.successorConfirmed = true;
        }
    } else {
        // The superseded token. Rotation used to make this fatal, but a rotation response the
        // browser never received leaves it holding exactly this — a closed tab, a dropped
        // mobile connection — and signing the user out for our lost packet is wrong. It stays
        // valid until we have seen its replacement actually used.
        session = await prisma.session.findUnique({
            where: { prevTokenHash: hash },
            include: { user: { select: SESSION_USER_SELECT } }
        });

        // Marks how this request got in, for rotateSession's in-flight check.
        if (session) session.matchedPredecessor = true;

        if (session?.successorConfirmed) {
            // The replacement is known to have arrived, so the browser is not the one
            // presenting this. Someone copied it; end the session rather than serve both.
            // revokeSession also drops the live-session cache entry. Flagging the row alone
            // left every access token on this session working for up to a minute, because
            // isSessionActive answers from that cache before it looks at the row.
            await revokeSession(session.id);
            return null;
        }
    }

    if (!session) return null;
    if (session.revoked) return null;
    const now = new Date();
    if (now > session.expiresAt) return null;
    if (session.absoluteExpiresAt && now > session.absoluteExpiresAt) return null;
    // A soft-deleted account is unusable from the moment erasure is requested, including
    // via a refresh token issued before it — otherwise "delete my account" would leave a
    // working credential in the browser for the length of the grace window.
    if (session.user?.deletedAt) return null;

    return session;
};

/**
 * Rotates a refresh token (Delete old, create new) to prevent replay attacks.
 * @param {Object} oldSession
 * @param {string} newUserAgent
 * @param {string} newIp
 * @returns {Promise<string|null>} New refresh token, or null when the presented token should
 *   be kept: a concurrent request rotated the session first, or this request presented the
 *   predecessor while the current token's response may still be in flight. Either way the
 *   presented token stays valid as the predecessor.
 */
export const rotateSession = async (oldSession, newUserAgent, newIp) => {
    // Presented the predecessor while the current token is only seconds old: the response that
    // carries the current token is most likely still on its way to this browser (another tab's
    // refresh). Rotating here would replace that token, and if its response is applied last the
    // browser keeps a token the database no longer holds. Leave both as they are; the presented
    // token stays valid until the current one is first used. Past the window, the current
    // token's response is taken as lost and rotation goes ahead, as it always has.
    if (oldSession.matchedPredecessor && oldSession.lastUsedAt
        && Date.now() - new Date(oldSession.lastUsedAt).getTime() < ROTATION_IN_FLIGHT_MS) {
        return null;
    }

    // Revoke old session (or delete it? Revoke allows tracking history).
    // Strategy: Delete old session to keep table clean, OR Revoke.
    // Let's delete for now, or update the existing record with new token?
    // Updating matches "Rotation" better.

    const newRefreshToken = crypto.randomBytes(40).toString('hex');
    const newExpiresAt = computeSlidingSessionExpiry(oldSession);

    const location = (newIp && newIp !== oldSession.ipAddress)
        ? getFastLocation(newIp)
        : oldSession.location;

    // Which token stays valid alongside the new one. If the previous rotation was never
    // confirmed as received, the browser is demonstrably still on `prevTokenHash` — replacing
    // it with a token we have no evidence ever arrived would strand it one refresh later.
    const prevTokenHash = oldSession.successorConfirmed
        ? oldSession.tokenHash
        : (oldSession.prevTokenHash ?? null);

    // Update the existing session ID with new token (Rotation).
    //
    // The write only lands if the row still holds the token this request read. Two tabs that
    // refresh at the same moment both read the same row; without this check both rotations
    // succeed, the second overwrites the first, and whichever tab's Set-Cookie the browser
    // applies last may carry a token the database never kept — a forced sign-out one refresh
    // later. The loser of the race gets null and leaves the cookie as it is: its token is now
    // the winner's predecessor, which stays valid until the winner's token is first used.
    try {
        await prisma.session.update({
            where: { id: oldSession.id, tokenHash: oldSession.tokenHash },
            data: {
                tokenHash: hashRefreshToken(newRefreshToken),
                prevTokenHash,
                successorConfirmed: false,
                expiresAt: newExpiresAt,
                lastUsedAt: new Date(),
                userAgent: newUserAgent || oldSession.userAgent, // Update UA if changed?
                ipAddress: newIp || oldSession.ipAddress,
                location
            }
        });
    } catch (error) {
        // P2025: no row matched, so another request rotated this session first.
        if (error?.code === 'P2025') return null;
        throw error;
    }

    cacheLiveSession(oldSession.id, oldSession.userId, newExpiresAt);
    return newRefreshToken;
};

/**
 * Is the session behind an access token still live?
 *
 * Called on every bearer-authenticated request (see authMiddleware), so it selects the
 * three fields the decision needs and nothing else — no `include: { user: true }`, which
 * would pull the password hash into memory on every request to answer a boolean.
 *
 * `userId` is checked too: the session id comes out of a signed token, but binding it back
 * to the subject means a token can never be presented against a session that has since been
 * reassigned or that belongs to a different account.
 */
export const isSessionActive = async (sessionId, userId) => {
    if (!sessionId) return false;

    const redis = getRedisClient();
    if (redis) {
        try {
            const cached = await redis.get(sessionCacheKey(sessionId));
            if (cached) {
                const parsed = JSON.parse(cached);
                if (parsed.userId === userId && new Date() <= new Date(parsed.expiresAt)) {
                    return true;
                }
                return false;
            }
        } catch { /* Fall through to Postgres */ }
    }

    const session = await prisma.session.findUnique({
        where: { id: sessionId },
        select: {
            userId: true,
            revoked: true,
            expiresAt: true,
            user: { select: { deletedAt: true } }
        }
    });

    if (!session) return false;               // revoked sessions are deleted outright
    if (session.userId !== userId) return false;
    if (session.revoked) return false;
    if (session.user?.deletedAt) return false;
    const isLive = new Date() <= session.expiresAt;

    if (isLive) {
        cacheLiveSession(sessionId, session.userId, session.expiresAt);
    }

    return isLive;
};

export const revokeSession = async (sessionId, userId) => {
    // Ensure ownership if userId provided
    const where = userId ? { id: sessionId, userId } : { id: sessionId };
    await prisma.session.deleteMany({ where }); // deleteMany works safe
    const redis = getRedisClient();
    if (redis && sessionId) {
        await redis.del(sessionCacheKey(sessionId)).catch(() => {});
    }
};

/**
 * End the session behind a refresh token the caller is about to overwrite.
 *
 * A browser that signs in again while still holding a token replaces its cookie, which leaves
 * the old session unreachable but listed as active until it expires. Presenting the token is
 * the same proof logout accepts. Matching on user agent and address instead would sign out a
 * second machine that merely looks like this one.
 */
export const retireSessionByToken = async (refreshToken) => {
    if (!refreshToken) return;
    const hash = hashRefreshToken(refreshToken);
    const where = { OR: [{ tokenHash: hash }, { prevTokenHash: hash }] };
    const found = await prisma.session.findMany({ where, select: { id: true, userId: true } });
    for (const session of found) {
        await revokeSession(session.id);
    }
};

/**
 * End several of one user's sessions in a single request.
 * @returns {Promise<number>} How many were ended.
 */
export const revokeSessions = async (sessionIds, userId) => {
    const owned = await prisma.session.findMany({
        where: { id: { in: sessionIds }, userId },
        select: { id: true }
    });
    if (owned.length === 0) return 0;

    const ids = owned.map((session) => session.id);
    const { count } = await prisma.session.deleteMany({ where: { id: { in: ids }, userId } });
    const redis = getRedisClient();
    if (redis) {
        await Promise.all(ids.map((id) => redis.del(sessionCacheKey(id)).catch(() => {})));
    }
    return count;
};

export const getUserSessions = async (userId) => {
    return await prisma.session.findMany({
        where: { userId, revoked: false, expiresAt: { gt: new Date() } },
        orderBy: { lastUsedAt: 'desc' },
        select: {
            id: true,
            userAgent: true,
            ipAddress: true,
            lastUsedAt: true,

            createdAt: true,
            expiresAt: true,
            location: true
        }
    });
};
