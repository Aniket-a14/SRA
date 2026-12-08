import { jest, describe, it, expect, beforeEach } from '@jest/globals';

/**
 * The organization's provider key is the organization's money. Resolving it needs a live
 * membership check at the moment of use, because the organizationId that reaches the
 * resolver is stored on analyses and outlives both project shares and memberships.
 */

const ORG = 'org-1';

// A tiny in-memory world rather than call-order mocks, so the assertions are about who gets
// which key and not about how many queries it took to decide.
const world = { members: {}, policies: {}, userKeys: {}, orgKeys: {} };

const key = (owner, provider, extra = {}) => ({
    provider,
    encryptedKey: `ENC(${owner}-${provider})`,
    maskedKey: '****',
    isActive: true,
    availableModels: null,
    ...extra
});

const orgRow = (userId) => ({
    id: ORG,
    ownerId: 'owner',
    policies: world.policies,
    members: world.members[userId] ? [{ id: `m-${userId}`, userId, role: world.members[userId] }] : []
});

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        organization: {
            findFirst: jest.fn(async ({ include }) => orgRow(include.members.where.userId)),
            findUnique: jest.fn(async () => ({ id: ORG, policies: world.policies }))
        },
        userProviderKey: {
            findUnique: jest.fn(async ({ where }) => world.userKeys[`${where.userId_provider.userId}:${where.userId_provider.provider}`] || null),
            findMany: jest.fn(async ({ where }) => Object.entries(world.userKeys)
                .filter(([k]) => k.startsWith(`${where.userId}:`))
                .map(([, v]) => v))
        },
        orgProviderKey: {
            findUnique: jest.fn(async ({ where }) => world.orgKeys[where.organizationId_provider.provider] || null),
            findMany: jest.fn(async () => Object.values(world.orgKeys))
        }
    }
}));
jest.unstable_mockModule('../../src/utils/dataEncryption.js', () => ({
    encryptData: jest.fn((v) => `ENC(${v})`),
    decryptData: jest.fn((v) => v.replace(/^ENC\(/, '').replace(/\)$/, '')),
    maskSensitiveData: jest.fn(() => '****')
}));
jest.unstable_mockModule('../../src/services/providers/modelQuotaService.js', () => ({
    isModelExhausted: jest.fn(async () => false)
}));

const { resolveProviderKey, listProviderKeys } = await import('../../src/services/providers/providerKeyService.js');
const { selectNextFallbackModel } = await import('../../src/services/providers/modelFallbackService.js');

const resolve = (userId) => resolveProviderKey(userId, 'OPENAI', 'gpt-x', { organizationId: ORG });

beforeEach(() => {
    world.members = { owner: 'OWNER', member: 'MEMBER', auditor: 'AUDITOR', approver: 'APPROVER' };
    world.policies = { requireOrgProviderKeys: false };
    world.userKeys = {};
    world.orgKeys = { OPENAI: key('org', 'OPENAI') };
});

describe('the organization key is gated on current membership', () => {
    it.each([
        ['an outsider holding only a project share', 'outsider'],
        ['a member who has since been removed', 'removed'],
        ['an AUDITOR, who may not create documents', 'auditor']
    ])('refuses %s', async (_label, userId) => {
        await expect(resolve(userId)).rejects.toMatchObject({ statusCode: 400 });
    });

    it.each(['member', 'approver', 'owner'])('serves it to %s', async (userId) => {
        await expect(resolve(userId)).resolves.toMatchObject({ apiKey: 'org-OPENAI' });
    });

    it('still prefers a personal key when the organization does not require its own', async () => {
        world.userKeys['member:OPENAI'] = key('member', 'OPENAI');
        await expect(resolve('member')).resolves.toMatchObject({ apiKey: 'member-OPENAI' });
    });

    it('leaves an outsider on their own key', async () => {
        world.userKeys['outsider:OPENAI'] = key('outsider', 'OPENAI');
        await expect(resolve('outsider')).resolves.toMatchObject({ apiKey: 'outsider-OPENAI' });
    });
});

