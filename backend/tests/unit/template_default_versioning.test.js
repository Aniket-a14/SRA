import { jest, describe, it, expect, beforeEach } from '@jest/globals';

/**
 * Publishing a new version of the default template must leave exactly one default: the new
 * version takes the flag and the version it replaces gives it up.
 */

const tx = {
    documentTemplate: {
        updateMany: jest.fn(async () => ({ count: 1 })),
        findFirst: jest.fn(async () => ({ version: 1 })),
        create: jest.fn(async ({ data }) => ({ id: 'tpl-v2', createdAt: new Date(), updatedAt: new Date(), ...data })),
        update: jest.fn(async ({ where, data }) => ({ id: where.id, ...data }))
    }
};
const existing = {
    id: 'tpl-v1',
    slug: 'house-style',
    name: 'House style',
    description: null,
    category: 'SRS',
    scope: 'PERSONAL',
    organizationId: null,
    teamId: null,
    ownerUserId: 'u1',
    version: 1,
    specJson: { id: 'house-style', name: 'House style' },
    exportProfileJson: null,
    isDefault: true
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        documentTemplate: { findUnique: jest.fn(async () => ({ ...existing })) },
        $transaction: jest.fn(async (fn) => fn(tx))
    }
}));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    assertOrgAccess: jest.fn(),
    assertOrgCapability: jest.fn(),
    assertTeamAccess: jest.fn(),
    organizationAccessWhere: jest.fn(() => ({})),
    teamAccessWhere: jest.fn(() => ({}))
}));

const { updateTemplate } = await import('../../src/services/templateService.js');

beforeEach(() => jest.clearAllMocks());

describe('updateTemplate on the default template', () => {
    it('moves the default flag to the new version instead of copying it', async () => {
        await updateTemplate('u1', 'tpl-v1', { publishNewVersion: true });

        expect(tx.documentTemplate.create.mock.calls[0][0].data.isDefault).toBe(true);
        expect(tx.documentTemplate.update).toHaveBeenCalledWith({
            where: { id: 'tpl-v1' },
            data: { isDefault: false }
        });
    });

    it('relies on the scope-wide reset when the patch sets the default itself', async () => {
        await updateTemplate('u1', 'tpl-v1', { publishNewVersion: true, isDefault: true });

        expect(tx.documentTemplate.updateMany).toHaveBeenCalledTimes(1);
        expect(tx.documentTemplate.update).not.toHaveBeenCalled();
        expect(tx.documentTemplate.create.mock.calls[0][0].data.isDefault).toBe(true);
    });
});
