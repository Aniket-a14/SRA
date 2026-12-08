import { jest, describe, it, expect } from '@jest/globals';

const auditOrgAction = jest.fn();
const saveOrgProviderKey = jest.fn(async () => ({ provider: 'GEMINI', maskedKey: '****' }));
const deleteOrgProviderKey = jest.fn();

const providerKeys = await import('../../src/services/providers/providerKeyService.js');
const auditLogger = await import('../../src/middleware/auditLogger.js');
const ownership = await import('../../src/utils/ownership.js');

jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    ...providerKeys, saveOrgProviderKey, deleteOrgProviderKey
}));
jest.unstable_mockModule('../../src/middleware/auditLogger.js', () => ({ ...auditLogger, auditOrgAction }));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    ...ownership, assertOrgCapability: async () => ({ organization: { id: 'org-1' } })
}));
jest.unstable_mockModule('../../src/services/providers/modelDiscovery.js', () => ({
    discoverModels: async () => ({ models: [] }),
    ModelDiscoveryError: class extends Error {}
}));

const { putOrgKey, deleteOrgKey } = await import('../../src/controllers/orgController.js');

const respond = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });
const req = (extra) => ({ user: { userId: 'u1' }, params: { id: 'org-1' }, body: {}, ...extra });

describe('organization provider keys are audited', () => {
    it('records who saved a key, and nothing of the key itself', async () => {
        const next = jest.fn();
        await putOrgKey(req({ body: { provider: 'GEMINI', apiKey: 'secret-key-value' } }), respond(), next);
        expect(next).not.toHaveBeenCalled();
        expect(auditOrgAction).toHaveBeenCalledWith('u1', 'org-1', 'ORG_PROVIDER_KEY_SAVED', { provider: 'GEMINI' });
        expect(JSON.stringify(auditOrgAction.mock.calls)).not.toContain('secret-key-value');
    });

    it('records a deletion', async () => {
        await deleteOrgKey(req({ params: { id: 'org-1', provider: 'GEMINI' } }), respond(), jest.fn());
        expect(auditOrgAction).toHaveBeenCalledWith('u1', 'org-1', 'ORG_PROVIDER_KEY_DELETED', { provider: 'GEMINI' });
    });

    it('records nothing when the save fails', async () => {
        saveOrgProviderKey.mockRejectedValueOnce(new Error('db down'));
        await putOrgKey(req({ body: { provider: 'GEMINI', apiKey: 'k' } }), respond(), jest.fn());
        expect(auditOrgAction).not.toHaveBeenCalled();
    });
});
