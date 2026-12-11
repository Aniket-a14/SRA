import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import express from 'express';
import request from 'supertest';

const mockAudit = jest.fn().mockResolvedValue(undefined);
const mockUserFind = jest.fn();
const mockUserUpdate = jest.fn();
const mockKeyFind = jest.fn();
const mockKeyFindMany = jest.fn();
const mockResolveKey = jest.fn();
const mockGemini = jest.fn();
const mockOpenAi = jest.fn();

const db = {
    user: { findUnique: mockUserFind, update: mockUserUpdate },
    userProviderKey: { findUnique: mockKeyFind, findMany: mockKeyFindMany }
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: db }));
jest.unstable_mockModule('../../src/middleware/auditLogger.js', () => ({ auditAccountAction: mockAudit }));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderKey: mockResolveKey,
    listProviderKeys: jest.fn(),
    upsertProviderKey: jest.fn(),
    deleteProviderKey: jest.fn(),
    refreshProviderModels: jest.fn()
}));
jest.unstable_mockModule('../../src/services/knowledge/embeddings/drivers.js', () => ({
    callGeminiEmbeddingDriver: mockGemini,
    callOpenAiCompatDriver: mockOpenAi
}));

const { getIndexingChoice, setIndexingChoice } = await import('../../src/services/indexingChoiceService.js');
const { getIndexing, putIndexing } = await import('../../src/controllers/settingsController.js');
const { indexingChoiceSchema } = await import('../../src/utils/validationSchemas.js');
const { validate } = await import('../../src/middleware/validationMiddleware.js');

const keys = (...providers) => mockKeyFindMany.mockResolvedValue(providers.map((provider) => ({ provider, isActive: true })));

beforeEach(() => {
    jest.clearAllMocks();
    mockUserFind.mockResolvedValue({ indexingProvider: null, plan: 'PRO', planPeriodEnd: null });
    mockUserUpdate.mockResolvedValue({});
    keys();
    mockKeyFind.mockResolvedValue({ isActive: true });
    mockResolveKey.mockResolvedValue({ apiKey: 'k' });
    mockGemini.mockResolvedValue([[0.1]]);
    mockOpenAi.mockResolvedValue([[0.1]]);
});

describe('reading the choice', () => {
    it('defaults to the shared indexing and says which keys could be used', async () => {
        keys('GEMINI');
        expect(await getIndexingChoice('u1')).toEqual({
            provider: null,
            keyMissing: false,
            ownKeyAllowed: true,
            options: [{ provider: 'GEMINI', keyAvailable: true }, { provider: 'OPENAI', keyAvailable: false }]
        });
    });

    it('flags a chosen provider whose key was removed, instead of pretending it still works', async () => {
        mockUserFind.mockResolvedValue({ indexingProvider: 'OPENAI', plan: 'PRO', planPeriodEnd: null });
        keys('GEMINI');
        expect(await getIndexingChoice('u1')).toMatchObject({ provider: 'OPENAI', keyMissing: true });
    });

    it('treats an inactive key as missing', async () => {
        mockKeyFindMany.mockResolvedValue([{ provider: 'GEMINI', isActive: false }]);
        expect((await getIndexingChoice('u1')).options[0]).toEqual({ provider: 'GEMINI', keyAvailable: false });
    });
});

describe('own-key indexing is a paid-plan feature', () => {
    const asPlan = (plan, extra = {}) => mockUserFind.mockResolvedValue({ indexingProvider: null, plan, planPeriodEnd: null, ...extra });

    it('refuses Personal before touching keys or the provider, and writes nothing', async () => {
        asPlan('PERSONAL');
        keys('GEMINI');
        await expect(setIndexingChoice('u1', 'GEMINI')).rejects.toMatchObject({ statusCode: 403, code: 'PLAN_REQUIRED' });
        expect(mockKeyFind).not.toHaveBeenCalled();
        expect(mockGemini).not.toHaveBeenCalled();
        expect(mockUserUpdate).not.toHaveBeenCalled();
    });

    it('refuses a Pro whose period ended beyond the grace window', async () => {
        asPlan('PRO', { planPeriodEnd: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000) });
        await expect(setIndexingChoice('u1', 'OPENAI')).rejects.toMatchObject({ code: 'PLAN_REQUIRED' });
    });

    it.each(['PRO', 'TEAM'])('allows %s', async (plan) => {
        asPlan(plan);
        await expect(setIndexingChoice('u1', 'GEMINI')).resolves.toBeDefined();
        expect(mockUserUpdate).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { indexingProvider: 'GEMINI' } });
    });

    it('allows a Pro one day past the period end (inside the 2 day grace)', async () => {
        asPlan('PRO', { planPeriodEnd: new Date(Date.now() - 24 * 60 * 60 * 1000) });
        await expect(setIndexingChoice('u1', 'GEMINI')).resolves.toBeDefined();
    });

    it('refuses a lapsed account switching from one own key to the other', async () => {
        asPlan('PERSONAL', { indexingProvider: 'GEMINI' });
        await expect(setIndexingChoice('u1', 'OPENAI')).rejects.toMatchObject({ code: 'PLAN_REQUIRED' });
        expect(mockUserUpdate).not.toHaveBeenCalled();
    });

    it('treats a lapsed account re-selecting its current provider as a no-op, not an error', async () => {
        asPlan('PERSONAL', { indexingProvider: 'GEMINI' });
        await expect(setIndexingChoice('u1', 'GEMINI')).resolves.toBeDefined();
        expect(mockUserUpdate).not.toHaveBeenCalled();
    });

    it('lets anyone go back to the shared indexing, including Personal', async () => {
        asPlan('PERSONAL', { indexingProvider: 'GEMINI' });
        await setIndexingChoice('u1', null);
        expect(mockUserUpdate).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { indexingProvider: null } });
    });

    it('reports ownKeyAllowed false on Personal and keeps a lapsed account\'s earlier choice readable', async () => {
        asPlan('PERSONAL', { indexingProvider: 'GEMINI' });
        keys('GEMINI');
        expect(await getIndexingChoice('u1')).toMatchObject({ provider: 'GEMINI', ownKeyAllowed: false, keyMissing: false });
    });
});