describe('policies.requireOrgProviderKeys', () => {
    beforeEach(() => {
        world.policies = { requireOrgProviderKeys: true };
        world.userKeys['member:OPENAI'] = key('member', 'OPENAI');
        world.userKeys['outsider:OPENAI'] = key('outsider', 'OPENAI');
    });

    it('uses the organization key even when the member has a personal one', async () => {
        await expect(resolve('member')).resolves.toMatchObject({ apiKey: 'org-OPENAI' });
    });

    it('fails with a clear 400 when the organization has no key for the provider', async () => {
        world.orgKeys = {};
        await expect(resolve('member')).rejects.toMatchObject({
            statusCode: 400,
            message: expect.stringMatching(/organization requires.*OPENAI/i)
        });
    });

    it('does not fall back to a personal key for someone who may not use the organization key', async () => {
        await expect(resolve('outsider')).rejects.toMatchObject({ statusCode: 403 });
    });

    it('does not affect work outside the organization', async () => {
        await expect(resolveProviderKey('member', 'OPENAI', 'gpt-x'))
            .resolves.toMatchObject({ apiKey: 'member-OPENAI' });
    });
});

describe('listProviderKeys in an organization context', () => {
    beforeEach(() => {
        world.orgKeys = { OPENAI: key('org', 'OPENAI'), CLAUDE: key('org', 'CLAUDE') };
        world.userKeys['member:OPENAI'] = key('member', 'OPENAI');
        world.userKeys['outsider:OPENAI'] = key('outsider', 'OPENAI');
    });
    const labels = async (userId) => (await listProviderKeys(userId, { organizationId: ORG }))
        .map((k) => k.encryptedKey || k.provider).sort();

    it('fills the providers a member has no key for', async () => {
        expect(await labels('member')).toEqual(['ENC(member-OPENAI)', 'ENC(org-CLAUDE)']);
    });

    it('shows an outsider only their own', async () => {
        expect(await labels('outsider')).toEqual(['ENC(outsider-OPENAI)']);
    });

    it('shows only organization keys when the policy requires them', async () => {
        world.policies = { requireOrgProviderKeys: true };
        expect(await labels('member')).toEqual(['ENC(org-CLAUDE)', 'ENC(org-OPENAI)']);
        expect(await labels('outsider')).toEqual([]);
    });
});

describe('model fallback in an organization context', () => {
    const chain = [{ modelProvider: 'OPENAI', modelName: 'gpt-backup' }];
    const base = { allowModelFallback: true, modelProvider: 'GEMINI', modelName: 'g-1' };

    it('can fall back onto an organization key', async () => {
        await expect(selectNextFallbackModel('member', { ...base, fallbackModels: chain, organizationId: ORG }))
            .resolves.toMatchObject({ apiKey: 'org-OPENAI' });
    });

    it('reads the organization off the candidate list, which is all BaseAgent passes along', async () => {
        const fallbackModels = chain.map((c) => ({ ...c, organizationId: ORG }));
        await expect(selectNextFallbackModel('member', { ...base, fallbackModels }))
            .resolves.toMatchObject({ apiKey: 'org-OPENAI' });
    });

    it('never switches to a personal key when the organization requires its own', async () => {
        world.policies = { requireOrgProviderKeys: true };
        world.orgKeys = {};
        world.userKeys['member:OPENAI'] = key('member', 'OPENAI');
        await expect(selectNextFallbackModel('member', { ...base, fallbackModels: chain, organizationId: ORG }))
            .resolves.toBeNull();
    });

    it('does not hand the organization key to an outsider', async () => {
        await expect(selectNextFallbackModel('outsider', { ...base, fallbackModels: chain, organizationId: ORG }))
            .resolves.toBeNull();
    });
});
