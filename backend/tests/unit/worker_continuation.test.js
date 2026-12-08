import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockPerformAnalysis = jest.fn();
jest.unstable_mockModule('../../src/services/analysisService.js', () => ({
    performAnalysis: mockPerformAnalysis
}));

const mockEnqueueContinuation = jest.fn().mockResolvedValue({ continued: true });
jest.unstable_mockModule('../../src/services/queueService.js', () => ({
    enqueueContinuation: mockEnqueueContinuation
}));

jest.unstable_mockModule('../../src/services/reconciliationService.js', () => ({
    runReconciliation: jest.fn()
}));

const mockUpdateMany = jest.fn();
const mockFindUnique = jest.fn();
const mockFindFirst = jest.fn();
const mockUpdate = jest.fn().mockResolvedValue({});
const mockExtractGraph = jest.fn().mockResolvedValue(undefined);
const mockExecuteRaw = jest.fn().mockResolvedValue(1);
jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $executeRaw: mockExecuteRaw,
        analysis: {
            updateMany: mockUpdateMany,
            findUnique: mockFindUnique,
            findFirst: mockFindFirst,
            update: mockUpdate
        }
    }
}));
jest.unstable_mockModule('../../src/services/knowledge/graphService.js', () => ({
    extractGraph: mockExtractGraph
}));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    resolveAnalysisAccess: jest.fn(),
    resolveOrgAccess: jest.fn(),
    resolveProjectAccess: jest.fn().mockResolvedValue({ role: 'OWNER' })
}));

const { processJob, handleDeadLetterJob, extractGraphJob } = await import('../../src/controllers/workerController.js');
const { PipelinePausedError } = await import('../../src/services/pipelineBudget.js');

function mockRes() {
    return {
        statusCode: 200,
        body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; }
    };
}

const basePayload = {
    userId: 'u1', text: 'build a leave tracker', projectId: 'p1',
    settings: {}, parentId: null, rootId: 'r1', analysisId: 'a1'
};

