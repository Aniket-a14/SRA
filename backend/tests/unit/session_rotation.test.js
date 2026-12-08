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
            update: jest.fn(async ({ data }) => {
                Object.assign(row, data);
                return { ...row };
            }),
            deleteMany: jest.fn()
        }
    }
}));

jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));

const { createSession, validateSession, rotateSession } = await import('../../src/services/auth/sessionService.js');

const refresh = async (token) => {
    const session = await validateSession(token);
    return session ? rotateSession(session, 'ua', null) : null;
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

    it('keeps the delivered token usable across two lost responses in a row', async () => {
        const [first] = await chain(0);

        await refresh(first); // response lost
        await refresh(first); // response lost again
        expect(await refresh(first)).toEqual(expect.any(String));
    });
});