describe('choosing a provider', () => {
    it('proves the key can embed, saves, and records the change', async () => {
        keys('GEMINI');
        const out = await setIndexingChoice('u1', 'GEMINI');
        expect(mockGemini).toHaveBeenCalledWith(expect.objectContaining({ apiKey: 'k', model: 'gemini-embedding-001' }));
        expect(mockUserUpdate).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { indexingProvider: 'GEMINI' } });
        expect(mockAudit).toHaveBeenCalledWith('u1', 'INDEXING_PROVIDER_CHANGED', { from: null, to: 'GEMINI' });
        expect(out).toBeDefined();
    });

    it('proves an OpenAI key with the 768 width the index needs', async () => {
        await setIndexingChoice('u1', 'OPENAI');
        expect(mockOpenAi.mock.calls[0][0]).toMatchObject({ model: 'text-embedding-3-small', extraBody: { dimensions: 768 } });
    });

    it('refuses without a saved key, and sends nothing to the provider', async () => {
        mockKeyFind.mockResolvedValue(null);
        await expect(setIndexingChoice('u1', 'GEMINI')).rejects.toMatchObject({ statusCode: 400, code: 'INDEXING_KEY_MISSING' });
        mockKeyFind.mockResolvedValue({ isActive: false });
        await expect(setIndexingChoice('u1', 'OPENAI')).rejects.toMatchObject({ code: 'INDEXING_KEY_MISSING' });
        expect(mockGemini).not.toHaveBeenCalled();
        expect(mockUserUpdate).not.toHaveBeenCalled();
    });

    it('refuses a key that cannot embed, saves nothing, and never shows the key', async () => {
        mockGemini.mockRejectedValue(new Error('[Gemini Embeddings] HTTP 403: API key not valid for [key]'));
        const err = await setIndexingChoice('u1', 'GEMINI').catch((e) => e);
        expect(err).toMatchObject({ statusCode: 400, code: 'INDEXING_KEY_CANNOT_EMBED' });
        expect(err.message).toContain('Your Gemini key could not create search vectors');
        expect(mockUserUpdate).not.toHaveBeenCalled();
        expect(mockAudit).not.toHaveBeenCalled();
    });

    it('going back to the shared indexing needs no key and no test call', async () => {
        mockUserFind.mockResolvedValue({ indexingProvider: 'GEMINI', plan: 'PRO', planPeriodEnd: null });
        await setIndexingChoice('u1', null);
        expect(mockUserUpdate).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { indexingProvider: null } });
        expect(mockAudit).toHaveBeenCalledWith('u1', 'INDEXING_PROVIDER_CHANGED', { from: 'GEMINI', to: null });
        expect(mockGemini).not.toHaveBeenCalled();
    });

    it('does nothing when the choice is unchanged', async () => {
        mockUserFind.mockResolvedValue({ indexingProvider: 'GEMINI' });
        await setIndexingChoice('u1', 'GEMINI');
        expect(mockUserUpdate).not.toHaveBeenCalled();
        expect(mockGemini).not.toHaveBeenCalled();
    });

    it('refuses a provider that cannot index', async () => {
        for (const bad of ['CLAUDE', 'GROQ', 'gemini', '']) {
            await expect(setIndexingChoice('u1', bad)).rejects.toMatchObject({ statusCode: 400 });
        }
    });

    it('404s for an account that does not exist', async () => {
        mockUserFind.mockResolvedValue(null);
        await expect(setIndexingChoice('ghost', 'GEMINI')).rejects.toMatchObject({ statusCode: 404 });
    });
});

describe('the settings endpoint', () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { userId: 'u1' }; next(); });
    app.get('/indexing', getIndexing);
    app.put('/indexing', validate(indexingChoiceSchema), putIndexing);
    app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ message: err.message, code: err.code }));

    it('reads the current choice', async () => {
        keys('GEMINI');
        const res = await request(app).get('/indexing');
        expect(res.status).toBe(200);
        expect(res.body.data.provider).toBeNull();
    });

    it('accepts GEMINI, OPENAI and null, and rejects everything else before touching the database', async () => {
        for (const provider of ['CLAUDE', 'GROK', 'x', 5, undefined]) {
            const res = await request(app).put('/indexing').send({ provider });
            expect(res.status).toBe(400);
        }
        expect(mockUserFind).not.toHaveBeenCalled();
        expect((await request(app).put('/indexing').send({ provider: null })).status).toBe(200);
        expect((await request(app).put('/indexing').send({ provider: 'GEMINI' })).status).toBe(200);
    });

    it('answers a key that cannot embed with its reason', async () => {
        mockOpenAi.mockRejectedValue(new Error('HTTP 429: insufficient quota'));
        const res = await request(app).put('/indexing').send({ provider: 'OPENAI' });
        expect(res.status).toBe(400);
        expect(res.body.message).toContain('insufficient quota');
    });
});
