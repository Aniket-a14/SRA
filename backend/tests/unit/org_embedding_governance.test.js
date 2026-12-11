import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockOrgCreate = jest.fn();
const mockOwnedOrgs = jest.fn().mockResolvedValue([]);
const mockOrgUpdate = jest.fn();
const mockOrgFindFirst = jest.fn();
const mockAuditCreate = jest.fn();
const mockAssertOrgCapability = jest.fn();
const mockAuditOrgAction = jest.fn();
const mockDnsLookup = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $transaction: async (fn) => fn({
            organization: { create: mockOrgCreate, findMany: (...a) => mockOwnedOrgs(...a) }
        }),
        organization: {
            create: mockOrgCreate,
            update: mockOrgUpdate,
            findFirst: mockOrgFindFirst
        },
        auditLog: { create: mockAuditCreate },
        analysis: { count: jest.fn().mockResolvedValue(0) }
    }
}));

jest.unstable_mockModule('../../src/middleware/auditLogger.js', () => ({
    auditOrgAction: mockAuditOrgAction
}));

jest.unstable_mockModule('../../src/services/projectMemberService.js', () => ({
    publishProjectRoomSignal: jest.fn()
}));

jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    assertOrgAccess: jest.fn(),
    assertOrgCapability: mockAssertOrgCapability,
    assertTeamAccess: jest.fn(),
    computeOrgCapabilities: () => ({ canManagePolicies: true }),
    invalidateProjectMembersCaches: jest.fn(),
    invalidateTeamMembersCaches: jest.fn(),
    ORG_ROLE_RANK: {},
    organizationAccessWhere: jest.fn(),
    projectAccessWhere: jest.fn(),
    resolveOrgAccess: jest.fn()
}));

jest.unstable_mockModule('node:dns/promises', () => ({
    default: { lookup: mockDnsLookup }
}));

const { sanitizeOrgPolicies, createOrganization, updateOrganization } = await import('../../src/services/orgService.js');
const { provisionOrgTei } = await import('../../src/scripts/provision_org_tei.js');
const { callOpenAiCompatDriver } = await import('../../src/services/knowledge/embeddings/drivers.js');

