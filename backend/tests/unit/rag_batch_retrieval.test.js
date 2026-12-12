import { jest, describe, it, expect, beforeEach } from '@jest/globals';

/**
 * Drafting searches memory once per feature (up to 24 queries). Each search used to check
 * project access, look up shared-pool access and call the embedding service on its own. A
 * prepared batch does those once for the whole search. What must hold:
 *  - one access check, one pool lookup and one embedding call for all the queries
 *  - every query still searches with its own vector, and finds exactly what it found before
 *  - a reader without access gets nothing, without any search or embedding call
 *  - a batch made for another reader or project is never used
 *  - if the batch embedding fails, each search embeds its own query, as before
 */

const mockQueryRaw = jest.fn().mockResolvedValue([]);
const mockProjectFind = jest.fn();
const mockUserFind = jest.fn();
const mockOrgFind = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $queryRaw: mockQueryRaw,
        project: { findFirst: mockProjectFind },
        user: { findUnique: mockUserFind },
        organization: { findUnique: mockOrgFind }
    }
}));

// A vector that depends only on the text, so a query gets the same vector either way.
const vectorFor = (text) => [text.length / 100, 0.5, 0.25];
const mockEmbedMeta = jest.fn();
const mockEmbedBatchMeta = jest.fn();
jest.unstable_mockModule('../../src/services/knowledge/embeddingService.js', () => ({
    embedText: jest.fn(),
    embedTextWithMeta: mockEmbedMeta,
    embedBatchWithMeta: mockEmbedBatchMeta
}));
jest.unstable_mockModule('../../src/services/knowledge/graphService.js', () => ({ traverseGraph: jest.fn().mockResolvedValue('') }));
jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
    REDACTED_PATHS: []
}));

const { retrieveContext, prepareBatchRetrieval } = await import('../../src/services/knowledge/ragService.js');

const flatten = (strings, values) => {
    let sql = '';
    for (let i = 0; i < strings.length; i++) {
        sql += strings[i];
        if (i < values.length) {
            const v = values[i];
            sql += v && Array.isArray(v.strings) ? flatten(v.strings, v.values) : JSON.stringify(v ?? null);
        }
    }
    return sql.replace(/\s+/g, ' ');
};
const issuedSql = () => mockQueryRaw.mock.calls.map((c) => flatten(c[0], c.slice(1)));
const denseVectors = () => mockQueryRaw.mock.calls
    .filter(([strings]) => strings.join('').includes('<=>'))
    .map(([, ...values]) => values.find((v) => typeof v === 'string' && v.startsWith('[')));

const queries = [
    'Stock levels. Pickers see the count for each bin.',
    'Label printing. Print a label when goods arrive.',
    'Returns. Record a return against the original order.',
    'Reorder alerts. Warn when stock falls below the minimum.',
    'Cycle counts. Count one aisle a day.',
    'Audit trail. Keep who changed a count and when.'
];
const base = { userId: 'reader', projectId: 'proj-1', organizationId: null, limit: 5, rerank: false };

const searchOneByOne = (list) => Promise.all(list.map((q) => retrieveContext(q, base)));
const searchBatched = async (list, overrides = {}) => {
    const batch = await prepareBatchRetrieval(list, { userId: base.userId, projectId: base.projectId, organizationId: null });
    return Promise.all(list.map((q, batchIndex) => retrieveContext(q, { ...base, ...overrides, batch, batchIndex })));
};

beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.MOCK_AI;
    // Each query finds one row of its own, through dense and keyword search alike.
    mockQueryRaw.mockImplementation(async (strings, ...values) => {
        const vector = values.find((v) => typeof v === 'string' && v.startsWith('['));
        const key = vector || values.find((v) => typeof v === 'string' && v.length > 2) || 'none';
        return [{
            id: `chunk:${key}`, hash: `h:${key}`, type: 'REQUIREMENT', content: { text: key }, chunkText: key, tags: [],
            qualityScore: 0.9, sourceAnalysisId: 'an-1', project_id: 'proj-1', similarity: 0.9, lexicalRank: 0.5,
            source_title: 'Warehouse', from_pool: false
        }];
    });
    mockProjectFind.mockResolvedValue({ id: 'proj-1', userId: 'reader', teamId: null });
    mockUserFind.mockResolvedValue({ usePool: false, indexingProvider: null });
    mockOrgFind.mockResolvedValue({ policies: {} });
    mockEmbedMeta.mockImplementation(async (text) => ({ vector: vectorFor(text), embeddingModel: 'bge-base-en-v1.5' }));
    mockEmbedBatchMeta.mockImplementation(async (texts) => ({ vectors: texts.map(vectorFor), embeddingModel: 'bge-base-en-v1.5' }));
});

