import { describe, it, expect, jest, beforeEach } from '@jest/globals';

/**
 * "Active sessions" filled up with rows nobody could still be using: expired ones were never
 * removed or filtered, and signing in again left the browser's previous session behind.
 * Run against a stateful fake of the Session table.
 */

let rows = [];
let nextId = 0;
const cacheDeleted = [];

const fieldMatches = (value, condition) => {
    if (condition === undefined) return true;
    if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
        if ('in' in condition) return condition.in.includes(value);
        if ('lt' in condition) return value < condition.lt;
        if ('gt' in condition) return value > condition.gt;
    }
    return value === condition;
};

const matches = (row, where = {}) => Object.entries(where).every(([key, condition]) => (
    key === 'OR'
        ? condition.some((alternative) => matches(row, alternative))
        : fieldMatches(row[key], condition)
));

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        session: {
            create: jest.fn(async ({ data }) => {
                nextId += 1;
                const row = {
                    id: `s${nextId}`,
                    revoked: false,
                    successorConfirmed: true,
                    prevTokenHash: null,
                    createdAt: new Date(),
                    lastUsedAt: new Date(),
                    ...data
                };
                rows.push(row);
                return { ...row };
            }),
            findMany: jest.fn(async ({ where }) => rows.filter((row) => matches(row, where)).map((row) => ({ ...row }))),
            deleteMany: jest.fn(async ({ where }) => {
                const before = rows.length;
                rows = rows.filter((row) => !matches(row, where));
                return { count: before - rows.length };
            })
        }
    }
}));

jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: () => ({
        set: jest.fn(async () => 'OK'),
        del: jest.fn(async (key) => { cacheDeleted.push(key); return 1; })
    })
}));

const {
    createSession,
    getUserSessions,
    retireSessionByToken,
    revokeSessions,
    hashRefreshToken
} = await import('../../src/services/auth/sessionService.js');

const DAY = 24 * 60 * 60 * 1000;
const ids = () => rows.map((row) => row.id);

beforeEach(() => {
    rows = [];
    nextId = 0;
    cacheDeleted.length = 0;
});

describe('session list', () => {
    it('leaves out expired and revoked sessions', async () => {
        await createSession('u1', 'ua', null);
        await createSession('u1', 'ua', null);
        await createSession('u1', 'ua', null);
        rows[1].revoked = true;
        rows[2].expiresAt = new Date(Date.now() - DAY);

        const listed = await getUserSessions('u1');

        expect(listed.map((session) => session.id)).toEqual(['s1']);
    });

    it('removes this account\'s expired rows at the next sign-in, and nobody else\'s', async () => {
        await createSession('u1', 'ua', null);
        await createSession('u2', 'ua', null);
        rows.forEach((row) => { row.expiresAt = new Date(Date.now() - DAY); });

        await createSession('u1', 'ua', null);

        expect(ids()).toEqual(['s2', 's3']);
    });

    it('does not sign other devices out just because they look the same', async () => {
        await createSession('u1', 'Chrome on Windows', '203.0.113.5');
        await createSession('u1', 'Chrome on Windows', '203.0.113.5');

        expect(await getUserSessions('u1')).toHaveLength(2);
    });
});

describe('signing in again in the same browser', () => {
    it('retires the session behind the token the browser still holds', async () => {
        const first = await createSession('u1', 'ua', null);
        await createSession('u1', 'other', null);

        await retireSessionByToken(first.refreshToken);

        expect(ids()).toEqual(['s2']);
        expect(cacheDeleted).toEqual([`sess:live:${first.sessionId}`]);
    });

    it('also recognizes the token from just before a rotation', async () => {
        await createSession('u1', 'ua', null);
        rows[0].prevTokenHash = hashRefreshToken('superseded');

        await retireSessionByToken('superseded');

        expect(rows).toHaveLength(0);
    });

    it('ignores a missing or unknown token', async () => {
        await createSession('u1', 'ua', null);

        await retireSessionByToken(undefined);
        await retireSessionByToken('never-issued');

        expect(rows).toHaveLength(1);
        expect(cacheDeleted).toEqual([]);
    });
});

describe('signing out several sessions at once', () => {
    it('only touches sessions belonging to the caller', async () => {
        await createSession('u1', 'ua', null);
        await createSession('u1', 'ua', null);
        await createSession('u2', 'ua', null);

        const count = await revokeSessions(['s1', 's3'], 'u1');

        expect(count).toBe(1);
        expect(ids()).toEqual(['s2', 's3']);
        expect(cacheDeleted).toEqual(['sess:live:s1']);
    });
});
