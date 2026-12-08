import { jest, describe, it, expect, beforeEach } from '@jest/globals';

/**
 * projectController had no test coverage at all before this. Covers the
 * assertOwned-based 404 boundary added on getProject/updateProject/deleteProject,
 * since that's a behavior change (was an inline `record.userId !== req.user.userId`
 * check per handler) — see src/utils/ownership.js.
 */

const mockFindUnique = jest.fn();
const mockUpdate = jest.fn();
const mockDelete = jest.fn();
const mockChunkUpdateMany = jest.fn().mockResolvedValue({ count: 0 });
const mockEdgeUpdateMany = jest.fn().mockResolvedValue({ count: 0 });
const mockAnalysisUpdateMany = jest.fn().mockResolvedValue({ count: 0 });
const mockAnalysisDeleteMany = jest.fn().mockResolvedValue({ count: 0 });
const mockTransaction = jest.fn(async (fn) => fn({
    knowledgeChunk: { updateMany: mockChunkUpdateMany },
    graphEdge: { updateMany: mockEdgeUpdateMany },
    analysis: { updateMany: mockAnalysisUpdateMany, deleteMany: mockAnalysisDeleteMany },
    project: { delete: mockDelete }
}));

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $transaction: mockTransaction,
        project: {
            findUnique: mockFindUnique,
            update: mockUpdate,
            delete: mockDelete,
        }
    }
}));

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    REDACTED_PATHS: []
}));

const { getProject, updateProject, deleteProject } = await import('../../src/controllers/projectController.js');

const OWNER = 'user-owner';
const INTRUDER = 'user-intruder';
const PROJECT_ID = 'p1';

function makeReq(userId, body = {}) {
    return { params: { id: PROJECT_ID }, user: { userId }, body };
}

function makeRes() {
    return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
}

describe('projectController ownership boundary', () => {
    let next;

    beforeEach(() => {
        mockFindUnique.mockReset();
        mockUpdate.mockReset();
        mockDelete.mockReset();
        next = jest.fn();
    });

    describe('getProject', () => {
        it('returns the project to its owner', async () => {
            mockFindUnique.mockResolvedValue({ id: PROJECT_ID, userId: OWNER, analyses: [] });
            const res = makeRes();

            await getProject(makeReq(OWNER), res, next);

            expect(res.status).toHaveBeenCalledWith(200);
            expect(next).not.toHaveBeenCalled();
        });

        it('strips heavy checkpoint metadata from analyses while preserving NEEDS_WORK fields', async () => {
            mockFindUnique.mockResolvedValue({
                id: PROJECT_ID,
                userId: OWNER,
                analyses: [{
                    id: 'a1',
                    title: 'Spec v1',
                    version: 1,
                    status: 'COMPLETED',
                    resultQuality: 'PARTIAL',
                    metadata: {
                        checkpoint: { srsDraft: { giant: true } },
                        qualityGateStatus: 'NEEDS_WORK',
                        needsWorkReasons: ['Score 82/100 below 85.']
                    }
                }]
            });
            const res = makeRes();

            await getProject(makeReq(OWNER), res, next);

            const sentProject = res.json.mock.calls[0][0].data;
            expect(sentProject.analyses[0].metadata).not.toHaveProperty('checkpoint');
            expect(sentProject.analyses[0].qualityGateStatus).toBe('NEEDS_WORK');
            expect(sentProject.analyses[0].needsWorkReasons).toEqual(['Score 82/100 below 85.']);
        });

        it('404s a non-owner without a distinct 403', async () => {
            mockFindUnique.mockResolvedValue({ id: PROJECT_ID, userId: OWNER, analyses: [] });
            const res = makeRes();

            await getProject(makeReq(INTRUDER), res, next);

            expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404, message: 'Project not found' }));
            expect(res.status).not.toHaveBeenCalled();
        });

        it('404s a missing project', async () => {
            mockFindUnique.mockResolvedValue(null);
            const res = makeRes();

            await getProject(makeReq(OWNER), res, next);

            expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404, message: 'Project not found' }));
        });
    });

    describe('updateProject', () => {
        it('404s a non-owner before touching prisma.update', async () => {
            mockFindUnique.mockResolvedValue({ id: PROJECT_ID, userId: OWNER });
            const res = makeRes();

            await updateProject(makeReq(INTRUDER, { name: 'New name' }), res, next);

            expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
            expect(mockUpdate).not.toHaveBeenCalled();
        });
    });

    describe('deleteProject', () => {
        it('404s a non-owner before touching prisma.delete', async () => {
            mockFindUnique.mockResolvedValue({ id: PROJECT_ID, userId: OWNER });
            const res = makeRes();

            await deleteProject(makeReq(INTRUDER), res, next);

            expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
            expect(mockDelete).not.toHaveBeenCalled();
        });

        it('retires active KnowledgeChunk & GraphEdge rows and preserves author ownership when owner deletes project', async () => {
            mockFindUnique.mockResolvedValue({ id: PROJECT_ID, userId: OWNER, teamId: null, members: [] });
            const res = makeRes();

            await deleteProject(makeReq(OWNER), res, next);

            expect(res.status).toHaveBeenCalledWith(200);
            expect(mockChunkUpdateMany).toHaveBeenCalledWith({
                where: {
                    isActive: true,
                    OR: [{ projectId: PROJECT_ID }, { sourceAnalysis: { projectId: PROJECT_ID } }]
                },
                data: { isActive: false, supersededAt: expect.any(Date) }
            });
            expect(mockEdgeUpdateMany).toHaveBeenCalledWith({
                where: { projectId: PROJECT_ID, isActive: true },
                data: { isActive: false }
            });
            // Detaches finalized analyses without rewriting userId
            expect(mockAnalysisUpdateMany).toHaveBeenCalledWith({
                where: { projectId: PROJECT_ID, isFinalized: true },
                data: { projectId: null }
            });
            expect(mockDelete).toHaveBeenCalledWith({ where: { id: PROJECT_ID } });
        });
    });
});
