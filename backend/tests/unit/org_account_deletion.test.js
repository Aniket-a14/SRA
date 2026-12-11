import { jest, describe, it, expect, beforeEach } from '@jest/globals';

/**
 * Erasing one person must not erase an organization. The real-database behaviour (foreign
 * keys, relation filters) is covered by org_account_deletion_db.test.js; these pin the
 * decisions that need no database.
 */

const findOwnedOrgs = jest.fn();
const userUpdate = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        user: { findUnique: jest.fn(async () => ({ id: 'u-1', deletedAt: null })), update: userUpdate },
        organization: { findMany: findOwnedOrgs },
        session: { findMany: jest.fn(async () => []), deleteMany: jest.fn() },
        $transaction: jest.fn(async (arg) => (typeof arg === 'function' ? arg({}) : Promise.all(arg)))
    }
}));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: jest.fn(() => null) }));
jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    REDACTED_PATHS: []
}));

const { requestAccountDeletion, pickOrgSuccessor } = await import('../../src/services/auth/accountDeletionService.js');

beforeEach(() => jest.clearAllMocks());

describe('requestAccountDeletion by an organization owner', () => {
    it('is refused with a 409 while the organization has other members', async () => {
        findOwnedOrgs.mockResolvedValue([{ id: 'org-1', name: 'Acme' }]);

        await expect(requestAccountDeletion('u-1')).rejects.toMatchObject({
            statusCode: 409,
            code: 'ORG_OWNERSHIP_TRANSFER_REQUIRED',
            message: expect.stringContaining('Acme')
        });
        expect(userUpdate).not.toHaveBeenCalled();
        expect(findOwnedOrgs.mock.calls[0][0].where).toEqual({
            ownerId: 'u-1',
            members: { some: { userId: { not: 'u-1' } } }
        });
    });

    it('proceeds when they are the only member', async () => {
        findOwnedOrgs.mockResolvedValue([]);

        await expect(requestAccountDeletion('u-1')).resolves.toMatchObject({ graceDays: 30 });
    });
});

describe('who inherits an organization purged anyway', () => {
    const member = (userId, role, deletedAt = null) => ({ id: `m-${userId}`, userId, role, user: { deletedAt } });

    it('prefers an ADMIN over an older member', () => {
        expect(pickOrgSuccessor([member('a', 'MEMBER'), member('b', 'ADMIN')]).userId).toBe('b');
    });

    it('prefers anyone who can create documents over an AUDITOR', () => {
        expect(pickOrgSuccessor([member('a', 'AUDITOR'), member('b', 'MEMBER')]).userId).toBe('b');
    });

    it('skips accounts that are themselves awaiting deletion', () => {
        expect(pickOrgSuccessor([member('a', 'ADMIN', new Date()), member('b', 'AUDITOR')]).userId).toBe('b');
    });

    it('still picks someone when every other member is awaiting deletion', () => {
        expect(pickOrgSuccessor([member('a', 'MEMBER', new Date())]).userId).toBe('a');
    });

    it('prefers a member who holds no open trial, so the new owner does not end up with two', () => {
        const holders = new Set(['a']);
        expect(pickOrgSuccessor([member('a', 'ADMIN'), member('b', 'MEMBER')], holders).userId).toBe('b');
    });

    it('still hands the organization over when every member already holds a trial', () => {
        const holders = new Set(['a', 'b']);
        expect(pickOrgSuccessor([member('a', 'ADMIN'), member('b', 'MEMBER')], holders).userId).toBe('a');
    });

    it('keeps role order among members who hold no trial, and ranks a deleted account last', () => {
        expect(pickOrgSuccessor([member('a', 'MEMBER'), member('b', 'ADMIN')], new Set()).userId).toBe('b');
        expect(pickOrgSuccessor([member('a', 'ADMIN', new Date()), member('b', 'MEMBER')], new Set(['b'])).userId).toBe('b');
    });

    it('returns nothing for a sole-member organization', () => {
        expect(pickOrgSuccessor([])).toBeNull();
    });
});
