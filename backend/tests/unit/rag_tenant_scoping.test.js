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

        await retrieveContext('payment gateway', { userId: USER_ID, projectId: 'proj-1', limit: 5 });

        const { sql, values } = lastQuery();
        expect(sql).toMatch(/a\."userId"\s*=/);
        expect(sql).toMatch(/kc\."isActive"\s*=\s*true/);
        expect(sql).toMatch(/team_members/i);
        expect(values).toContain(USER_ID);
    });

    it('keeps a projectless personal search out of team and organization workspaces', async () => {
        const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');

        await retrieveContext('private notebook', { userId: USER_ID, projectId: null, limit: 5 });

        const { sql, values } = lastQuery();
        expect(sql).toMatch(/a\."projectId"\s+IS\s+NULL/);
        expect(sql).toMatch(/a\."userId"\s*=\s*\?/);
        expect(sql).toMatch(/SELECT id FROM "Project" WHERE "userId" = \? AND "teamId" IS NULL AND "organizationId" IS NULL/);
        expect(sql).not.toMatch(/team_members/i);
        expect(sql).not.toMatch(/organization_members/i);
        expect(values).toContain(USER_ID);
    });

    it('searches same-team projects while retaining the existing visibility ACL', async () => {
        mockProjectFindFirst.mockResolvedValueOnce({ id: 'proj-1', teamId: 'team-1', organizationId: null });
        const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');

        await retrieveContext('shared requirements', { userId: USER_ID, projectId: 'proj-1', limit: 5 });

        const { sql, values } = lastQuery();
        expect(sql).toMatch(/a\."projectId"\s+IN\s*\(\s*SELECT p\.id FROM "Project" p WHERE p\."teamId"\s*=/);
        expect(sql).toMatch(/team_members/i);
        expect(values).toContain('team-1');
        expect(values).toContain(USER_ID);
    });

    it('searches same-organization projects but intersects the existing role visibility', async () => {
        mockProjectFindFirst.mockResolvedValueOnce({ id: 'proj-1', teamId: null, organizationId: 'org-1' });
        const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');

        await retrieveContext('organization requirements', { userId: USER_ID, projectId: 'proj-1', limit: 5 });

        const { sql, values } = lastQuery();
        expect(sql).toMatch(/p\."organizationId" = \? AND p\."teamId" IS NULL/);
        expect(sql).toMatch(/organization_members/i);
        expect(sql).toMatch(/team_members/i);
        expect(values).toContain('org-1');
        expect(values).toContain(USER_ID);
    });

    const row = (id, similarity) => ({ id, type: 'FEATURE', content: { name: id }, similarity, qualityScore: 0.8 });
    const teamProject = { id: 'proj-1', teamId: 'team-1', organizationId: null };
    const fivePlaces = async () => {
        const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');
        return retrieveContext('same topic', { userId: USER_ID, projectId: 'proj-1', limit: 5, rerank: false });
    };

    it('searches this project on its own, then lets other projects take at most one place in five', async () => {
        mockProjectFindFirst.mockResolvedValueOnce(teamProject);
        mockQueryRaw
            .mockResolvedValueOnce([0.7, 0.69, 0.68, 0.67, 0.66].map((similarity, i) => row(`own${i}`, similarity)))
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([row('other0', 0.95), row('other1', 0.9)])
            .mockResolvedValueOnce([]);

        const results = await fivePlaces();

        expect(results.map((result) => result.id)).toEqual(['own0', 'own1', 'own2', 'own3', 'other0']);
        const [own, , other] = mockQueryRaw.mock.calls.map((call) => flattenSql(call[0], call.slice(1)));
        expect(own.sql).not.toMatch(/SELECT p\.id FROM "Project" p WHERE p\."teamId"/);
        expect(other.sql).toMatch(/SELECT p\.id FROM "Project" p WHERE p\."teamId"/);
        expect(other.sql).toMatch(/a\."projectId" <> \?/);
        expect(other.sql).toMatch(/team_members/i);
        expect(other.sql).toMatch(/NOT EXISTS \(\s*SELECT 1 FROM "project_members" pm/);
        expect(other.sql).toMatch(/SELECT "userId" FROM "team_members" WHERE "teamId" = \?/);
    });

    it('keeps this project\'s results when the search of the other projects fails', async () => {
        mockProjectFindFirst.mockResolvedValueOnce(teamProject);
        mockQueryRaw
            .mockResolvedValueOnce([row('own0', 0.7)])
            .mockResolvedValueOnce([])
            .mockRejectedValueOnce(new Error('statement timeout'))
            .mockRejectedValueOnce(new Error('statement timeout'));

        expect((await fivePlaces()).map((result) => result.id)).toEqual(['own0']);
    });

    it('keeps personal project retrieval confined to that project', async () => {
        mockProjectFindFirst.mockResolvedValueOnce({ id: 'personal-project', teamId: null, organizationId: null });
        const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');

        await retrieveContext('my project', { userId: USER_ID, projectId: 'personal-project', limit: 5 });

        const { sql, values } = lastQuery();
        expect(sql).toMatch(/a\."projectId"\s*=\s*\?/);
        expect(sql).not.toMatch(/SELECT p\.id FROM "Project" p WHERE p\."teamId"/);
        expect(values).toContain('personal-project');
    });

    it('looks up named requirement IDs in active finalized chunks before similarity results', async () => {
        const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');

        await retrieveContext('Please update FR-007', { userId: USER_ID, projectId: null, limit: 5 });

        const exact = mockQueryRaw.mock.calls.map((call) => flattenSql(call[0], call.slice(1)))
            .find(({ sql }) => sql.includes("kc.metadata->>'reqId' IN"));
        expect(exact).toBeDefined();
        expect(exact.sql).toMatch(/kc\."isActive"\s*=\s*true/);
        expect(exact.sql).toMatch(/a\."isFinalized"\s*=\s*true/);
        expect(exact.sql).toMatch(/DENSE_RANK\(\) OVER \(\s*PARTITION BY COALESCE\(a\."rootId", a\.id\), kc\.metadata->>'reqId'/);
        expect(exact.sql).toMatch(/a\."projectId" IS NULL AND a\."userId"/);
        expect(exact.sql).toMatch(/NOT EXISTS \(\s*SELECT 1 FROM "Analysis" newer/);
        expect(exact.values).toContain('FR-007');
        expect(exact.values).toContain(USER_ID);
    });

    it('looks up a named ID in this project only, one row per document', async () => {
        mockProjectFindFirst.mockResolvedValueOnce({ id: 'proj-1', teamId: 'team-1', organizationId: null });
        const { retrieveContext } = await import('../../src/services/knowledge/ragService.js');

        await retrieveContext('Update URS-001', { userId: USER_ID, projectId: 'proj-1', limit: 5 });

        const exact = mockQueryRaw.mock.calls.map((call) => flattenSql(call[0], call.slice(1)))
            .find(({ sql }) => sql.includes("kc.metadata->>'reqId' IN"));
        expect(exact.sql).toMatch(/PARTITION BY COALESCE\(a\."rootId", a\.id\), kc\.metadata->>'reqId'/);
        expect(exact.sql).not.toMatch(/SELECT p\.id FROM "Project" p WHERE p\."teamId"/);
        expect(exact.values).toContain('proj-1');
    });

    it('loads a prior finalized version directly under the same workspace visibility predicate', async () => {
        const { retrieveDirectAnalysisChunks } = await import('../../src/services/knowledge/ragService.js');

        await retrieveDirectAnalysisChunks({ userId: USER_ID, projectId: 'proj-1', rootId: 'root-1' });

        const { sql, values } = lastQuery();
        expect(sql).toMatch(/a\."isFinalized"\s*=\s*true/);
        expect(sql).toMatch(/ORDER BY a\.version DESC LIMIT 1/);
        expect(sql).toMatch(/EXISTS \(SELECT 1 FROM "KnowledgeChunk" k WHERE k\."sourceAnalysisId" = a\.id AND k\."isActive" = true\)/);
        expect(sql).not.toMatch(/SELECT p\.id FROM "Project" p WHERE p\."teamId"/);
        expect(sql).toMatch(/a\."projectId"\s*=\s*\?/);
        expect(sql).toMatch(/team_members/i);
        expect(values).toContain('root-1');
        expect(values).toContain(USER_ID);
    });

    it('loads linked completed documents by source analysis ID under the same workspace ACL', async () => {
        const { retrieveDirectAnalysisChunks } = await import('../../src/services/knowledge/ragService.js');

        await retrieveDirectAnalysisChunks({ userId: USER_ID, projectId: 'proj-1', sourceAnalysisIds: ['linked-analysis'] });

        const { sql, values } = lastQuery();
        expect(sql).toMatch(/a\."isFinalized"\s*=\s*true/);
        expect(sql).toMatch(/kc\."isActive"\s*=\s*true/);
        expect(sql).toMatch(/a\.id IN \(/);
        expect(sql).toMatch(/team_members/i);
        expect(values).toContain('linked-analysis');
        expect(values).toContain(USER_ID);
    });

    it('ranks requirement and table rows before other direct chunks and allows up to 200 rows per source', async () => {
        const { retrieveDirectAnalysisChunks } = await import('../../src/services/knowledge/ragService.js');

        await retrieveDirectAnalysisChunks({ userId: USER_ID, projectId: 'proj-1', rootId: 'root-1' });

        const { sql } = lastQuery();
        expect(sql).toMatch(/ORDER BY CASE\s+WHEN kc\.metadata->>'kind' = 'requirement' OR kc\.type = 'TABLE_ROW' THEN 0\s+ELSE 1\s+END ASC, kc\."chunkIndex" ASC/);
        expect(sql).toMatch(/context\.source_rank <= \?/);
        expect(lastQuery().values).toContain(200);
        expect(sql).toMatch(/Documents above 200 active chunks retain requirement\/table rows first/);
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

describe('retrieveNamedRequirements', () => {
    const index = [
        { id: 'c-urs', reqId: 'URS-002', upstreamIds: null, kind: 'requirement', lineage: 'urs' },
        { id: 'c-frs', reqId: 'FRS-002', upstreamIds: ['URS-002'], kind: 'requirement', lineage: 'frs' },
        { id: 'c-ds', reqId: 'DS-002', upstreamIds: ['FRS-002'], kind: 'requirement', lineage: 'ds' }
    ];
    const full = index.map((row) => ({ id: row.id, content: { id: row.reqId }, source_title: 'Stock', sourceAnalysisId: row.lineage }));
    const load = async () => (await import('../../src/services/knowledge/ragService.js')).retrieveNamedRequirements;
    const queries = () => mockQueryRaw.mock.calls.map((call) => flattenSql(call[0], call.slice(1)));

    it('returns the named row and everything linked to it, from this project only', async () => {
        mockProjectFindFirst.mockResolvedValueOnce({ id: 'proj-1', teamId: 'team-1', organizationId: null });
        mockQueryRaw.mockResolvedValueOnce(index).mockResolvedValueOnce(full);

        const rows = await (await load())({ userId: USER_ID, projectId: 'proj-1', text: 'Change URS-002 please' });

        expect(rows.map((r) => r.id)).toEqual(['c-urs', 'c-frs', 'c-ds']);
        expect(rows[0]).toMatchObject({ exactRequirementMatch: true, sameProject: true, sourceTitle: 'Stock' });
        expect(rows.slice(1).every((r) => r.contextCategory === 'depends' && !r.exactRequirementMatch)).toBe(true);
        for (const { sql, values } of queries()) {
            expect(sql).toMatch(/a\."projectId"\s*=\s*\?|\?::text IS NULL OR a\."projectId" = \?::text/);
            expect(sql).toMatch(/kc\."isActive" = true/);
            expect(sql).not.toMatch(/SELECT p\.id FROM "Project" p WHERE p\."teamId"/);
            expect(values).toContain('proj-1');
        }
        expect(queries()[0].sql).toMatch(/a\."isFinalized" = true/);
    });

    it('returns only the named rows for loose documents, which have no project to link within', async () => {
        mockQueryRaw.mockResolvedValueOnce(index).mockResolvedValueOnce(full);

        const rows = await (await load())({ userId: USER_ID, text: 'Change URS-002' });

        expect(rows.map((r) => r.id)).toEqual(['c-urs']);
        expect(queries()[0].sql).toMatch(/a\."projectId" IS NULL AND a\."userId"/);
    });

    it('asks nothing without an ID, and nothing for a project the caller cannot open', async () => {
        const find = await load();
        expect(await find({ userId: USER_ID, projectId: 'proj-1', text: 'no identifiers here' })).toEqual([]);
        mockProjectFindFirst.mockResolvedValueOnce(null);
        expect(await find({ userId: USER_ID, projectId: 'proj-9', text: 'URS-002' })).toEqual([]);
        expect(mockQueryRaw).not.toHaveBeenCalled();
    });

    it('returns nothing, without throwing, when the database fails', async () => {
        mockQueryRaw.mockRejectedValueOnce(new Error('statement timeout'));

        expect(await (await load())({ userId: USER_ID, text: 'URS-002' })).toEqual([]);
    });
});
