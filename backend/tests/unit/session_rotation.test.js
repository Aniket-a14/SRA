import { describe, it, expect, jest, beforeEach } from '@jest/globals';

/**
 * Rotation across several refreshes, against a stateful fake of the Session table.
 *
 * The single-step mocks elsewhere cannot see this: each rotation must retire the token that
 * was just presented, which depends on what validateSession hands to rotateSession.
 */

let row;

const matches = (where) => row && (
    (where.tokenHash && row.tokenHash === where.tokenHash)
    || (where.prevTokenHash && row.prevTokenHash === where.prevTokenHash)
);

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        session: {
            create: jest.fn(async ({ data }) => {
                row = { id: 'sid', revoked: false, successorConfirmed: true, prevTokenHash: null, ...data };
                return { ...row };
            }),
            findUnique: jest.fn(async ({ where }) => (matches(where) ? { ...row, user: { deletedAt: null } } : null)),
            update: jest.fn(async ({ where, data }) => {
                // Like Prisma: a where that no longer matches the row is P2025, not a write.
                if (!row || row.id !== where.id || (where.tokenHash && row.tokenHash !== where.tokenHash)) {
                    throw Object.assign(new Error('Record to update not found.'), { code: 'P2025' });
                }
                Object.assign(row, data);
                return { ...row };
            }),
            deleteMany: jest.fn()
        }
    }
}));

jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));

const { createSession, validateSession, rotateSession } = await import('../../src/services/auth/sessionService.js');

/** What the browser holds after refreshing with `token`: a new token, the same one, or nothing. */
const refresh = async (token) => {
    const session = await validateSession(token);
    if (!session) return null;
    return (await rotateSession(session, 'ua', null)) ?? token;
};

/** Pretend the last rotation happened long enough ago that its response counts as lost. */
const age = () => {
    row.lastUsedAt = new Date(Date.now() - 5 * 60 * 1000);
};

const chain = async (length) => {
    const { refreshToken } = await createSession('u1', 'ua', null);
    const tokens = [refreshToken];
    for (let i = 0; i < length; i += 1) tokens.push(await refresh(tokens[i]));
    return tokens;
};

beforeEach(() => {
    row = null;
});

describe('refresh token rotation', () => {
    it('stops accepting the first token once later ones have been used', async () => {
        const tokens = await chain(3);

        expect(await validateSession(tokens[0])).toBeNull();
        expect(await validateSession(tokens[1])).toBeNull();
        // The rightful holder is not disturbed by the rejected attempts.
        expect(await refresh(tokens[3])).toEqual(expect.any(String));
    });

    it('still accepts the previous token while its replacement may not have arrived', async () => {
        const tokens = await chain(2);

        // tokens[2] was issued but never presented: the client may still hold tokens[1].
        expect(await refresh(tokens[1])).toEqual(expect.any(String));
    });

    it('lets only one of two simultaneous refreshes rotate, and keeps both tabs signed in', async () => {
        const [first] = await chain(0);

        // Two tabs present the same cookie at once: both validate before either rotates.
        const a = await validateSession(first);
        const b = await validateSession(first);
        const winner = await rotateSession(a, 'ua', null);
        const loser = await rotateSession(b, 'ua', null);

        expect(winner).toEqual(expect.any(String));
        // The loser writes nothing, so it cannot overwrite the winner's token with one the
        // browser may never receive; its own cookie stays as it was.
        expect(loser).toBeNull();

        // Whichever response the browser applies last, the cookie it ends up with still works.
        expect(await validateSession(first)).not.toBeNull();
        expect(await refresh(winner)).toEqual(expect.any(String));
    });

    it('keeps the delivered token usable across two lost responses in a row', async () => {
        const [first] = await chain(0);

        await refresh(first); // response lost
        age();
        await refresh(first); // response lost again
        age();
        expect(await refresh(first)).toEqual(expect.any(String));
    });

    it('does not let a predecessor refresh replace a token whose response is still in flight', async () => {
        const [first] = await chain(0);

        // Tab A rotates; before its Set-Cookie lands, tab B refreshes with the old cookie.
        const a = await rotateSession(await validateSession(first), 'ua', null);
        const b = await validateSession(first);
        expect(b).not.toBeNull();
        expect(await rotateSession(b, 'ua', null)).toBeNull();

        // Whichever response the browser applies last, its cookie still works. The predecessor is
        // checked first, and it is kept as it is (no new token): once the current token is used the
        // predecessor is retired by design, so the order of these two lines matters.
        expect(await refresh(first)).toBe(first);
        expect(await validateSession(a)).not.toBeNull();
    });

    it('retires the predecessor once the current token has been used', async () => {
        const [first] = await chain(0);
        const a = await rotateSession(await validateSession(first), 'ua', null);

        expect(await validateSession(a)).not.toBeNull();
        expect(await validateSession(first)).toBeNull();
    });

    it('rotates from the predecessor once the current token\'s response counts as lost', async () => {
        const [first] = await chain(0);
        const lost = await refresh(first);
        age();

        const next = await refresh(first);
        expect(next).not.toBe(first);
        expect(next).not.toBe(lost);
        expect(await validateSession(next)).not.toBeNull();
    });
});
