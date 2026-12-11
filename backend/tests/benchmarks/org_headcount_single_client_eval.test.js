import { jest, it, expect } from '@jest/globals';
import { createFakeOrgDb } from '../setup/fakeOrgDb.js';

/**
 * Replays orgHeadcount over 40 generated organizations, of 0 to 60 members and invites with a mix
 * of roles and of open, accepted, revoked and expired invites, on a transaction client that
 * behaves like one pg client and rejects a query sent while another is still running (Linear
 * ANI-8). The pass threshold is no rejected query, and seat and viewer counts that match a count
 * taken straight from the rows for every organization.
 */
const db = createFakeOrgDb();
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: db.prisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));

const { orgHeadcount } = await import('../../src/services/orgService.js');
const { ORG_VIEWER_ROLE } = await import('../../src/services/planService.js');

const ROLES = ['OWNER', 'ADMIN', 'MEMBER', ORG_VIEWER_ROLE];
const DAY = 24 * 60 * 60 * 1000;

/** A small deterministic generator, so every run replays the same organizations. */
function generator(seed) {
    let state = seed;
    return (n) => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return state % n;
    };
}

/** Wraps a Prisma-shaped client so that overlapping queries fail, as on a single pg client. */
function singleClient(client) {
    let busy = false;
    let overlaps = 0;
    const wrap = (fn) => async (...args) => {
        if (busy) {
            overlaps += 1;
            throw new Error('client.query() called while the client is already executing a query');
        }
        busy = true;
        try {
            await new Promise((resolve) => setImmediate(resolve));
            return await fn(...args);
        } finally {
            busy = false;
        }
    };
    const tx = {};
    for (const table of ['organizationMember', 'organizationInvite']) {
        tx[table] = Object.fromEntries(Object.entries(client[table]).map(([name, fn]) => [name, wrap(fn)]));
    }
    return { tx, overlaps: () => overlaps };
}

it('counts every generated organization correctly, one query at a time', async () => {
    db.reset();
    const random = generator(20261211);
    const now = Date.now();
    const expected = new Map();

    for (let org = 0; org < 40; org += 1) {
        const organizationId = `org-${org}`;
        let people = 0;
        let viewers = 0;
        for (let i = random(31); i > 0; i -= 1) {
            const role = ROLES[random(ROLES.length)];
            db.seed('organizationMember', { organizationId, userId: `${organizationId}-user-${i}`, role });
            if (role === ORG_VIEWER_ROLE) viewers += 1; else people += 1;
        }
        for (let i = random(31); i > 0; i -= 1) {
            const role = ROLES[1 + random(ROLES.length - 1)];
            const state = random(4);
            db.seed('organizationInvite', {
                organizationId,
                role,
                acceptedAt: state === 1 ? new Date(now - DAY) : null,
                revokedAt: state === 2 ? new Date(now - DAY) : null,
                expiresAt: new Date(now + (state === 3 ? -DAY : 7 * DAY))
            });
            if (state === 0) {
                if (role === ORG_VIEWER_ROLE) viewers += 1; else people += 1;
            }
        }
        expected.set(organizationId, { people, viewers });
    }

    let mismatches = 0;
    let overlaps = 0;
    for (const [organizationId, want] of expected) {
        const client = singleClient(db.prisma);
        const got = await orgHeadcount(client.tx, organizationId);
        overlaps += client.overlaps();
        if (got.people !== want.people || got.viewers !== want.viewers) mismatches += 1;
    }

    expect(overlaps).toBe(0);
    expect(mismatches).toBe(0);
});
