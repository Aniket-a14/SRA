import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockGraphNodeFindMany = jest.fn();
const mockGraphNodeCreateManyAndReturn = jest.fn();
const mockGraphEdgeFindMany = jest.fn();
const mockGraphEdgeUpdateMany = jest.fn();
const mockGraphEdgeCreateMany = jest.fn();
const mockAssertProjectAccess = jest.fn();
const mockAssertAnalysisAccess = jest.fn();
const mockEnqueueGraphExtraction = jest.fn();
const mockAssertWithinQuota = jest.fn();
const mockResolveProviderForUser = jest.fn();

const mockTx = {
    graphNode: {
        findMany: mockGraphNodeFindMany,
        createManyAndReturn: mockGraphNodeCreateManyAndReturn,
    },
    graphEdge: {
        findMany: mockGraphEdgeFindMany,
        updateMany: mockGraphEdgeUpdateMany,
        createMany: mockGraphEdgeCreateMany,
    },
};

const mockPrisma = {
    $transaction: jest.fn(async (fn) => fn(mockTx)),
    graphNode: { findMany: mockGraphNodeFindMany },
    graphEdge: { findMany: mockGraphEdgeFindMany },
    analysis: { findUnique: jest.fn() },
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    TEAM_ROLE_RANK: {},
    PROJECT_ROLE_RANK: {},
    hasMinimumTeamRole: jest.fn(() => true),
    teamRoleToProjectRole: jest.fn(() => 'OWNER'),
    computeTeamCapabilities: jest.fn(() => ({})),
    computeProjectCapabilities: jest.fn(() => ({})),
    assertProjectAccess: mockAssertProjectAccess,
    assertProjectCapability: jest.fn(),
    resolveProjectAccess: jest.fn(),
    resolveTeamAccess: jest.fn(),
    assertTeamAccess: jest.fn(),
    evaluateProjectAccess: jest.fn(),
    projectAccessWhere: jest.fn(() => ({})),
    resolveAnalysisAccess: jest.fn(),
    assertAnalysisAccess: mockAssertAnalysisAccess,
    assertAnalysisCapability: jest.fn(),
    invalidateProjectMembersCaches: jest.fn(),
    invalidateTeamMembersCaches: jest.fn(),
    analysisAccessWhere: jest.fn(() => ({})),
    analysisVisibilitySql: jest.fn(() => ({})),
    assertOwned: jest.fn(),
}));
jest.unstable_mockModule('../../src/services/queueService.js', () => ({
    addAnalysisJob: jest.fn(),
    getJobStatus: jest.fn(),
    resumeAnalysisJob: jest.fn(),
    enqueueContinuation: jest.fn(),
    enqueueKnowledgeBackfill: jest.fn(),
    enqueueGraphExtraction: mockEnqueueGraphExtraction,
}));
jest.unstable_mockModule('../../src/services/quotaService.js', () => ({
    MAX_CONCURRENT_ANALYSES: 10,
    MAX_DAILY_ANALYSES: 50,
    assertWithinQuota: mockAssertWithinQuota,
}));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderKey: jest.fn(),
    resolveProviderForUser: mockResolveProviderForUser,
    asAiSettings: jest.fn(() => ({})),
    listProviderKeys: jest.fn(async () => []),
    upsertProviderKey: jest.fn(),
    refreshProviderModels: jest.fn(),
    deleteProviderKey: jest.fn(),
}));

const { storeGraph, getFullProjectGraph } = await import('../../src/services/knowledge/graphService.js');
const { extractAnalysisGraph } = await import('../../src/controllers/analysisController.js');
const { projectGraphQuerySchema } = await import('../../src/utils/validationSchemas.js');

