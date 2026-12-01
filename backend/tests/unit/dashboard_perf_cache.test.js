import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockMget = jest.fn();
const mockGet = jest.fn();
const mockEval = jest.fn();
const mockIncr = jest.fn();
const mockDel = jest.fn();
const mockSet = jest.fn();

const mockRedis = {
    mget: mockMget,
    get: mockGet,
    eval: mockEval,
    incr: mockIncr,
    del: mockDel,
    set: mockSet,
};

const mockProjectFindMany = jest.fn();
const mockProjectCreate = jest.fn();
const mockProjectUpdate = jest.fn();
const mockTeamFindMany = jest.fn();
const mockTeamCreate = jest.fn();
const mockAnalysisFindUnique = jest.fn();
const mockProjectFindUnique = jest.fn();
const mockTeamFindUnique = jest.fn();

const mockPrisma = {
    project: {
        findMany: mockProjectFindMany,
        create: mockProjectCreate,
        update: mockProjectUpdate,
        findUnique: mockProjectFindUnique,
    },
    team: {
        findMany: mockTeamFindMany,
        create: mockTeamCreate,
        findUnique: mockTeamFindUnique,
    },
    analysis: {
        findUnique: mockAnalysisFindUnique,
    },
    $transaction: jest.fn(async (fn) => fn({
        team: { create: mockTeamCreate },
        teamMember: { create: jest.fn() },
    })),
};

jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: () => mockRedis,
}));
jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: mockPrisma,
}));

const { getProjects, createProject } = await import('../../src/controllers/projectController.js');
const { listTeams } = await import('../../src/services/teamService.js');
const { getAnalysis } = await import('../../src/controllers/analysisController.js');

const makeRes = () => {
    const res = {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
    };
    return res;
};

describe('Dashboard Performance Caching & Compact Analysis Envelope', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockIncr.mockResolvedValue(2);
        mockDel.mockResolvedValue(1);
        mockEval.mockResolvedValue('OK');
    });

    it('serves getProjects from Redis cache on hit without querying Postgres', async () => {
        const cachedList = [{ id: 'p1', name: 'Cached Project', _count: { analyses: 3, members: 1 } }];
        mockMget.mockResolvedValueOnce(['1', JSON.stringify(cachedList)]);

        const res = makeRes();
        await getProjects({ user: { userId: 'u1' }, query: {} }, res, jest.fn());

        expect(mockMget).toHaveBeenCalledWith('user:projects:ver:u1', 'user:projects:v1:u1');
        expect(mockProjectFindMany).not.toHaveBeenCalled();
        expect(res.body.data).toEqual(cachedList);
    });

    it('queries explicit summary fields omitting settings on cache miss and writes via CAS', async () => {
        mockMget.mockResolvedValueOnce([null, null]);
        mockProjectFindMany.mockResolvedValueOnce([
            {
                id: 'p1',
                name: 'Alpha',
                description: 'Desc',
                userId: 'u1',
                teamId: null,
                createdAt: new Date('2026-01-01T00:00:00Z'),
                updatedAt: new Date('2026-01-02T00:00:00Z'),
                members: [],
                team: null,
                _count: { analyses: 2, members: 0 },
            },
        ]);

        const res = makeRes();
        await getProjects({ user: { userId: 'u1' }, query: {} }, res, jest.fn());

        const callArg = mockProjectFindMany.mock.calls[0][0];
        expect(callArg.select).toBeDefined();
        expect(callArg.select.settings).toBeUndefined();
        expect(mockEval).toHaveBeenCalledWith(
            expect.any(String),
            2,
            'user:projects:ver:u1',
            'user:projects:v1:u1',
            '',
            expect.any(String),
            '3600'
        );
        expect(res.body.data[0].name).toBe('Alpha');
    });

    it('invalidates dashboard caches when creating a project', async () => {
        mockProjectCreate.mockResolvedValueOnce({
            id: 'p2',
            name: 'New Proj',
            userId: 'u1',
            teamId: null,
            team: null,
            _count: { analyses: 0, members: 0 },
        });

        const res = makeRes();
        await createProject({ user: { userId: 'u1' }, body: { name: 'New Proj' } }, res, jest.fn());

        expect(mockDel).toHaveBeenCalledWith('user:projects:v1:u1');
        expect(mockDel).toHaveBeenCalledWith('user:analyses:v2:u1');
        expect(mockDel).toHaveBeenCalledWith('user:teams:v1:u1');
    });

    it('coalesces concurrent cache-miss listTeams loads and returns from cache when warm', async () => {
        const cachedTeams = [{ id: 't1', name: 'Platform' }];
        mockMget.mockResolvedValueOnce(['3', JSON.stringify(cachedTeams)]);

        const warm = await listTeams('u1');
        expect(warm).toEqual(cachedTeams);
        expect(mockTeamFindMany).not.toHaveBeenCalled();

        mockMget.mockResolvedValueOnce([null, null]).mockResolvedValueOnce([null, null]);
        let releaseQuery;
        const gate = new Promise((r) => { releaseQuery = r; });
        mockTeamFindMany.mockImplementationOnce(async () => {
            await gate;
            return [{ id: 't2', name: 'Core', ownerId: 'u1', owner: {}, members: [], _count: { members: 1, projects: 0 } }];
        });

        const pA = listTeams('u1');
        const pB = listTeams('u1');
        releaseQuery();
        const [a, b] = await Promise.all([pA, pB]);
        expect(mockTeamFindMany).toHaveBeenCalledTimes(1);
        expect(a[0].id).toBe('t2');
        expect(b[0].id).toBe('t2');
    });

    it('omits duplicate resultJson on GET /analyze/:id?view=compact for COMPLETED analyses', async () => {
        const baseAnalysis = {
            id: 'a1',
            userId: 'u1',
            projectId: null,
            title: 'Spec',
            status: 'COMPLETED',
            resultQuality: 'FULL',
            version: 1,
            rootId: 'a1',
            parentId: null,
            isFinalized: false,
            metadata: {},
            createdAt: new Date('2026-01-01T00:00:00Z'),
            updatedAt: new Date('2026-01-01T00:00:00Z'),
            inputText: 'build app',
            resultJson: { projectTitle: 'Spec', introduction: { purpose: 'test' } },
        };
        mockAnalysisFindUnique.mockResolvedValue(baseAnalysis);

        const compactRes = makeRes();
        await getAnalysis({ params: { id: 'a1' }, query: { view: 'compact' }, user: { userId: 'u1' } }, compactRes, jest.fn());
        expect(compactRes.body.data.projectTitle).toBe('Spec');
        expect(compactRes.body.data).not.toHaveProperty('resultJson');

        const fullRes = makeRes();
        await getAnalysis({ params: { id: 'a1' }, query: {}, user: { userId: 'u1' } }, fullRes, jest.fn());
        expect(fullRes.body.data.resultJson).toEqual(baseAnalysis.resultJson);
    });
});
