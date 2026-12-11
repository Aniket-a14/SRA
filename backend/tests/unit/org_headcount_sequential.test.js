/**
 * orgHeadcount runs inside interactive transactions, on one pg client. Its counts must run one
 * after the other: pg logs "Calling client.query() when the client is already executing a query
 * is deprecated" for overlapping queries on one client, and pg 9 removes that (Linear ANI-8).
 */
import { jest, describe, it, expect } from '@jest/globals';
import { createFakeOrgDb } from '../setup/fakeOrgDb.js';

// Same module setup as the other org tests; orgHeadcount itself only uses the client passed in.
const db = createFakeOrgDb();
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: db.prisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));

const { orgHeadcount } = await import('../../src/services/orgService.js');

/** A transaction client that records how many queries were in flight at once. */
function singleClientTx(counts) {
    let inFlight = 0;
    let maxInFlight = 0;
    const queries = [];
    const count = (table) => async ({ where }) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        queries.push({ table, where });
        await new Promise((resolve) => setImmediate(resolve));
        inFlight -= 1;
        const key = `${table}:${where.role ? 'viewer' : 'all'}`;
        return counts[key];
    };
    return {
        tx: {
            organizationMember: { count: count('member') },
            organizationInvite: { count: count('invite') }
        },
        maxInFlight: () => maxInFlight,
        queries
    };
}

describe('orgHeadcount', () => {
    it('never runs two queries at once on the transaction client', async () => {
        const fake = singleClientTx({ 'member:viewer': 0, 'member:all': 0, 'invite:viewer': 0, 'invite:all': 0 });
        await orgHeadcount(fake.tx, 'org-1');
        expect(fake.queries).toHaveLength(4);
        expect(fake.maxInFlight()).toBe(1);
    });

    it('still counts seats and viewers the same way', async () => {
        const fake = singleClientTx({ 'member:viewer': 2, 'member:all': 7, 'invite:viewer': 1, 'invite:all': 3 });
        // 5 non-viewer members + 2 non-viewer open invites use seats; 2 viewers + 1 viewer invite are viewers.
        await expect(orgHeadcount(fake.tx, 'org-1')).resolves.toEqual({ people: 7, viewers: 3 });
        for (const { where } of fake.queries) expect(where.organizationId).toBe('org-1');
        const inviteFilters = fake.queries.filter((q) => q.table === 'invite').map((q) => q.where);
        for (const where of inviteFilters) {
            expect(where).toMatchObject({ acceptedAt: null, revokedAt: null, expiresAt: { gt: expect.any(Date) } });
        }
    });
});