describe('Org Embedding Governance, Sanitization, Ops Provisioning & Driver HTTP Wire', () => {
    const savedEnv = { ...process.env };

    beforeEach(() => {
        process.env = {
            ...savedEnv,
            ENCRYPTION_KEY: 'test-encryption-key-must-be-long-enough',
            ENCRYPTION_SALT: 'test-encryption-salt',
            ALLOW_INTERNAL_EMBEDDING_URLS: 'true', // Simulates Docker TEI while testing customer org guard isolation
            ALLOW_PRIVATE_NETWORK_TEI_URLS: 'false'
        };
        mockOrgCreate.mockReset();
        mockOrgUpdate.mockReset();
        mockOrgFindFirst.mockReset();
        mockAuditCreate.mockReset().mockResolvedValue({});
        mockAssertOrgCapability.mockReset();
        mockAuditOrgAction.mockReset().mockResolvedValue({});
        mockDnsLookup.mockReset().mockResolvedValue([{ address: '34.120.55.10', family: 4 }]);
    });

    afterEach(() => {
        process.env = savedEnv;
        jest.restoreAllMocks();
    });

    it('refuses to create a second organization while the first is on a free trial, and creates nothing', async () => {
        mockOwnedOrgs.mockResolvedValueOnce([{ id: 'o0', name: 'First', createdAt: new Date(), billing: null }]);
        await expect(createOrganization('u1', { name: 'Second' })).rejects.toMatchObject({ statusCode: 409, code: 'ORG_TRIAL_IN_USE' });
        expect(mockOrgCreate).not.toHaveBeenCalled();
    });

    it('defaults new organizations to PENDING_DEDICATED_TEI + lexical_only and strips secret tokens in sanitizeOrgPolicies', async () => {
        mockOrgCreate.mockImplementation(async ({ data }) => ({
            id: 'org-new',
            ...data,
            owner: { id: 'u1', name: 'A', email: 'a@b.com' },
            _count: { members: 1, teams: 0, projects: 0, templates: 0, suites: 0 }
        }));

        const created = await createOrganization('u1', { name: 'Acme Security' });
        expect(created.policies.embeddings).toEqual(expect.objectContaining({
            mode: 'lexical_only',
            provisioningStatus: 'PENDING_DEDICATED_TEI',
            hasPrivateTeiToken: false
        }));

        const sanitized = sanitizeOrgPolicies({
            defaultFormatId: 'iso29148',
            embeddings: {
                mode: 'zero_third_party_tei',
                provisioningStatus: 'ACTIVE',
                privateTeiUrl: 'https://tei.acme.com',
                encryptedTeiToken: 'ciphertext-must-never-leak',
                maskedTeiToken: 'tei-••••99',
                hasPrivateTeiToken: true
            }
        });
        expect(sanitized.embeddings.encryptedTeiToken).toBeUndefined();
        expect(sanitized.embeddings.hasPrivateTeiToken).toBe(true);
        expect(sanitized.embeddings.maskedTeiToken).toBe('tei-••••99');
    });

    it('blocks customer privateTeiUrl internal IPs even when ALLOW_INTERNAL_EMBEDDING_URLS=true, preserves ops fields across partial updates', async () => {
        mockAssertOrgCapability.mockResolvedValue({
            role: 'OWNER',
            organization: {
                id: 'org-1',
                policies: {
                    defaultFormatId: 'iso29148',
                    embeddings: {
                        mode: 'zero_third_party_tei',
                        provisioningStatus: 'ACTIVE',
                        opsManagedTeiUrl: 'http://ops-tei:80',
                        embeddingModel: 'bge-base-en-v1.5',
                        teiModelName: 'BAAI/bge-base-en-v1.5',
                        encryptedTeiToken: 'enc-old',
                        maskedTeiToken: 'tok-••••11',
                        hasPrivateTeiToken: true
                    }
                }
            }
        });

        await expect(updateOrganization('u1', 'acme', {
            policies: {
                embeddings: {
                    mode: 'zero_third_party_tei',
                    privateTeiUrl: 'http://127.0.0.1:8080'
                }
            }
        })).rejects.toThrow(/https:/i);

        mockOrgUpdate.mockImplementation(async ({ data }) => ({
            id: 'org-1',
            slug: 'acme',
            policies: data.policies,
            brandingJson: null
        }));

        const updated = await updateOrganization('u1', 'acme', {
            policies: {
                requireOrgProviderKeys: true
            }
        });

        // Partial policy save preserved defaultFormatId AND ops fields + encrypted token without leaking it
        const savedPolicies = mockOrgUpdate.mock.calls[0][0].data.policies;
        expect(savedPolicies.defaultFormatId).toBe('iso29148');
        expect(savedPolicies.embeddings.opsManagedTeiUrl).toBe('http://ops-tei:80');
        expect(savedPolicies.embeddings.embeddingModel).toBe('bge-base-en-v1.5');
        expect(savedPolicies.embeddings.encryptedTeiToken).toBe('enc-old');
        expect(updated.policies.embeddings.encryptedTeiToken).toBeUndefined();
        expect(updated.policies.embeddings.hasPrivateTeiToken).toBe(true);
    });

    it('saves "Your Gemini key" as active, keeps geminiModel across partial saves, and shows it back', async () => {
        mockAssertOrgCapability.mockResolvedValue({
            role: 'OWNER',
            organization: { id: 'org-1', policies: { embeddings: { mode: 'lexical_only', provisioningStatus: 'PENDING_DEDICATED_TEI' } } }
        });
        mockOrgUpdate.mockImplementation(async ({ data }) => ({ id: 'org-1', slug: 'acme', policies: data.policies, brandingJson: null }));

        const first = await updateOrganization('u1', 'acme', {
            policies: { embeddings: { mode: 'org_byok_gemini', geminiModel: 'gemini-embedding-2', allowThirdPartyEmbeddings: true } }
        });
        const saved = mockOrgUpdate.mock.calls.at(-1)[0].data.policies.embeddings;
        expect(saved).toMatchObject({ mode: 'org_byok_gemini', provisioningStatus: 'ACTIVE', geminiModel: 'gemini-embedding-2' });
        expect(first.policies.embeddings.geminiModel).toBe('gemini-embedding-2');

        mockAssertOrgCapability.mockResolvedValue({ role: 'OWNER', organization: { id: 'org-1', policies: { embeddings: saved } } });
        await updateOrganization('u1', 'acme', { policies: { requireOrgProviderKeys: true } });
        expect(mockOrgUpdate.mock.calls.at(-1)[0].data.policies.embeddings.geminiModel).toBe('gemini-embedding-2');
    });

    it('accepts org_byok_gemini in the update schema and refuses a geminiModel that is not a plain model id', async () => {
        const { updateOrgSchema } = await import('../../src/utils/validationSchemas.js');
        const parse = (embeddings) => updateOrgSchema.safeParse({ params: { id: 'acme' }, body: { policies: { embeddings } } });
        expect(parse({ mode: 'org_byok_gemini' }).success).toBe(true);
        expect(parse({ mode: 'org_byok_gemini', geminiModel: 'gemini-embedding-001' }).success).toBe(true);
        expect(parse({ mode: 'org_byok_gemini', geminiModel: '../v1/files' }).success).toBe(false);
        expect(parse({ mode: 'org_byok_gemini', geminiModel: 'a b' }).success).toBe(false);
    });

    it('provisionOrgTei activates opsManagedTeiUrl, encrypts token, and records organizationId in auditLog', async () => {
        mockOrgFindFirst.mockResolvedValueOnce({
            id: 'org-ent',
            slug: 'ent-corp',
            ownerId: 'owner-1',
            policies: { embeddings: { mode: 'lexical_only', provisioningStatus: 'PENDING_DEDICATED_TEI' } }
        });
        mockOrgUpdate.mockResolvedValueOnce({ id: 'org-ent', slug: 'ent-corp', name: 'Ent Corp' });

        const res = await provisionOrgTei({
            orgIdOrSlug: 'ent-corp',
            url: 'https://ent-tei.run.app',
            token: 'secret-tei-token-99'
        });

        expect(res.provisioningStatus).toBe('ACTIVE');
        const savedEmb = mockOrgUpdate.mock.calls[0][0].data.policies.embeddings;
        expect(savedEmb.encryptedTeiToken).toBeTruthy();
        expect(savedEmb.encryptedTeiToken).not.toBe('secret-tei-token-99');
        expect(mockAuditCreate).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({
                organizationId: 'org-ent',
                action: 'ORG_EMBEDDING_TEI_PROVISIONED'
            })
        }));
    });

    it('callOpenAiCompatDriver never lets a rejected key reach the error message', async () => {
        jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(
            JSON.stringify({ error: { message: 'Incorrect API key provided: sk-proj-SECRET123. Find your key at platform.openai.com' } }),
            { status: 401 }
        ));
        const err = await callOpenAiCompatDriver({
            texts: ['x'], baseUrl: 'https://api.openai.com', apiKey: 'sk-proj-SECRET123', model: 'text-embedding-3-small'
        }).catch((e) => e);
        expect(err.statusCode).toBe(401);
        expect(err.message).not.toContain('sk-proj-SECRET123');
        expect(err.message).toContain('[key]');
    });

    it('callOpenAiCompatDriver enforces redirect:error, sorts index items, and rejects non-768d vectors', async () => {
        const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({
            data: [
                { index: 1, embedding: Array(768).fill(0.2) },
                { index: 0, embedding: Array(768).fill(0.1) }
            ]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

        const vectors = await callOpenAiCompatDriver({
            texts: ['First', 'Second'],
            baseUrl: 'https://tei.acme.com',
            model: 'BAAI/bge-base-en-v1.5',
            allowInternal: false
        });

        expect(fetchSpy).toHaveBeenCalledWith(
            'https://tei.acme.com/v1/embeddings',
            expect.objectContaining({ redirect: 'error' })
        );
        expect(vectors[0][0]).toBe(0.1);
        expect(vectors[1][0]).toBe(0.2);

        fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({
            data: [{ index: 0, embedding: Array(512).fill(0.1) }]
        }), { status: 200 }));

        await expect(callOpenAiCompatDriver({
            texts: ['First'],
            baseUrl: 'https://tei.acme.com',
            model: 'BAAI/bge-base-en-v1.5',
            allowInternal: false
        })).rejects.toThrow(/dimension 512; expected 768/);
    });
});
