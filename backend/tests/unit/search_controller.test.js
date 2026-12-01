import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockAnalysisFindMany = jest.fn();
const mockProjectFindMany = jest.fn();
const mockKnowledgeChunkFindMany = jest.fn();
const mockPrismaObj = {
    analysis: { findMany: mockAnalysisFindMany },
    project: { findMany: mockProjectFindMany },
    knowledgeChunk: { findMany: mockKnowledgeChunkFindMany },
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: mockPrismaObj,
}));

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    REDACTED_PATHS: [],
}));

const { globalSearch } = await import('../../src/controllers/searchController.js');

function makeReq(q, userId = 'user-1') {
    return { query: { q }, user: userId ? { userId } : undefined };
}

function makeRes() {
    return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
}

describe('globalSearch', () => {
    let next;

    beforeEach(() => {
        mockAnalysisFindMany.mockReset();
        mockProjectFindMany.mockReset();
        mockKnowledgeChunkFindMany.mockReset();
        next = jest.fn();
    });

    it('401s an unauthenticated request without touching the database', async () => {
        const res = makeRes();
        await globalSearch(makeReq('login', null), res, next);

        expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 401 }));
        expect(mockAnalysisFindMany).not.toHaveBeenCalled();
    });

    it('short-circuits an empty query to an empty result set without querying the database', async () => {
        const res = makeRes();
        await globalSearch(makeReq(''), res, next);

        expect(mockAnalysisFindMany).not.toHaveBeenCalled();
        expect(mockProjectFindMany).not.toHaveBeenCalled();
        expect(mockKnowledgeChunkFindMany).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            data: { query: '', total: 0, results: { analyses: [], projects: [], knowledgeChunks: [] } },
        }));
    });

    it('scopes every query to the authenticated user', async () => {
        mockAnalysisFindMany.mockResolvedValue([]);
        mockProjectFindMany.mockResolvedValue([]);
        mockKnowledgeChunkFindMany.mockResolvedValue([]);
        const res = makeRes();

        await globalSearch(makeReq('login', 'user-42'), res, next);

        const { analysisAccessWhere, projectAccessWhere } = await import('../../src/utils/ownership.js');
        const analysisAccess = analysisAccessWhere('user-42');
        expect(mockAnalysisFindMany.mock.calls[0][0].where.AND[0]).toEqual(analysisAccess);
        expect(mockProjectFindMany.mock.calls[0][0].where.AND[0]).toEqual(projectAccessWhere('user-42'));
        expect(mockKnowledgeChunkFindMany.mock.calls[0][0].where).toEqual({
            sourceAnalysis: analysisAccess,
            OR: expect.any(Array),
        });
    });

    it('formats results with a contextual snippet around the match', async () => {
        mockAnalysisFindMany.mockResolvedValue([{
            id: 'a1', title: 'Login System', version: 1, status: 'COMPLETED', resultQuality: 'FULL',
            createdAt: new Date('2026-01-01'), projectId: 'p1',
            inputText: 'A long requirements document describing a login flow with rate limiting for the platform.',
            project: { id: 'p1', name: 'Auth Platform' },
        }]);
        mockProjectFindMany.mockResolvedValue([{
            id: 'p1', name: 'Auth Platform', description: 'Login-related work', updatedAt: new Date('2026-01-02'),
            _count: { analyses: 3 },
        }]);
        mockKnowledgeChunkFindMany.mockResolvedValue([]);
        const res = makeRes();

        await globalSearch(makeReq('login flow'), res, next);

        const payload = res.json.mock.calls[0][0].data;
        expect(payload.total).toBe(2);
        expect(payload.results.analyses[0].snippet).toContain('login flow');
        expect(payload.results.analyses[0].projectName).toBe('Auth Platform');
        expect(payload.results.projects[0].analysisCount).toBe(3);
    });

    it('truncates an overlong query to 100 characters before querying', async () => {
        mockAnalysisFindMany.mockResolvedValue([]);
        mockProjectFindMany.mockResolvedValue([]);
        mockKnowledgeChunkFindMany.mockResolvedValue([]);
        const res = makeRes();

        await globalSearch(makeReq('x'.repeat(500)), res, next);

        const usedQuery = mockAnalysisFindMany.mock.calls[0][0].where.AND[1].OR[0].title.contains;
        expect(usedQuery).toHaveLength(100);
    });

    it('forwards a database failure to next() instead of throwing unhandled', async () => {
        const dbError = new Error('connection reset');
        mockAnalysisFindMany.mockRejectedValue(dbError);
        mockProjectFindMany.mockResolvedValue([]);
        mockKnowledgeChunkFindMany.mockResolvedValue([]);
        const res = makeRes();

        await globalSearch(makeReq('login'), res, next);

        expect(next).toHaveBeenCalledWith(dbError);
    });

    it('uses contentSearch FTS + pg_trgm SQL path on active KnowledgeChunks when $queryRaw is available', async () => {
        mockAnalysisFindMany.mockResolvedValue([]);
        mockProjectFindMany.mockResolvedValue([]);
        mockPrismaObj.$queryRaw = jest.fn().mockResolvedValue([
            { id: 'kc-1', type: 'FEATURE', content: { name: 'OAuth2 PKCE' }, chunkText: 'OAuth2 PKCE token flow', tags: ['auth'], qualityScore: 0.9, sourceAnalysisId: 'a1', analysisTitle: 'Auth SRS', projectId: 'p1', projectName: 'Core' }
        ]);
        try {
            const res = makeRes();
            await globalSearch(makeReq('OAuth2 PKCE', 'user-42'), res, next);

            expect(next).not.toHaveBeenCalled();
            expect(mockKnowledgeChunkFindMany).not.toHaveBeenCalled();
            expect(mockPrismaObj.$queryRaw).toHaveBeenCalledTimes(1);
            const sqlText = mockPrismaObj.$queryRaw.mock.calls[0][0].join('?');
            expect(sqlText).toContain('contentSearch');
            expect(sqlText).toContain('websearch_to_tsquery');
            expect(sqlText).toContain('"isActive" = true');
            const payload = res.json.mock.calls[0][0].data;
            expect(payload.results.knowledgeChunks).toHaveLength(1);
            expect(payload.results.knowledgeChunks[0].analysisTitle).toBe('Auth SRS');
        } finally {
            delete mockPrismaObj.$queryRaw;
        }
    });
});