describe('a prepared batch of memory searches', () => {
    it('checks access, looks up the pool and embeds once for all the queries', async () => {
        await searchBatched(queries);
        expect(mockProjectFind).toHaveBeenCalledTimes(1);
        expect(mockUserFind).toHaveBeenCalledTimes(1);
        expect(mockEmbedBatchMeta).toHaveBeenCalledTimes(1);
        expect(mockEmbedBatchMeta).toHaveBeenCalledWith(queries, expect.objectContaining({ userId: 'reader', purpose: 'rag_query' }));
        expect(mockEmbedMeta).not.toHaveBeenCalled();
    });

    it('was doing each of those once per query before', async () => {
        await searchOneByOne(queries);
        expect(mockProjectFind).toHaveBeenCalledTimes(queries.length);
        expect(mockUserFind).toHaveBeenCalledTimes(queries.length);
        expect(mockEmbedMeta).toHaveBeenCalledTimes(queries.length);
    });

    it('searches each query with its own vector', async () => {
        await searchBatched(queries);
        expect(new Set(denseVectors())).toEqual(new Set(queries.map((q) => `[${vectorFor(q).join(',')}]`)));
    });

    it('returns nothing, and searches and embeds nothing, for a reader without access to the project', async () => {
        mockProjectFind.mockResolvedValue(null);
        const results = await searchBatched(queries);
        expect(results.every((r) => Array.isArray(r) && r.length === 0)).toBe(true);
        expect(mockQueryRaw).not.toHaveBeenCalled();
        expect(mockEmbedBatchMeta).not.toHaveBeenCalled();
        expect(mockEmbedMeta).not.toHaveBeenCalled();
    });

    it.each([
        ['another reader', { userId: 'someone-else' }],
        ['another project', { projectId: 'proj-2' }]
    ])('ignores a batch prepared for %s and checks access itself', async (_, overrides) => {
        const batch = await prepareBatchRetrieval(queries, { userId: 'reader', projectId: 'proj-1' });
        mockProjectFind.mockClear();
        mockEmbedMeta.mockClear();
        await retrieveContext(queries[0], { ...base, ...overrides, batch, batchIndex: 0 });
        expect(mockProjectFind).toHaveBeenCalledTimes(1);
        expect(mockEmbedMeta).toHaveBeenCalledTimes(1);
    });

    it('embeds each query on its own when the batch embedding fails', async () => {
        mockEmbedBatchMeta.mockRejectedValue(new Error('embedding service down'));
        const results = await searchBatched(queries);
        expect(mockEmbedMeta).toHaveBeenCalledTimes(queries.length);
        expect(results.every((r) => r.length > 0)).toBe(true);
        expect(mockProjectFind).toHaveBeenCalledTimes(1);
    });

    it('embeds a second time, by the platform, for the pool when the reader indexes with their own key', async () => {
        mockUserFind.mockResolvedValue({ usePool: true, indexingProvider: 'GEMINI' });
        await searchBatched(queries);
        expect(mockEmbedBatchMeta).toHaveBeenCalledTimes(2);
        expect(mockEmbedBatchMeta).toHaveBeenCalledWith(queries, expect.objectContaining({ userId: null, organizationId: null }));
        expect(mockEmbedMeta).not.toHaveBeenCalled();
    });

    it('does nothing in mock mode', async () => {
        process.env.MOCK_AI = 'true';
        const batch = await prepareBatchRetrieval(queries, { userId: 'reader', projectId: 'proj-1' });
        expect(batch.scope).toBeNull();
        expect(mockProjectFind).not.toHaveBeenCalled();
        expect(mockEmbedBatchMeta).not.toHaveBeenCalled();
    });

    // Eval: whatever the reader's pool settings and however many queries, a batched search
    // issues the same SQL and returns the same chunks as searching query by query.
    it.each([
        ['pool off, one query', { usePool: false, indexingProvider: null }, 1],
        ['pool off, six queries', { usePool: false, indexingProvider: null }, 6],
        ['pool on, platform key', { usePool: true, indexingProvider: null }, 6],
        ['pool on, own key', { usePool: true, indexingProvider: 'GEMINI' }, 6],
        ['pool lookup fails', null, 6]
    ])('eval: same SQL and same results batched or not (%s)', async (_, user, count) => {
        const arrange = () => (user ? mockUserFind.mockResolvedValue(user) : mockUserFind.mockRejectedValue(new Error('db')));
        const list = queries.slice(0, count);

        arrange();
        const before = await searchOneByOne(list);
        const sqlBefore = issuedSql().sort();

        jest.clearAllMocks();
        arrange();
        const after = await searchBatched(list);
        const sqlAfter = issuedSql().sort();

        expect(sqlAfter).toEqual(sqlBefore);
        expect(after).toEqual(before);
    });
});
