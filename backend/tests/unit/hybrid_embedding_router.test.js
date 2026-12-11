import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockOrgFindUnique = jest.fn();
const mockUserFindUnique = jest.fn();
const mockRedisGet = jest.fn();
const mockRedisSet = jest.fn();
const mockRedisIncrby = jest.fn();
const mockRedisExpire = jest.fn();
const mockResolveProviderKey = jest.fn();
const mockCallCloudflareDriver = jest.fn();
const mockCallHuggingFaceFeatureDriver = jest.fn();
const mockCallGeminiEmbeddingDriver = jest.fn();
const mockCallOpenAiCompatDriver = jest.fn();
const mockDnsLookup = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        organization: {
            findUnique: mockOrgFindUnique
        },
        user: {
            findUnique: mockUserFindUnique
        }
    }
}));

jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: jest.fn(() => ({
        get: mockRedisGet,
        set: mockRedisSet,
        incrby: mockRedisIncrby,
        expire: mockRedisExpire
    }))
}));

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }
}));

jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderKey: mockResolveProviderKey
}));

jest.unstable_mockModule('node:dns/promises', () => ({
    default: { lookup: mockDnsLookup }
}));

const { validateTeiUrl, assertVectorWidth } = await import('../../src/services/knowledge/embeddings/drivers.js');

jest.unstable_mockModule('../../src/services/knowledge/embeddings/drivers.js', () => ({
    CANONICAL_EMBEDDING_DIMENSIONS: 768,
    validateTeiUrl,
    assertVectorWidth,
    callCloudflareDriver: mockCallCloudflareDriver,
    callHuggingFaceFeatureDriver: mockCallHuggingFaceFeatureDriver,
    callGeminiEmbeddingDriver: mockCallGeminiEmbeddingDriver,
    callOpenAiCompatDriver: mockCallOpenAiCompatDriver
}));

const {
    routeEmbeddingBatch,
    resetRouterStateForTests,
    getEmbeddingRouterStatus,
    BGE_CANONICAL_MODEL,
    GEMINI_CANONICAL_MODEL,
    OPENAI_CANONICAL_MODEL,
    VOYAGE_CANONICAL_MODEL,
    JINA_CANONICAL_MODEL
} = await import('../../src/services/knowledge/embeddings/router.js');

const vec768 = (fill = 0.1) => Array(768).fill(fill);

