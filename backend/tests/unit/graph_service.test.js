import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockNodeFindMany = jest.fn();
const mockNodeCreateManyAndReturn = jest.fn();
const mockEdgeFindMany = jest.fn();
const mockEdgeCreateMany = jest.fn();
const mockEdgeUpdateMany = jest.fn();

const txClient = {
    graphNode: {
        findMany: mockNodeFindMany,
        createManyAndReturn: mockNodeCreateManyAndReturn
    },
    graphEdge: {
        findMany: mockEdgeFindMany,
        createMany: mockEdgeCreateMany,
        updateMany: mockEdgeUpdateMany
    }
};

const mockTransaction = jest.fn(async (fn) => fn(txClient));
const mockProjectFindFirst = jest.fn();
const mockQueryRaw = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $transaction: mockTransaction,
        project: { findFirst: mockProjectFindFirst },
        $queryRaw: mockQueryRaw
    }
}));

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() }
}));

const { storeGraph, traverseGraph } = await import('../../src/services/knowledge/graphService.js');

describe('storeGraph', () => {
    beforeEach(() => {
        mockTransaction.mockClear();
        mockNodeFindMany.mockReset();
        mockNodeCreateManyAndReturn.mockReset();
        mockEdgeFindMany.mockReset();
        mockEdgeCreateMany.mockReset();
        mockEdgeUpdateMany.mockReset().mockResolvedValue({ count: 0 });
        mockProjectFindFirst.mockReset();
        mockQueryRaw.mockReset();
    });

    it('batches all-new nodes/edges into one createManyAndReturn + one createMany (not per-item round-trips)', async () => {
        mockNodeFindMany.mockResolvedValue([]); // no existing nodes
        mockNodeCreateManyAndReturn.mockResolvedValue([
            { id: 'n1', name: 'Admin', type: 'ACTOR' },
            { id: 'n2', name: 'Login', type: 'FEATURE' }
        ]);
        mockEdgeFindMany.mockResolvedValue([]);
        mockEdgeCreateMany.mockResolvedValue({ count: 1 });

        const graphData = {
            nodes: [{ name: 'Admin', type: 'ACTOR' }, { name: 'Login', type: 'FEATURE' }],
            edges: [{ source: 'Admin', target: 'Login', relation: 'USES' }]
        };

        await storeGraph(graphData, 'project-1');

        expect(mockNodeFindMany).toHaveBeenCalledTimes(1);
        expect(mockNodeCreateManyAndReturn).toHaveBeenCalledTimes(1);
        expect(mockNodeCreateManyAndReturn.mock.calls[0][0].data).toEqual([
            { projectId: 'project-1', name: 'Admin', type: 'ACTOR', metadata: {} },
            { projectId: 'project-1', name: 'Login', type: 'FEATURE', metadata: {} }
        ]);
        expect(mockEdgeFindMany).toHaveBeenCalledTimes(1);
        expect(mockEdgeCreateMany).toHaveBeenCalledTimes(1);
        expect(mockEdgeCreateMany.mock.calls[0][0].data).toEqual([
            { sourceId: 'n1', targetId: 'n2', relation: 'USES', metadata: {} }
        ]);
    });

    it('reuses existing nodes instead of recreating them', async () => {
        mockNodeFindMany.mockResolvedValue([{ id: 'existing-1', name: 'Admin', type: 'ACTOR', projectId: 'project-1' }]);
        mockEdgeFindMany.mockResolvedValue([]);
        mockEdgeCreateMany.mockResolvedValue({ count: 0 });

        const graphData = {
            nodes: [{ name: 'Admin', type: 'ACTOR' }],
            edges: []
        };

        await storeGraph(graphData, 'project-1');

        expect(mockNodeCreateManyAndReturn).not.toHaveBeenCalled();
    });

    it('dedupes nodes/edges repeated within the same extraction payload before writing', async () => {
        mockNodeFindMany.mockResolvedValue([]);
        mockNodeCreateManyAndReturn.mockResolvedValue([
            { id: 'n1', name: 'Admin', type: 'ACTOR' }
        ]);
        mockEdgeFindMany.mockResolvedValue([]);
        mockEdgeCreateMany.mockResolvedValue({ count: 1 });

        const graphData = {
            nodes: [{ name: 'Admin', type: 'ACTOR' }, { name: 'Admin', type: 'ACTOR' }],
            edges: [
                { source: 'Admin', target: 'Admin', relation: 'USES' },
                { source: 'Admin', target: 'Admin', relation: 'USES' }
            ]
        };

        await storeGraph(graphData, 'project-1');

        expect(mockNodeCreateManyAndReturn.mock.calls[0][0].data).toHaveLength(1);
        expect(mockEdgeCreateMany.mock.calls[0][0].data).toHaveLength(1);
    });

    it('skips edges that already exist in the DB', async () => {
        mockNodeFindMany.mockResolvedValue([
            { id: 'n1', name: 'Admin', type: 'ACTOR', projectId: 'project-1' },
            { id: 'n2', name: 'Login', type: 'FEATURE', projectId: 'project-1' }
        ]);
        mockEdgeFindMany.mockResolvedValue([{ sourceId: 'n1', targetId: 'n2', relation: 'USES' }]);

        const graphData = {
            nodes: [{ name: 'Admin', type: 'ACTOR' }, { name: 'Login', type: 'FEATURE' }],
            edges: [{ source: 'Admin', target: 'Login', relation: 'USES' }]
        };

        await storeGraph(graphData, 'project-1');

        expect(mockNodeCreateManyAndReturn).not.toHaveBeenCalled();
        expect(mockEdgeCreateMany).not.toHaveBeenCalled();
    });

    it('drops edges referencing a node name absent from the resolved node map', async () => {
        mockNodeFindMany.mockResolvedValue([]);
        mockNodeCreateManyAndReturn.mockResolvedValue([{ id: 'n1', name: 'Admin', type: 'ACTOR' }]);
        mockEdgeFindMany.mockResolvedValue([]);

        const graphData = {
            nodes: [{ name: 'Admin', type: 'ACTOR' }],
            edges: [{ source: 'Admin', target: 'Nonexistent', relation: 'USES' }]
        };

        await storeGraph(graphData, 'project-1');

        expect(mockEdgeCreateMany).not.toHaveBeenCalled();
    });

    it('deactivates prior sourceAnalysisId edges and stamps lineage + skipDuplicates when sourceAnalysisId is supplied', async () => {
        mockNodeFindMany.mockResolvedValue([]);
        mockNodeCreateManyAndReturn.mockResolvedValue([
            { id: 'n1', name: 'Payment Gateway', type: 'SYSTEM' },
            { id: 'n2', name: 'Order Service', type: 'SYSTEM' }
        ]);
        mockEdgeFindMany.mockResolvedValue([]);
        mockEdgeCreateMany.mockResolvedValue({ count: 1 });

        await storeGraph(
            {
                nodes: [{ name: 'Payment Gateway', type: 'SYSTEM' }, { name: 'Order Service', type: 'SYSTEM' }],
                edges: [{ source: 'Payment Gateway', target: 'Order Service', relation: 'DEPENDS_ON' }]
            },
            'project-1',
            undefined,
            'analysis-99'
        );

        expect(mockEdgeUpdateMany).toHaveBeenCalledWith({
            where: { sourceAnalysisId: 'analysis-99', projectId: 'project-1', isActive: true },
            data: { isActive: false }
        });
        expect(mockEdgeCreateMany).toHaveBeenCalledWith({
            data: [{
                sourceId: 'n1',
                targetId: 'n2',
                relation: 'DEPENDS_ON',
                metadata: {},
                projectId: 'project-1',
                sourceAnalysisId: 'analysis-99',
                isActive: true
            }],
            skipDuplicates: true
        });
    });
});

