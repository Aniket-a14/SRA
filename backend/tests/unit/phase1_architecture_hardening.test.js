import { jest, describe, it, expect, beforeEach } from '@jest/globals';

describe('Phase 1 non-mocked unit checks', () => {
    it('requestIdMiddleware rejects header injection and preserves clean trace ids', async () => {
        const { requestIdMiddleware } = await import('../../src/middleware/requestIdMiddleware.js');

        const maliciousReq = { headers: { 'x-request-id': 'abc\nFORGED_LOG_LINE' }, get: () => 'abc\nFORGED_LOG_LINE' };
        const maliciousRes = { setHeader: jest.fn() };
        const next1 = jest.fn();
        requestIdMiddleware(maliciousReq, maliciousRes, next1);
        expect(maliciousReq.id).not.toContain('\n');
        expect(maliciousReq.id).toMatch(/^[0-9a-f-]{36}$/);
        expect(next1).toHaveBeenCalled();

        const safeReq = { headers: { 'x-request-id': 'trace-123.abc_9' }, get: () => 'trace-123.abc_9' };
        const safeRes = { setHeader: jest.fn() };
        requestIdMiddleware(safeReq, safeRes, jest.fn());
        expect(safeReq.id).toBe('trace-123.abc_9');
    });

    it('format-agnostic prompt compaction preserves ISO 29148, Volere, and Agile PRD structures', async () => {
        const { createReviewSnapshot, createChatSnapshot } = await import('../../src/utils/promptCompaction.js');

        const volereDoc = {
            formatId: 'volere',
            projectTitle: 'Billing Hub',
            purpose: { businessProblem: 'Automate billing reconciliation', goals: ['99.9% accuracy'] },
            stakeholders: [{ role: 'Finance Ops', interest: 'Daily reconciliation' }],
            functionalRequirements: [{
                name: 'Invoice Matching',
                priority: 'High',
                description: 'Matches incoming ledger rows',
                functionalRequirements: [{
                    id: 'BH-REQ-001',
                    description: 'Match payouts within 5s',
                    rationale: 'Reduce manual audit overhead',
                    fitCriterion: '99% exact match in < 5s',
                    source: 'CFO'
                }]
            }],
            nonFunctionalRequirements: {
                security: [{ id: 'SEC-1', description: 'Encrypt tokens at rest', fitCriterion: 'AES-256-GCM' }]
            },
            projectIssues: [{ id: 'ISS-1', description: 'ERP lag windows' }]
        };

        const reviewSnap = createReviewSnapshot({ projectTitle: 'Billing Hub', features: [] }, volereDoc);
        expect(reviewSnap.srsDraft.formatId).toBe('volere');
        expect(reviewSnap.srsDraft.purpose.businessProblem).toContain('Automate billing');
        expect(reviewSnap.srsDraft.stakeholders).toHaveLength(1);
        expect(reviewSnap.srsDraft.functionalRequirements[0].functionalRequirements[0].fitCriterion).toContain('99% exact match');

        const agileDoc = {
            formatId: 'agile-prd',
            projectTitle: 'Campus Rides',
            overview: { vision: 'Safe campus shuttles', problem: 'Long wait times' },
            personas: [{ name: 'Student', goals: ['Track shuttle arrival'] }],
            userStories: [{ id: 'US-1', role: 'Student', action: 'view live ETA', benefit: 'catch shuttle', acceptanceCriteria: ['Updates every 5s'] }],
            nonFunctionalRequirements: ['99.9% uptime during semester hours']
        };

        const chatSnap = createChatSnapshot(agileDoc);
        expect(chatSnap.formatId).toBe('agile-prd');
        expect(chatSnap.overview.vision).toContain('Safe campus');
        expect(chatSnap.userStories[0].action).toBe('view live ETA');
        expect(chatSnap.nonFunctionalRequirements[0]).toContain('99.9% uptime');
    });

    it('traverseGraph enforces userId and scopes GraphNode queries through project.userId', async () => {
        const mockPrismaClient = {
            graphNode: { findMany: jest.fn().mockResolvedValue([]) },
            graphEdge: { findMany: jest.fn() }
        };

        const { traverseGraph } = await import('../../src/services/knowledge/graphService.js');

        await expect(traverseGraph(['AuthService'], 'proj-1', 1, mockPrismaClient, null)).rejects.toThrow('userId');
        await traverseGraph(['AuthService'], 'proj-1', 1, mockPrismaClient, 'user-1');

        expect(mockPrismaClient.graphNode.findMany).toHaveBeenCalledWith({
            where: {
                projectId: 'proj-1',
                project: {
                    OR: [
                        { userId: 'user-1' },
                        { members: { some: { userId: 'user-1' } } }
                    ]
                },
                name: { in: ['AuthService'] }
            }
        });
    });

    describe('addAnalysisJob tenant isolation', () => {
        const prevMockQstash = process.env.MOCK_QSTASH;

        beforeEach(() => {
            jest.resetModules();
            process.env.MOCK_QSTASH = 'true';
        });

        afterEach(() => {
            if (prevMockQstash === undefined) delete process.env.MOCK_QSTASH;
            else process.env.MOCK_QSTASH = prevMockQstash;
        });

        it('rejects foreign projectId with 404 before enqueueing', async () => {
            jest.unstable_mockModule('../../src/config/prisma.js', () => ({
                default: {
                    project: { findFirst: jest.fn().mockResolvedValue(null) },
                    analysis: { findFirst: jest.fn().mockResolvedValue(null) }
                }
            }));

            const { addAnalysisJob } = await import('../../src/services/queueService.js');
            await expect(addAnalysisJob('user-1', 'valid system text', 'foreign-proj', {}))
                .rejects.toMatchObject({ statusCode: 404 });
        });
    });
});