describe('Hybrid Embedding Drivers & Router', () => {
    const savedEnv = { ...process.env };

    beforeEach(() => {
        process.env = {
            ...savedEnv,
            ENCRYPTION_KEY: 'test-encryption-key-must-be-long-enough',
            ENCRYPTION_SALT: 'test-encryption-salt',
            EMBEDDINGS_DISABLED: 'false',
            CLOUDFLARE_ACCOUNT_ID: 'cf-acc',
            CLOUDFLARE_AI_API_TOKEN: 'cf-tok',
            CLOUDFLARE_ALLOW_PAID_OVERAGE: 'false',
            CLOUDFLARE_DAILY_FREE_TOKENS: '1400000',
            HF_EMBEDDING_API_KEY: 'hf-tok',
            ENTERPRISE_PRIVATE_TEI_URL: 'https://enterprise-tei.internal',
            VOYAGE_EMBEDDING_API_KEY: 'voy-key',
            JINA_EMBEDDING_API_KEY: 'jina-key',
            // A leftover platform OpenAI key from an older config: the router must ignore it.
            OPENAI_EMBEDDING_API_KEY: 'oa-key',
            EMBEDDING_SKIP_SEMANTIC_CACHE_ON_OVERFLOW: 'true'
        };
        mockOrgFindUnique.mockReset();
        mockUserFindUnique.mockReset().mockResolvedValue({ indexingProvider: null });
        mockRedisGet.mockReset().mockResolvedValue(null);
        mockRedisSet.mockReset().mockResolvedValue('OK');
        mockRedisIncrby.mockReset().mockResolvedValue(10);
        mockRedisExpire.mockReset().mockResolvedValue(1);
        mockResolveProviderKey.mockReset();
        mockCallCloudflareDriver.mockReset();
        mockCallHuggingFaceFeatureDriver.mockReset();
        mockCallOpenAiCompatDriver.mockReset();
        mockCallGeminiEmbeddingDriver.mockReset();
        mockDnsLookup.mockReset().mockResolvedValue([{ address: '34.120.55.10', family: 4 }]);
        resetRouterStateForTests();
    });

    afterEach(() => {
        process.env = savedEnv;
    });

    describe('drivers SSRF & width guards', () => {
        it('rejects HTTP, credentials-in-URL, localhost, metadata IP, and DNS-resolved RFC1918 targets', async () => {
            await expect(validateTeiUrl('http://tei.example.com')).rejects.toThrow(/https:/i);
            await expect(validateTeiUrl('https://user:pass@tei.example.com')).rejects.toThrow(/credentials/i);
            await expect(validateTeiUrl('https://localhost:8080')).rejects.toThrow(/internal or metadata/i);
            await expect(validateTeiUrl('https://169.254.169.254/latest')).rejects.toThrow(/internal or metadata|private/i);
            await expect(validateTeiUrl('https://10.0.0.5/embed')).rejects.toThrow(/private/i);
            await expect(validateTeiUrl('https://198.18.0.1/embed')).rejects.toThrow(/private/i);
            await expect(validateTeiUrl('https://[::1]/embed')).rejects.toThrow(/private/i);
            await expect(validateTeiUrl('https://[0:0:0:0:0:ffff:127.0.0.1]/embed')).rejects.toThrow(/private/i);
            await expect(validateTeiUrl('https://[fe81::1]/embed')).rejects.toThrow(/private/i);

            mockDnsLookup.mockResolvedValueOnce([{ address: '172.16.4.12', family: 4 }]);
            await expect(validateTeiUrl('https://rebind.evil.com')).rejects.toThrow(/private\/internal IP/i);

            mockDnsLookup.mockResolvedValueOnce([{ address: '64:ff9b::127.0.0.1', family: 6 }]);
            await expect(validateTeiUrl('https://nat64.evil.com')).rejects.toThrow(/private\/internal IP/i);

            const okUrl = await validateTeiUrl('https://tei.vpc.customer.com/v1');
            expect(okUrl).toBe('https://tei.vpc.customer.com/v1');
        });

        it('asserts 768-dimension vector width strictly', () => {
            expect(() => assertVectorWidth(Array(1536).fill(0.1), 'OpenAI')).toThrow(/dimension 1536; expected 768/);
            expect(() => assertVectorWidth(vec768(0.2), 'TEI')).not.toThrow();
        });
    });

    describe('Track B: Free-First Hybrid Cascade', () => {
        it('uses Cloudflare free tier first and records daily token usage', async () => {
            mockCallCloudflareDriver.mockResolvedValueOnce([vec768(0.5)]);

            const res = await routeEmbeddingBatch({ texts: ['User authentication flow'] });

            expect(res.driverId).toBe('cloudflare');
            expect(res.embeddingModel).toBe(BGE_CANONICAL_MODEL);
            expect(mockCallCloudflareDriver).toHaveBeenCalledTimes(1);
            expect(mockCallOpenAiCompatDriver).not.toHaveBeenCalled();
            expect(mockRedisIncrby).toHaveBeenCalledTimes(1);
        });

        it('skips Cloudflare when daily free token budget is exhausted and cascades to HuggingFace next', async () => {
            mockRedisGet.mockImplementation(async (key) => (
                key.startsWith('embed:quota:cf:') ? '1400000' : null
            ));
            mockCallHuggingFaceFeatureDriver.mockResolvedValueOnce([vec768(0.6)]);

            const res = await routeEmbeddingBatch({ texts: ['Overflow query'] });

            expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
            expect(res.driverId).toBe('huggingface');
            expect(res.embeddingModel).toBe(BGE_CANONICAL_MODEL);
            expect(mockCallOpenAiCompatDriver).not.toHaveBeenCalled();
        });

        it('never calls OpenAI with a platform key, even when OPENAI_EMBEDDING_API_KEY is set and the tier order names openai first', async () => {
            process.env.EMBEDDING_TIER_ORDER = 'openai,cloudflare,huggingface,voyage,jina';
            mockCallCloudflareDriver.mockRejectedValueOnce(new Error('CF down'));
            mockCallHuggingFaceFeatureDriver.mockRejectedValueOnce(new Error('HF down'));
            mockCallOpenAiCompatDriver.mockRejectedValue(new Error('down'));

            const res = await routeEmbeddingBatch({ texts: ['Any query'], purpose: 'rag_query' });

            expect(res.vectors).toBeNull();
            const baseUrls = mockCallOpenAiCompatDriver.mock.calls.map(([args]) => args.baseUrl);
            expect(baseUrls).toEqual(['https://api.voyageai.com/v1', 'https://api.jina.ai/v1']);
            expect(mockCallOpenAiCompatDriver.mock.calls.some(([args]) => args.apiKey === 'oa-key')).toBe(false);

            const status = await getEmbeddingRouterStatus();
            expect(status.activeChain).toEqual(['cloudflare', 'huggingface', 'voyage', 'jina']);
            expect(status.activeChain).not.toContain('openai');
            expect(Object.keys(status.circuitOpen)).not.toContain('openai');
        });

        it('with only Cloudflare configured, falls back to lexical search when Cloudflare fails instead of reaching for OpenAI', async () => {
            delete process.env.HF_EMBEDDING_API_KEY;
            delete process.env.VOYAGE_EMBEDDING_API_KEY;
            delete process.env.JINA_EMBEDDING_API_KEY;
            mockCallCloudflareDriver.mockRejectedValueOnce(new Error('CF down'));

            const res = await routeEmbeddingBatch({ texts: ['Any query'], purpose: 'rag_query' });

            expect(res.vectors).toBeNull();
            expect(res.skippedReason).toBe('ALL_DRIVERS_EXHAUSTED');
            expect(mockCallOpenAiCompatDriver).not.toHaveBeenCalled();
        });

        it('trips a 60s circuit breaker on Cloudflare/HF failure and skips paid Voyage/Jina overflow for semantic_cache', async () => {
            mockCallCloudflareDriver.mockRejectedValueOnce(new Error('CF 429 rate limited'));
            mockCallHuggingFaceFeatureDriver.mockRejectedValueOnce(new Error('HF 503 cold loading'));

            const res = await routeEmbeddingBatch({
                texts: ['Cached refinement text'],
                purpose: 'semantic_cache'
            });

            expect(mockRedisSet).toHaveBeenCalledWith('embed:cb:cloudflare', expect.any(String), 'EX', 60);
            expect(mockRedisSet).toHaveBeenCalledWith('embed:cb:huggingface', expect.any(String), 'EX', 60);
            // Must NOT invoke paid Voyage/Jina for semantic_cache!
            expect(mockCallOpenAiCompatDriver).not.toHaveBeenCalled();
            expect(res.vectors).toBeNull();
            expect(res.skippedReason).toBe('ALL_DRIVERS_EXHAUSTED');
        });

        it('falls through Cloudflare -> HuggingFace -> Voyage -> Jina when upstream tiers fail', async () => {
            mockCallCloudflareDriver.mockRejectedValueOnce(new Error('CF down'));
            mockCallHuggingFaceFeatureDriver.mockResolvedValueOnce([vec768(0.8)]);

            const hfRes = await routeEmbeddingBatch({
                texts: ['Important customer SRS search'],
                purpose: 'rag_query'
            });
            expect(hfRes.driverId).toBe('huggingface');
            expect(hfRes.embeddingModel).toBe(BGE_CANONICAL_MODEL);

            resetRouterStateForTests();
            mockCallCloudflareDriver.mockRejectedValueOnce(new Error('CF down'));
            mockCallOpenAiCompatDriver.mockResolvedValueOnce([vec768(0.9)]); // Voyage succeeds
            mockCallHuggingFaceFeatureDriver.mockRejectedValueOnce(new Error('HF down'));

            const voyRes = await routeEmbeddingBatch({
                texts: ['SRS query'],
                purpose: 'rag_query'
            });
            expect(voyRes.driverId).toBe('voyage');
            expect(voyRes.embeddingModel).toBe(VOYAGE_CANONICAL_MODEL);

            resetRouterStateForTests();
            mockCallCloudflareDriver.mockRejectedValueOnce(new Error('CF down'));
            mockCallOpenAiCompatDriver
                .mockRejectedValueOnce(new Error('Voyage down'))
                .mockResolvedValueOnce([vec768(0.4)]); // Jina succeeds
            mockCallHuggingFaceFeatureDriver.mockRejectedValueOnce(new Error('HF down'));

            const jinaRes = await routeEmbeddingBatch({
                texts: ['SRS query'],
                purpose: 'rag_query'
            });
            expect(jinaRes.driverId).toBe('jina');
            expect(jinaRes.embeddingModel).toBe(JINA_CANONICAL_MODEL);
        });
    });

    describe('Track A: Enterprise Zero 3rd-Party Isolation', () => {
        it('stays strictly lexical_only ($0, zero egress) when Org is PENDING_DEDICATED_TEI', async () => {
            mockOrgFindUnique.mockResolvedValueOnce({
                id: 'org-ent-1',
                policies: {
                    embeddings: {
                        mode: 'lexical_only',
                        provisioningStatus: 'PENDING_DEDICATED_TEI'
                    }
                }
            });

            const res = await routeEmbeddingBatch({
                texts: ['Classified banking requirement'],
                organizationId: 'org-ent-1'
            });

            expect(res.vectors).toBeNull();
            expect(res.skippedReason).toBe('ORG_LEXICAL_ONLY');
            expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
            expect(mockCallOpenAiCompatDriver).not.toHaveBeenCalled();
        });

        it('never leaks Enterprise Org traffic to Cloudflare/Voyage/OpenAI when dedicated TEI fails', async () => {
            mockOrgFindUnique.mockResolvedValueOnce({
                id: 'org-ent-2',
                policies: {
                    embeddings: {
                        mode: 'zero_third_party_tei',
                        provisioningStatus: 'ACTIVE',
                        privateTeiUrl: 'https://vpc-tei.acme.internal'
                    }
                }
            });
            mockCallOpenAiCompatDriver.mockRejectedValueOnce(new Error('VPC unreachable'));

            const res = await routeEmbeddingBatch({
                texts: ['Top secret design spec'],
                organizationId: 'org-ent-2'
            });

            expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
            expect(mockCallOpenAiCompatDriver).toHaveBeenCalledTimes(1);
            expect(res.vectors).toBeNull();
            expect(res.skippedReason).toBe('ISOLATED_DRIVER_UNAVAILABLE');
        });

        it('keeps allowInternal=false on customer privateTeiUrl even when opsManagedTeiUrl exists', async () => {
            mockOrgFindUnique.mockResolvedValueOnce({
                id: 'org-ent-3',
                policies: {
                    embeddings: {
                        mode: 'zero_third_party_tei',
                        provisioningStatus: 'ACTIVE',
                        opsManagedTeiUrl: 'http://internal-ops-tei:80',
                        privateTeiUrl: 'https://customer-tei.example.com'
                    }
                }
            });
            mockCallOpenAiCompatDriver.mockResolvedValueOnce([vec768(0.3)]);

            await routeEmbeddingBatch({ texts: ['Spec item'], organizationId: 'org-ent-3' });

            expect(mockCallOpenAiCompatDriver).toHaveBeenCalledWith(expect.objectContaining({
                baseUrl: 'https://customer-tei.example.com',
                allowInternal: false
            }));
        });

        it('fails closed to ORG_LEXICAL_ONLY for legacy orgs lacking policies.embeddings or on DB lookup failure', async () => {
            mockOrgFindUnique.mockResolvedValueOnce({ id: 'org-legacy', policies: { defaultFormatId: 'ieee830' } });
            const legacyRes = await routeEmbeddingBatch({ texts: ['Legacy doc'], organizationId: 'org-legacy' });
            expect(legacyRes.vectors).toBeNull();
            expect(legacyRes.skippedReason).toBe('ORG_LEXICAL_ONLY');

            mockOrgFindUnique.mockRejectedValueOnce(new Error('DB connection lost'));
            const dbErrRes = await routeEmbeddingBatch({ texts: ['Org doc'], organizationId: 'org-err' });
            expect(dbErrRes.vectors).toBeNull();
            expect(dbErrRes.skippedReason).toBe('ORG_POLICY_LOOKUP_FAILED');
            expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
        });

        it('honors configured embPolicy.openaiModel in org_byok_openai mode', async () => {
            mockOrgFindUnique.mockResolvedValueOnce({
                id: 'org-byok',
                policies: {
                    embeddings: {
                        mode: 'org_byok_openai',
                        provisioningStatus: 'ACTIVE',
                        openaiModel: 'text-embedding-3-large'
                    }
                }
            });
            mockResolveProviderKey.mockResolvedValueOnce({ apiKey: 'sk-org-byok' });
            mockCallOpenAiCompatDriver.mockResolvedValueOnce([vec768(0.7)]);

            const res = await routeEmbeddingBatch({
                texts: ['Requirement'],
                organizationId: 'org-byok',
                userId: 'user-1'
            });

            expect(res.embeddingModel).toBe('openai/text-embedding-3-large-768');
            expect(mockResolveProviderKey).toHaveBeenCalledWith('user-1', 'OPENAI', 'text-embedding-3-large', { organizationId: 'org-byok' });
            expect(mockCallOpenAiCompatDriver).toHaveBeenCalledWith(expect.objectContaining({
                model: 'text-embedding-3-large',
                apiKey: 'sk-org-byok',
                extraBody: { dimensions: 768 }
            }));
        });

        describe('org_byok_gemini', () => {
            const geminiOrg = (extra = {}) => ({
                id: 'org-gem',
                policies: { embeddings: { mode: 'org_byok_gemini', provisioningStatus: 'ACTIVE', ...extra } }
            });

            it('indexes with the organization Gemini key as documents, and never touches Cloudflare', async () => {
                mockOrgFindUnique.mockResolvedValueOnce(geminiOrg());
                mockResolveProviderKey.mockResolvedValueOnce({ apiKey: 'AIza-org' });
                mockCallGeminiEmbeddingDriver.mockResolvedValueOnce([vec768(0.3)]);

                const res = await routeEmbeddingBatch({ texts: ['Requirement'], organizationId: 'org-gem', userId: 'user-1', purpose: 'knowledge_ingest' });

                expect(res.driverId).toBe('org_gemini:org-gem');
                expect(res.embeddingModel).toBe(GEMINI_CANONICAL_MODEL);
                expect(mockResolveProviderKey).toHaveBeenCalledWith('user-1', 'GEMINI', 'gemini-embedding-001', { organizationId: 'org-gem' });
                expect(mockCallGeminiEmbeddingDriver).toHaveBeenCalledWith({
                    texts: ['Requirement'], apiKey: 'AIza-org', model: 'gemini-embedding-001', taskType: 'RETRIEVAL_DOCUMENT'
                });
                expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
                expect(mockCallOpenAiCompatDriver).not.toHaveBeenCalled();
            });

            it('embeds searches as queries', async () => {
                mockOrgFindUnique.mockResolvedValueOnce(geminiOrg());
                mockResolveProviderKey.mockResolvedValueOnce({ apiKey: 'AIza-org' });
                mockCallGeminiEmbeddingDriver.mockResolvedValueOnce([vec768(0.3)]);
                await routeEmbeddingBatch({ texts: ['find login rules'], organizationId: 'org-gem', userId: 'user-1', purpose: 'rag_query' });
                expect(mockCallGeminiEmbeddingDriver.mock.calls[0][0].taskType).toBe('RETRIEVAL_QUERY');
            });

            it('falls back to keyword search, not to Cloudflare, when the organization has no Gemini key', async () => {
                mockOrgFindUnique.mockResolvedValueOnce(geminiOrg());
                mockResolveProviderKey.mockRejectedValueOnce(new Error('No GEMINI API key configured.'));
                const res = await routeEmbeddingBatch({ texts: ['x'], organizationId: 'org-gem', userId: 'user-1' });
                expect(res.vectors).toBeNull();
                expect(res.skippedReason).toBe('ORG_GEMINI_KEY_UNAVAILABLE');
                expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
            });

            it('falls back to keyword search, not to Cloudflare, when Gemini fails', async () => {
                mockOrgFindUnique.mockResolvedValueOnce(geminiOrg());
                mockResolveProviderKey.mockResolvedValueOnce({ apiKey: 'AIza-org' });
                mockCallGeminiEmbeddingDriver.mockRejectedValueOnce(new Error('HTTP 429'));
                const res = await routeEmbeddingBatch({ texts: ['x'], organizationId: 'org-gem', userId: 'user-1' });
                expect(res.vectors).toBeNull();
                expect(res.skippedReason).toBe('ISOLATED_DRIVER_UNAVAILABLE');
                expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
            });

            it('honors a configured geminiModel and refuses to search another vector space', async () => {
                mockOrgFindUnique.mockResolvedValueOnce(geminiOrg({ geminiModel: 'gemini-embedding-2' }));
                mockResolveProviderKey.mockResolvedValueOnce({ apiKey: 'AIza-org' });
                mockCallGeminiEmbeddingDriver.mockResolvedValueOnce([vec768(0.3)]);
                const res = await routeEmbeddingBatch({ texts: ['x'], organizationId: 'org-gem', userId: 'user-1' });
                expect(res.embeddingModel).toBe('gemini/gemini-embedding-2-768');

                mockOrgFindUnique.mockResolvedValueOnce(geminiOrg());
                const mismatch = await routeEmbeddingBatch({ texts: ['x'], organizationId: 'org-gem', userId: 'user-1', preferredModel: BGE_CANONICAL_MODEL });
                expect(mismatch.skippedReason).toBe('ORG_MODEL_MISMATCH');
            });

            it('needs a user to find the key', async () => {
                mockOrgFindUnique.mockResolvedValueOnce(geminiOrg());
                const res = await routeEmbeddingBatch({ texts: ['x'], organizationId: 'org-gem' });
                expect(res.skippedReason).toBe('ORG_BYOK_NO_USER');
            });
        });

        describe('a person outside any organization indexing with their own key', () => {
            const chose = (indexingProvider) => mockUserFindUnique.mockResolvedValue({ indexingProvider });

            it('uses the shared Cloudflare indexing when they have not chosen', async () => {
                mockCallCloudflareDriver.mockResolvedValueOnce([vec768(0.1)]);
                const res = await routeEmbeddingBatch({ texts: ['x'], userId: 'user-1', purpose: 'knowledge_ingest' });
                expect(res.driverId).toBe('cloudflare');
                expect(mockResolveProviderKey).not.toHaveBeenCalled();
            });

            it('fails closed on a choice this build does not recognize, never to the platform', async () => {
                chose('ANTHROPIC');
                const res = await routeEmbeddingBatch({ texts: ['x'], userId: 'user-1', purpose: 'chunk_index' });
                expect(res.skippedReason).toBe('USER_INDEXING_UNSUPPORTED');
                expect(res.vectors).toBeNull();
                expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
            });

            it('Gemini: indexes documents with their own key and never touches Cloudflare', async () => {
                chose('GEMINI');
                mockResolveProviderKey.mockResolvedValueOnce({ apiKey: 'AIza-mine' });
                mockCallGeminiEmbeddingDriver.mockResolvedValueOnce([vec768(0.3)]);
                const res = await routeEmbeddingBatch({ texts: ['Requirement'], userId: 'user-1', purpose: 'chunk_index' });
                expect(res.driverId).toBe('user_gemini:user-1');
                expect(res.embeddingModel).toBe(GEMINI_CANONICAL_MODEL);
                expect(mockResolveProviderKey).toHaveBeenCalledWith('user-1', 'GEMINI', 'gemini-embedding-001', { organizationId: null });
                expect(mockCallGeminiEmbeddingDriver).toHaveBeenCalledWith({
                    texts: ['Requirement'], apiKey: 'AIza-mine', model: 'gemini-embedding-001', taskType: 'RETRIEVAL_DOCUMENT'
                });
                expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
            });

            it('Gemini: embeds searches as queries', async () => {
                chose('GEMINI');
                mockResolveProviderKey.mockResolvedValueOnce({ apiKey: 'AIza-mine' });
                mockCallGeminiEmbeddingDriver.mockResolvedValueOnce([vec768(0.3)]);
                await routeEmbeddingBatch({ texts: ['find login rules'], userId: 'user-1', purpose: 'rag_query' });
                expect(mockCallGeminiEmbeddingDriver.mock.calls[0][0].taskType).toBe('RETRIEVAL_QUERY');
            });

            it('OpenAI: indexes with their own key at 768 width and never touches Cloudflare', async () => {
                chose('OPENAI');
                mockResolveProviderKey.mockResolvedValueOnce({ apiKey: 'sk-mine' });
                mockCallOpenAiCompatDriver.mockResolvedValueOnce([vec768(0.2)]);
                const res = await routeEmbeddingBatch({ texts: ['Requirement'], userId: 'user-1', purpose: 'chunk_index' });
                expect(res.driverId).toBe('user_openai:user-1');
                expect(res.embeddingModel).toBe(OPENAI_CANONICAL_MODEL);
                expect(mockResolveProviderKey).toHaveBeenCalledWith('user-1', 'OPENAI', 'text-embedding-3-small', { organizationId: null });
                expect(mockCallOpenAiCompatDriver.mock.calls[0][0]).toMatchObject({ apiKey: 'sk-mine', extraBody: { dimensions: 768 } });
                expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
            });

            it.each([['GEMINI', 'USER_GEMINI_KEY_UNAVAILABLE'], ['OPENAI', 'USER_OPENAI_KEY_UNAVAILABLE']])(
                '%s: with the key gone it degrades to keyword search, never to Cloudflare',
                async (provider, reason) => {
                    chose(provider);
                    mockResolveProviderKey.mockRejectedValueOnce(new Error('No key configured.'));
                    const res = await routeEmbeddingBatch({ texts: ['x'], userId: 'user-1', purpose: 'chunk_index' });
                    expect(res.vectors).toBeNull();
                    expect(res.skippedReason).toBe(reason);
                    expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
                }
            );

            it('does not reuse vectors from another model: a Cloudflare-stamped request is a mismatch', async () => {
                chose('GEMINI');
                const res = await routeEmbeddingBatch({ texts: ['x'], userId: 'user-1', preferredModel: BGE_CANONICAL_MODEL });
                expect(res.skippedReason).toBe('USER_MODEL_MISMATCH');
                expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
            });

            it('fails closed to keyword search when their choice cannot be read', async () => {
                mockUserFindUnique.mockRejectedValueOnce(new Error('db down'));
                const res = await routeEmbeddingBatch({ texts: ['x'], userId: 'user-1' });
                expect(res.vectors).toBeNull();
                expect(res.skippedReason).toBe('USER_INDEXING_LOOKUP_FAILED');
                expect(mockCallCloudflareDriver).not.toHaveBeenCalled();
            });

            it('ignores the choice inside an organization: its own policy decides', async () => {
                chose('GEMINI');
                mockOrgFindUnique.mockResolvedValueOnce({ id: 'org-1', policies: { embeddings: { mode: 'lexical_only' } } });
                const res = await routeEmbeddingBatch({ texts: ['x'], organizationId: 'org-1', userId: 'user-1' });
                expect(res.skippedReason).toBe('ORG_LEXICAL_ONLY');
                expect(mockUserFindUnique).not.toHaveBeenCalled();
                expect(mockCallGeminiEmbeddingDriver).not.toHaveBeenCalled();
            });
        });
    });
});