describe('traverseGraph multi-hop & tenant isolation', () => {
    it('executes parameterized depth-2 recursive CTE with pg_trgm similarity and denies unauthorized projects', async () => {
        mockProjectFindFirst.mockResolvedValueOnce(null);
        const denied = await traverseGraph(['Payment Gateway'], 'proj-foreign', 2, undefined, 'user-1');
        expect(denied).toBe('');
        expect(mockQueryRaw).not.toHaveBeenCalled();

        mockProjectFindFirst.mockResolvedValueOnce({ id: 'proj-1' });
        mockQueryRaw.mockResolvedValueOnce([
            { sourceName: 'Checkout', relation: 'DEPENDS_ON', targetName: 'Payment Gateway' },
            { sourceName: 'Payment Gateway', relation: 'DATA_FLOW_TO', targetName: 'Ledger DB' }
        ]);

        const ctx = await traverseGraph(['Payment Gateway'], 'proj-1', 2, undefined, 'user-1');
        expect(ctx).toContain('Checkout --[DEPENDS_ON]--> Payment Gateway');
        expect(ctx).toContain('Payment Gateway --[DATA_FLOW_TO]--> Ledger DB');
        const sqlText = mockQueryRaw.mock.calls[0][0].join('?');
        expect(sqlText).toContain('WITH RECURSIVE');
        expect(sqlText).toContain('similarity(gn.name');
        expect(sqlText).toContain('LIMIT');
    });

    it('performs bidirectional 2-hop traversal in the ORM fallback path', async () => {
        const fakeOrm = {
            graphNode: {
                findMany: jest.fn().mockResolvedValue([{ id: 'n-mid', name: 'Payment Gateway', projectId: 'proj-1' }])
            },
            graphEdge: {
                findMany: jest.fn()
                    .mockResolvedValueOnce([
                        { id: 'e1', sourceId: 'n-start', targetId: 'n-mid', relation: 'DEPENDS_ON', source: { name: 'Checkout', projectId: 'proj-1' }, target: { name: 'Payment Gateway', projectId: 'proj-1' } }
                    ])
                    .mockResolvedValueOnce([
                        { id: 'e2', sourceId: 'n-start', targetId: 'n-db', relation: 'UPDATES', source: { name: 'Checkout', projectId: 'proj-1' }, target: { name: 'Audit Log', projectId: 'proj-1' } }
                    ])
            }
        };

        const ctx = await traverseGraph(['Payment Gateway'], 'proj-1', 2, fakeOrm, 'user-1');
        expect(fakeOrm.graphEdge.findMany).toHaveBeenCalledTimes(2);
        expect(ctx).toContain('Checkout --[DEPENDS_ON]--> Payment Gateway');
        expect(ctx).toContain('Checkout --[UPDATES]--> Audit Log');
    });
});