describe('Knowledge Graph Service v2 & Extraction API', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockAssertProjectAccess.mockResolvedValue({ role: 'OWNER' });
        mockAssertWithinQuota.mockResolvedValue(undefined);
        mockResolveProviderForUser.mockResolvedValue({ provider: 'GEMINI', apiKey: 'test-key' });
        mockEnqueueGraphExtraction.mockResolvedValue({ queued: true, messageId: 'msg-123' });
    });

    it('reactivates existing matching edges during storeGraph instead of stranding them inactive', async () => {
        mockGraphNodeFindMany.mockResolvedValue([
            { id: 'n1', name: 'Commuter', type: 'ACTOR', projectId: 'p1' },
            { id: 'n2', name: 'Tap In', type: 'FEATURE', projectId: 'p1' },
        ]);
        mockGraphEdgeFindMany.mockResolvedValue([
            { id: 'e1', sourceId: 'n1', targetId: 'n2', relation: 'USES', isActive: false, sourceAnalysisId: 'a0' },
        ]);

        await storeGraph(
            {
                nodes: [
                    { name: 'Commuter', type: 'ACTOR' },
                    { name: 'Tap In', type: 'FEATURE' },
                ],
                edges: [{ source: 'Commuter', target: 'Tap In', relation: 'USES' }],
            },
            'p1',
            mockPrisma,
            'a1'
        );

        expect(mockGraphEdgeUpdateMany).toHaveBeenCalledWith({
            where: { id: { in: ['e1'] } },
            data: { isActive: true, projectId: 'p1', sourceAnalysisId: 'a1' },
        });
        expect(mockGraphEdgeCreateMany).not.toHaveBeenCalled();
    });

    it('filters getFullProjectGraph to active edges, optional analysisId scope, and computes degree/stats', async () => {
        mockGraphNodeFindMany.mockResolvedValue([
            { id: 'n1', name: 'Commuter', type: 'ACTOR', projectId: 'p1' },
            { id: 'n2', name: 'Tap In', type: 'FEATURE', projectId: 'p1' },
            { id: 'n3', name: 'Old Node', type: 'SYSTEM', projectId: 'p1' },
        ]);
        mockGraphEdgeFindMany.mockResolvedValue([
            {
                id: 'e1',
                sourceId: 'n1',
                targetId: 'n2',
                relation: 'USES',
                isActive: true,
                sourceAnalysisId: 'a1',
                source: { name: 'Commuter', type: 'ACTOR' },
                target: { name: 'Tap In', type: 'FEATURE' },
            },
        ]);

        const result = await getFullProjectGraph('p1', 'u1', { analysisId: 'a1' });

        expect(mockGraphEdgeFindMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    sourceId: { in: ['n1', 'n2', 'n3'] },
                    isActive: true,
                    sourceAnalysisId: 'a1',
                }),
            })
        );
        expect(result.nodes.map((n) => n.id)).toEqual(['n1', 'n2']);
        expect(result.nodes[0]).toMatchObject({ id: 'n1', inDegree: 0, outDegree: 1 });
        expect(result.nodes[1]).toMatchObject({ id: 'n2', inDegree: 1, outDegree: 0 });
        expect(result.stats).toEqual({
            nodeCount: 2,
            edgeCount: 1,
            byType: { ACTOR: 1, FEATURE: 1 },
            byRelation: { USES: 1 },
            scopedAnalysisId: 'a1',
        });
    });

    it('validates optional analysisId GUID on projectGraphQuerySchema', () => {
        const pid = '11111111-1111-4111-8111-111111111111';
        const aid = '22222222-2222-4222-8222-222222222222';
        expect(projectGraphQuerySchema.safeParse({ params: { id: pid }, query: { analysisId: aid } }).success).toBe(true);
        expect(projectGraphQuerySchema.safeParse({ params: { id: pid }, query: { analysisId: 'bad-id' } }).success).toBe(false);
    });

    it('dispatches on-demand graph extraction in extractAnalysisGraph and rejects unlinked analyses', async () => {
        mockAssertAnalysisAccess.mockResolvedValueOnce({
            analysis: { id: 'a1', projectId: null, metadata: {} },
        });
        const nextErr = jest.fn();
        await extractAnalysisGraph(
            { params: { id: 'a1' }, user: { userId: 'u1' } },
            { status: jest.fn().mockReturnThis(), json: jest.fn() },
            nextErr
        );
        expect(nextErr.mock.calls[0][0].statusCode).toBe(400);

        mockAssertAnalysisAccess.mockResolvedValueOnce({
            analysis: { id: 'a1', projectId: 'p1', metadata: { promptSettings: { modelProvider: 'GEMINI' } } },
        });
        const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
        await extractAnalysisGraph(
            { params: { id: 'a1' }, user: { userId: 'u1' }, id: 'trace-1' },
            res,
            jest.fn()
        );
        expect(mockEnqueueGraphExtraction).toHaveBeenCalledWith(
            expect.objectContaining({ analysisId: 'a1', projectId: 'p1', userId: 'u1' })
        );
        expect(res.status).toHaveBeenCalledWith(202);
    });
});