describe('processJob — pipeline continuation', () => {
    beforeEach(() => {
        mockPerformAnalysis.mockReset();
        mockEnqueueContinuation.mockClear();
        mockUpdateMany.mockReset();
        mockFindUnique.mockReset().mockResolvedValue({
            id: 'a1', userId: 'u1', status: 'PENDING', updatedAt: new Date(), metadata: {}
        });
    });

    it('queues a continuation instead of failing when the pipeline yields', async () => {
        mockUpdateMany.mockResolvedValue({ count: 1 });
        mockPerformAnalysis.mockRejectedValue(new PipelinePausedError('architect'));
        const res = mockRes();
        const next = jest.fn();

        await processJob({ body: basePayload }, res, next);

        expect(mockEnqueueContinuation).toHaveBeenCalledTimes(1);
        expect(mockEnqueueContinuation.mock.calls[0][1]).toBe('architect');
        // Must report success: a non-2xx would make QStash retry the whole payload on its
        // own schedule, racing the continuation this handler just queued.
        expect(res.statusCode).toBe(200);
        expect(res.body.continued).toBe(true);
        expect(next).not.toHaveBeenCalled();
    });

    it('still fails the job on a genuine error', async () => {
        mockUpdateMany.mockResolvedValue({ count: 1 });
        mockPerformAnalysis.mockRejectedValue(new Error('Gemini exploded'));
        const res = mockRes();
        const next = jest.fn();

        await processJob({ body: basePayload }, res, next);

        expect(mockEnqueueContinuation).not.toHaveBeenCalled();
        expect(next).toHaveBeenCalled();
        expect(next.mock.calls[0][0].message).toMatch(/Gemini exploded/);
    });

    it('admits a continuation whose row is already IN_PROGRESS', async () => {
        // The PENDING-only guard exists to drop duplicate QStash deliveries. A continuation
        // is the run handing itself forward, so it must match on IN_PROGRESS instead —
        // otherwise the pipeline's own handoff is discarded as a duplicate and the analysis
        // silently stops halfway.
        mockUpdateMany.mockResolvedValue({ count: 1 });
        mockPerformAnalysis.mockResolvedValue({ ok: true });
        mockFindUnique.mockResolvedValue({
            id: 'a1', userId: 'u1', status: 'IN_PROGRESS', updatedAt: new Date(),
            metadata: { workerDispatchId: 'step-2', workerDispatchClaimed: false }
        });
        const res = mockRes();

        await processJob({ body: { ...basePayload, continuation: true, dispatchId: 'step-2' } }, res, jest.fn());

        expect(mockUpdateMany.mock.calls[0][0].where.status).toBe('IN_PROGRESS');
        expect(res.body.success).toBe(true);
    });

    it('admits one of two concurrent deliveries of the same continuation', async () => {
        const metadata = { workerDispatchId: 'step-2', workerDispatchClaimed: false };
        mockFindUnique.mockResolvedValue({ id: 'a1', userId: 'u1', status: 'IN_PROGRESS', updatedAt: new Date(), metadata });
        mockUpdateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
        mockPerformAnalysis.mockResolvedValue({ ok: true });
        const body = { ...basePayload, continuation: true, dispatchId: 'step-2' };
        const responses = [mockRes(), mockRes()];
        await Promise.all(responses.map(res => processJob({ body }, res, jest.fn())));
        expect(mockPerformAnalysis).toHaveBeenCalledTimes(1);
        expect(mockUpdateMany.mock.calls[0][0].where.metadata).toEqual({ equals: metadata });
        expect(responses.filter(res => res.body.skipped)).toHaveLength(1);
    });

    it('ignores old failure callbacks after a new dispatch', async () => {
        mockFindUnique.mockResolvedValue({
            id: 'a1', userId: 'u1', status: 'PENDING', metadata: { workerDispatchId: 'new' }
        });
        const sourceBody = Buffer.from(JSON.stringify({ ...basePayload, dispatchId: 'old' })).toString('base64');
        const res = mockRes();
        await handleDeadLetterJob({ body: { sourceBody } }, res, jest.fn());
        expect(res.body.skipped).toBe(true);
        expect(mockUpdateMany).not.toHaveBeenCalled();
    });

    it('uses the PENDING guard for a first delivery', async () => {
        mockUpdateMany.mockResolvedValue({ count: 1 });
        mockPerformAnalysis.mockResolvedValue({ ok: true });

        await processJob({ body: basePayload }, mockRes(), jest.fn());

        expect(mockUpdateMany.mock.calls[0][0].where.status).toBe('PENDING');
    });

    it('passes a budget into the pipeline so it can yield at all', async () => {
        mockUpdateMany.mockResolvedValue({ count: 1 });
        mockPerformAnalysis.mockResolvedValue({ ok: true });

        await processJob({ body: basePayload }, mockRes(), jest.fn());

        const options = mockPerformAnalysis.mock.calls[0][7];
        expect(options?.budget).toBeDefined();
        expect(typeof options.budget.assertBudget).toBe('function');
    });

    it('deduplicates replayed extractGraphJob deliveries using completedGraphDispatchIds', async () => {
        mockExtractGraph.mockClear();
        mockUpdate.mockClear();
        mockFindFirst.mockResolvedValueOnce({
            userId: 'u1',
            inputText: 'System specification',
            projectId: 'p1',
            metadata: { completedGraphDispatchIds: ['g-disp-1'] }
        });
        const dupRes = mockRes();
        await extractGraphJob({
            body: { analysisId: 'a1', projectId: 'p1', userId: 'u1', dispatchId: 'g-disp-1' }
        }, dupRes, jest.fn());
        expect(dupRes.statusCode).toBe(200);
        expect(dupRes.body.deduplicated).toBe(true);
        expect(mockExtractGraph).not.toHaveBeenCalled();

        mockFindFirst.mockResolvedValueOnce({
            userId: 'u1',
            inputText: 'System specification',
            projectId: 'p1',
            metadata: { completedGraphDispatchIds: ['g-disp-1'] }
        });
        const freshRes = mockRes();
        await extractGraphJob({
            body: { analysisId: 'a1', projectId: 'p1', userId: 'u1', dispatchId: 'g-disp-2' }
        }, freshRes, jest.fn());
        expect(freshRes.statusCode).toBe(200);
        expect(mockExtractGraph).toHaveBeenCalledTimes(1);
        // Merged into the stored metadata rather than written over it, and without moving
        // updatedAt: edits made while the graph was building must survive.
        const patches = mockExecuteRaw.mock.calls.map(([, json]) => JSON.parse(json));
        expect(patches).toContainEqual({ completedGraphDispatchIds: ['g-disp-1', 'g-disp-2'] });
        expect(patches).toContainEqual({ graphStatus: expect.objectContaining({ state: 'READY' }) });
        expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('answers a failed graph build with an error so the queue retries it', async () => {
        mockExtractGraph.mockRejectedValueOnce(new Error('provider unavailable'));
        mockExecuteRaw.mockClear();
        mockFindFirst.mockResolvedValueOnce({ userId: 'u1', inputText: 'Spec', projectId: 'p1', metadata: {} });
        const next = jest.fn();

        await extractGraphJob({
            body: { analysisId: 'a1', projectId: 'p1', userId: 'u1', dispatchId: 'g-disp-3' }
        }, mockRes(), next);

        expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'provider unavailable' }));
        const patches = mockExecuteRaw.mock.calls.map(([, json]) => JSON.parse(json));
        expect(patches).toEqual([{ graphStatus: expect.objectContaining({ state: 'RETRYING' }) }]);
    });
});
