import { jest, describe, it, expect, beforeEach } from '@jest/globals';

/**
 * retrieveContext and the shared pool. What must hold:
 *  - pool off (reader switch, org policy, lookup failure): the SQL is exactly the pre-pool query
 *  - pool on: it is an additional source OR-ed with the reader's own visibility, and nothing else
 *  - a pooled row reaches the caller without a title or analysis id, so neither can land in a
 *    prompt, a log or a checkpoint under the reader's name
 *  - reuse suggestions and chunk search never see the pool
 */

const mockQueryRaw = jest.fn().mockResolvedValue([]);
const mockUserFind = jest.fn();
const mockOrgFind = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $queryRaw: mockQueryRaw,
        project: { findFirst: jest.fn().mockResolvedValue({ id: 'proj-1' }) },
        user: { findUnique: mockUserFind },
        organization: { findUnique: mockOrgFind }
    }
}));
jest.unstable_mockModule('../../src/services/knowledge/embeddingService.js', () => ({
    embedText: jest.fn().mockResolvedValue(new Array(768).fill(0.1))
}));
jest.unstable_mockModule('../../src/services/knowledge/graphService.js', () => ({ traverseGraph: jest.fn().mockResolvedValue('') }));
jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
    REDACTED_PATHS: []
}));

const flatten = (strings, values) => {
    let sql = '';
    for (let i = 0; i < strings.length; i++) {
        sql += strings[i];
        if (i < values.length) {
            const v = values[i];
            sql += v && Array.isArray(v.strings) ? flatten(v.strings, v.values) : '?';
        }
    }
    return sql.replace(/\s+/g, ' ');
};
const queries = () => mockQueryRaw.mock.calls.map((c) => flatten(c[0], c.slice(1)));

const row = (over = {}) => ({
    id: 'c1', hash: 'h1', type: 'REQUIREMENT', content: { text: 'x' }, chunkText: 'x', tags: [],
    qualityScore: 0.9, sourceAnalysisId: 'an-1', similarity: 0.9, source_title: 'Acme Payments', from_pool: false, ...over
});

const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');
const opts = { userId: 'reader', projectId: null, limit: 5, rerank: false };

beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.MOCK_AI;
    mockQueryRaw.mockResolvedValue([]);
    mockUserFind.mockResolvedValue({ usePool: true });
    mockOrgFind.mockResolvedValue({ policies: {} });
});

describe('retrieveContext with the pool', () => {
    it('adds the pool as a second source OR-ed with own visibility, in both dense and sparse queries', async () => {
        await retrieveContext('payment gateway', opts);
        const all = queries();
        expect(all.length).toBeGreaterThanOrEqual(2);
        for (const sql of all) {
            expect(sql).toContain('kc."sharedPool" = true');
            expect(sql).toMatch(/\) OR \( kc\."sharedPool" = true/);
            expect(sql).toContain('as from_pool');
            expect(sql).toMatch(/\(\s*\(\s*\(\?::text IS NULL OR a\."projectId"/);
        }
    });

    it.each([
        ['the reader turned it off', () => mockUserFind.mockResolvedValue({ usePool: false })],
        ['the lookup throws', () => mockUserFind.mockRejectedValue(new Error('db'))]
    ])('leaves the query exactly as before when %s', async (_n, arrange) => {
        arrange();
        await retrieveContext('payment gateway', opts);
        for (const sql of queries()) {
            expect(sql).not.toContain('sharedPool');
            expect(sql).toContain('false as from_pool');
        }
    });

    it('is off for a draft inside an organization that disabled it', async () => {
        mockOrgFind.mockResolvedValue({ policies: { allowSharedKnowledge: false } });
        await retrieveContext('payment gateway', { ...opts, organizationId: 'org-1' });
        for (const sql of queries()) expect(sql).not.toContain('sharedPool');
    });

    it('is on inside an organization that did not disable it', async () => {
        await retrieveContext('payment gateway', { ...opts, organizationId: 'org-1' });
        expect(queries().every((sql) => sql.includes('kc."sharedPool" = true'))).toBe(true);
    });

    it('returns a pooled row with no title and no analysis id, and marks it', async () => {
        mockQueryRaw.mockResolvedValue([row({ from_pool: true })]);
        const [chunk] = await retrieveContext('payment gateway', opts);
        expect(chunk.sourceTitle).toBeNull();
        expect(chunk.sourceAnalysisId).toBeNull();
        expect(chunk.fromPool).toBe(true);
        expect(JSON.stringify(chunk)).not.toContain('Acme Payments');
        expect(JSON.stringify(chunk)).not.toContain('an-1');
    });

    it('treats a NULL or missing from_pool as pooled (own visibility is three-valued), so nothing leaks', async () => {
        for (const flag of [null, undefined]) {
            mockQueryRaw.mockResolvedValue([row({ from_pool: flag })]);
            const [chunk] = await retrieveContext('payment gateway', opts);
            expect(chunk.sourceTitle).toBeNull();
            expect(chunk.sourceAnalysisId).toBeNull();
            expect(chunk.fromPool).toBe(true);
        }
    });

    it('asks Postgres for a definite answer: own visibility IS NOT TRUE', async () => {
        await retrieveContext('payment gateway', opts);
        for (const sql of queries()) expect(sql).toMatch(/\) IS NOT TRUE\) as from_pool/);
    });

    it('keeps title and analysis id on the reader\'s own rows', async () => {
        mockQueryRaw.mockResolvedValue([row()]);
        const [chunk] = await retrieveContext('payment gateway', opts);
        expect(chunk.sourceTitle).toBe('Acme Payments');
        expect(chunk.sourceAnalysisId).toBe('an-1');
        expect(chunk.fromPool).toBeUndefined();
    });

    it('formats a pooled chunk without any "(from ...)" attribution', async () => {
        mockQueryRaw.mockResolvedValue([row({ from_pool: true })]);
        const { formatRagContext } = await import('../../src/services/knowledge/ragService.js');
        const text = await formatRagContext(await retrieveContext('payment gateway', opts));
        expect(text).toContain('REFERENCE 1');
        expect(text).not.toContain('(from ');
        expect(text).not.toContain('Acme Payments');
    });

    it('does not widen an explicit project scope for own work: the pool branch is separate', async () => {
        await retrieveContext('payment gateway', { ...opts, projectId: 'proj-1' });
        const dense = queries()[0];
        const where = dense.slice(dense.indexOf('WHERE kc.embedding IS NOT NULL'));
        const [ownHalf, poolHalf] = where.split('kc."sharedPool" = true');
        expect(ownHalf).toContain('a."projectId" = ?::text');
        expect(poolHalf).not.toContain('?::text IS NULL OR a."projectId"');
    });
});

describe('the pool stays out of reuse and chunk search', () => {
    it('searchGoldStandardFragments never reads the pool', async () => {
        const { searchGoldStandardFragments } = await import('../../src/services/knowledge/ragService.js');
        await searchGoldStandardFragments('login flow', null, 'reader');
        for (const sql of queries()) expect(sql).not.toContain('sharedPool');
    });
});
