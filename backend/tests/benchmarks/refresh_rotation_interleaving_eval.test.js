import { jest, expect, it } from '@jest/globals';

/**
 * Two tabs refresh one session with the same cookie. Every interleaving of their steps is
 * replayed against a stateful fake of the Session table: each tab validates, rotates, and its
 * response sets the cookie, with the two responses applied in either order. The pass threshold
 * is that in every interleaving the cookie the browser ends up with still refreshes, and that
 * no refresh ever revokes the session.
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
                if (!row || row.id !== where.id || (where.tokenHash && row.tokenHash !== where.tokenHash)) {
                    throw Object.assign(new Error('Record to update not found.'), { code: 'P2025' });
                }
                Object.assign(row, data);
                return { ...row };
            }),
            deleteMany: jest.fn(async () => {
                row = { ...row, revoked: true };
                return { count: 1 };
            })
        }
    }
}));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));

const { createSession, validateSession, rotateSession } = await import('../../src/services/auth/sessionService.js');

/** Every ordering of A's and B's steps that keeps each tab's own steps in order. */
function interleavings(a, b) {
    if (a.length === 0) return [b];
    if (b.length === 0) return [a];
    return [
        ...interleavings(a.slice(1), b).map((rest) => [a[0], ...rest]),
        ...interleavings(a, b.slice(1)).map((rest) => [b[0], ...rest])
    ];
}

const steps = (tab) => [`${tab}:validate`, `${tab}:rotate`, `${tab}:respond`];
const orders = interleavings(steps('A'), steps('B'));

it.each(orders.map((order) => [order.join(' > '), order]))('%s: the final cookie still refreshes', async (_name, order) => {
    const { refreshToken } = await createSession('u1', 'ua', null);
    let cookie = refreshToken;
    const tab = { A: {}, B: {} };

    for (const step of order) {
        const [name, action] = step.split(':');
        const t = tab[name];
        if (action === 'validate') {
            t.sent = cookie;
            t.session = await validateSession(cookie);
        } else if (action === 'rotate') {
            t.issued = t.session ? await rotateSession(t.session, 'ua', null) : null;
        } else if (t.issued) {
            cookie = t.issued;
        }
    }

    expect(row.revoked).toBe(false);
    const next = await validateSession(cookie);
    expect(next).not.toBeNull();
    expect(next.revoked).toBe(false);
});

it('covers every interleaving of two three-step refreshes', () => {
    expect(orders).toHaveLength(20);
});
