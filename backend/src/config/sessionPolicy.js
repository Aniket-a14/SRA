const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Sliding refresh session window in milliseconds (default 30 days).
 */
export function getSessionTtlMs() {
    const days = Math.max(1, Number(process.env.SESSION_TTL_DAYS) || 30);
    return days * DAY_MS;
}

/**
 * Hard lifetime cap for a rotating session in milliseconds (default 90 days).
 */
export function getSessionMaxAgeMs() {
    const ttlMs = getSessionTtlMs();
    const maxDays = Math.max(1, Number(process.env.SESSION_MAX_AGE_DAYS) || 90);
    return Math.max(ttlMs, maxDays * DAY_MS);
}

/**
 * Computes the next sliding `expiresAt` on refresh rotation, clamped at the
 * session's `absoluteExpiresAt` (or `createdAt + maxAgeMs` for legacy rows).
 */
export function computeSlidingSessionExpiry(session, now = new Date()) {
    const nowMs = now.getTime();
    const ttlMs = getSessionTtlMs();
    const maxAgeMs = getSessionMaxAgeMs();
    const desiredMs = nowMs + ttlMs;

    if (session?.absoluteExpiresAt) {
        const ceilingMs = new Date(session.absoluteExpiresAt).getTime();
        return new Date(Math.min(desiredMs, ceilingMs));
    }
    if (session?.createdAt) {
        const ceilingMs = new Date(session.createdAt).getTime() + maxAgeMs;
        return new Date(Math.min(desiredMs, ceilingMs));
    }
    return new Date(desiredMs);
}
