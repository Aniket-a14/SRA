import { describe, it, expect, jest, beforeEach } from '@jest/globals';

/**
 * The reuse corpus is one user's own library, not a shared one.
 *
 * All three retrieval paths searched `KnowledgeChunk`/`Analysis` across every account.
 * `retrieveContext` is the one that mattered most: it runs on every analysis, returns the
 * requirement text plus `source_title` (the owning project's *name*), and feeds both into
 * the Architect and Developer prompts — so one customer's finalized specification could be
 * reproduced, attributed, into a document generated for another. No attacker involved; it
 * was the feature working as written.
 *
 * These assert on the SQL actually handed to Prisma, because the filter is the fix. A test
 * that only checked returned rows would pass against a query with no WHERE clause at all,
 * since the mock decides what comes back.
 */

const mockQueryRaw = jest.fn().mockResolvedValue([]);
const mockProjectFindFirst = jest.fn().mockResolvedValue({ id: 'proj-1' });

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $queryRaw: mockQueryRaw,
        project: { findFirst: mockProjectFindFirst }
    }
}));

jest.unstable_mockModule('../../src/services/knowledge/embeddingService.js', () => ({
    embedText: jest.fn().mockResolvedValue(new Array(768).fill(0.1))
}));

jest.unstable_mockModule('../../src/services/knowledge/graphService.js', () => ({
    traverseGraph: jest.fn().mockResolvedValue('')
}));

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
    REDACTED_PATHS: []
}));

const USER_ID = 'user-owner';

/**
 * Prisma tagged-template calls arrive as `(stringsArray, ...values)`. Nested `Prisma.sql`
 * composition places child `{ strings, values }` objects inside `values`, which Prisma's
 * runtime flattens before binding parameters. Flatten them here for inspection.
 */
const flattenSql = (strings, values) => {
    const outValues = [];
    let sql = '';
    for (let i = 0; i < strings.length; i++) {
        sql += strings[i];
        if (i < values.length) {
            const val = values[i];
            if (val && Array.isArray(val.strings) && Array.isArray(val.values)) {
                const nested = flattenSql(val.strings, val.values);
                sql += nested.sql;
                outValues.push(...nested.values);
            } else {
                sql += '?';
                outValues.push(val);
            }
        }
    }
    return { sql, values: outValues };
};

const lastQuery = () => {
    const call = mockQueryRaw.mock.calls.at(-1);
    return flattenSql(call[0], call.slice(1));
};

const denseQuery = () => {
    const call = mockQueryRaw.mock.calls[0];
    return flattenSql(call[0], call.slice(1));
};

beforeEach(() => {
    jest.clearAllMocks();
    mockQueryRaw.mockResolvedValue([]);
    mockProjectFindFirst.mockResolvedValue({ id: 'proj-1' });
    // MOCK_AI short-circuits retrieveContext before it reaches SQL.
    delete process.env.MOCK_AI;
});

describe('retrieveContext', () => {
    it('constrains the search to the requesting user, active chunks, and team ACL as bound parameters', async () => {
        const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');

        await retrieveContext('payment gateway', { userId: USER_ID, projectId: null, limit: 5 });

        const { sql, values } = lastQuery();
        expect(sql).toMatch(/a\."userId"\s*=/);
        expect(sql).toMatch(/kc\."isActive"\s*=\s*true/);
        expect(sql).toMatch(/team_members/i);
        expect(values).toContain(USER_ID);
    });

    it('fails closed with empty results and zero SQL queries when explicit projectId access is denied', async () => {
        mockProjectFindFirst.mockResolvedValueOnce(null);
        const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');

        const result = await retrieveContext('payment gateway', { userId: USER_ID, projectId: 'foreign-proj', limit: 5 });

        expect(result).toEqual([]);
        expect(mockQueryRaw).not.toHaveBeenCalled();
    });

    it('enforces matching embeddingModel filter on dense vector queries while keeping lexical search cross-model', async () => {
        const prevModel = process.env.TEI_EMBEDDING_MODEL;
        process.env.TEI_EMBEDDING_MODEL = 'bge-base-en-v1.5';
        try {
            const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');
            await retrieveContext('payment gateway', { userId: USER_ID, projectId: null, limit: 5 });
            const dense = denseQuery();
            expect(dense.sql).toMatch(/kc\."embeddingModel"\s*=/);
            expect(dense.sql).not.toMatch(/kc\."embeddingModel"\s+IS\s+NULL/);
            expect(dense.values).toContain('bge-base-en-v1.5');
            const sparse = lastQuery();
            expect(sparse.sql).not.toMatch(/kc\."embeddingModel"/);
        } finally {
            if (prevModel === undefined) delete process.env.TEI_EMBEDDING_MODEL;
            else process.env.TEI_EMBEDDING_MODEL = prevModel;
        }
    });

    it('throws rather than searching every account when no user is given', async () => {
        const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');

        await expect(retrieveContext('payment gateway', {})).rejects.toThrow(/userId/);
        expect(mockQueryRaw).not.toHaveBeenCalled();
    });

    it('rejects the old positional signature instead of silently mis-scoping', async () => {
        const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');

        // Was `retrieveContext(query, projectId, limit)`. A call site left un-migrated
        // passes a projectId string where the options object belongs — it must fail, not
        // quietly run unscoped.
        await expect(retrieveContext('query', 'some-project-id')).rejects.toThrow(/userId/);
        expect(mockQueryRaw).not.toHaveBeenCalled();
    });
});

describe('searchGoldStandardFragments', () => {
    it('joins through Analysis to constrain suggestions to the caller', async () => {
        const { searchGoldStandardFragments } = await import('../../src/services/knowledge/ragService.js');

        await searchGoldStandardFragments('login flow', null, USER_ID);

        const { sql, values } = lastQuery();
        expect(sql).toMatch(/JOIN "Analysis"/);
        expect(sql).toMatch(/a\."userId"\s*=/);
        expect(sql).toMatch(/a\."isFinalized"\s*=\s*true/);
        expect(sql).toMatch(/kc\."isActive"\s*=\s*true/);
        expect(sql).toMatch(/team_members/i);
        expect(values).toContain(USER_ID);
    });

    it('offers requirement and feature statements only, never rows, prose or diagrams', async () => {
        const { searchGoldStandardFragments } = await import('../../src/services/knowledge/ragService.js');

        await searchGoldStandardFragments('login flow', null, USER_ID);

        // Chunks written before `kind` existed are all requirements, hence the default.
        expect(lastQuery().sql).toMatch(/COALESCE\(kc\.metadata->>'kind', 'requirement'\) IN \('requirement', 'feature'\)/);
    });

    it('throws without a caller', async () => {
        const { searchGoldStandardFragments } = await import('../../src/services/knowledge/ragService.js');

        await expect(searchGoldStandardFragments('login flow', null)).rejects.toThrow(/userId/);
        expect(mockQueryRaw).not.toHaveBeenCalled();
    });
});

describe('findReuseCandidate', () => {
    it('only ever matches the caller\'s own finalized analyses', async () => {
        const { findReuseCandidate } = await import('../../src/services/knowledge/reuseService.js');

        await findReuseCandidate('a booking system', USER_ID);

        const { sql, values } = lastQuery();
        expect(sql).toMatch(/"userId"\s*=/);
        expect(values).toContain(USER_ID);
    });

    it('throws without a caller', async () => {
        const { findReuseCandidate } = await import('../../src/services/knowledge/reuseService.js');

        await expect(findReuseCandidate('a booking system')).rejects.toThrow(/userId/);
    });
});
