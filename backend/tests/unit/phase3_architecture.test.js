import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';

const mockPerformAnalysis = jest.fn();
const mockEnqueueContinuation = jest.fn();
const mockExtractGraph = jest.fn();
const mockResolveProviderForUser = jest.fn();
const mockCompile = jest.fn();

const mockPrisma = {
    analysis: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        updateMany: jest.fn()
    },
    project: {
        findFirst: jest.fn()
    }
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/services/analysisService.js', () => ({
    performAnalysis: mockPerformAnalysis
}));
jest.unstable_mockModule('../../src/services/queueService.js', () => ({
    enqueueContinuation: mockEnqueueContinuation
}));
jest.unstable_mockModule('../../src/services/knowledge/graphService.js', () => ({
    extractGraph: mockExtractGraph
}));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderForUser: mockResolveProviderForUser,
    resolveProviderKey: jest.fn()
}));
jest.unstable_mockModule('../../src/services/reconciliationService.js', () => ({
    runReconciliation: jest.fn()
}));

const { withProviderDeadline, withWorkerBudget, PROVIDER_TIMEOUT } = await import('../../src/utils/providerDeadline.js');
const { processJob, extractGraphJob } = await import('../../src/controllers/workerController.js');
const { compileLatexToPdf } = await import('../../src/services/pdfExportService.js');

const mockRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (payload) => { res.body = payload; return res; };
    return res;
};

describe('Phase 3 Architecture Hardening', () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
        jest.clearAllMocks();
        process.env = { ...originalEnv };
    });

    afterEach(() => {
        process.env = originalEnv;
        jest.restoreAllMocks();
    });

    describe('withProviderDeadline headroom cap', () => {
        test('reserves 10s safety headroom before invoking work when remaining budget exceeds 12s', async () => {
            const setTimeoutSpy = jest.spyOn(globalThis, 'setTimeout');
            const fakeBudget = { remainingMs: () => 25000 };

            const result = await withWorkerBudget(fakeBudget, () =>
                withProviderDeadline(async () => 'ok', 60000)
            );

            expect(result).toBe('ok');
            // remaining (25000) - SAFETY_HEADROOM_MS (10000) = 15000ms
            expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 15000);
        });

        test('fails immediately without invoking work when worker budget is exhausted', async () => {
            const fakeBudget = { remainingMs: () => 0 };
            const work = jest.fn();

            await expect(
                withWorkerBudget(fakeBudget, () => withProviderDeadline(work))
            ).rejects.toMatchObject({ code: PROVIDER_TIMEOUT, invocationDeadline: true });

            expect(work).not.toHaveBeenCalled();
        });
    });

    describe('workerController thin QStash payload & graph worker isolation', () => {
        test('processJob hydrates inputText, projectId, parentId, rootId, and settings from Postgres', async () => {
            mockPrisma.analysis.findUnique.mockResolvedValue({
                id: 'analysis-1',
                userId: 'user-1',
                status: 'PENDING',
                stateVersion: 1,
                inputText: 'Build an immutable audit trail service.',
                projectId: 'proj-1',
                parentId: null,
                rootId: 'analysis-1',
                metadata: {
                    workerDispatchId: 'disp-1',
                    workerDispatchClaimed: false,
                    promptSettings: { format: 'iso29148', depth: 4 }
                }
            });
            mockPrisma.analysis.updateMany.mockResolvedValue({ count: 1 });
            mockPerformAnalysis.mockResolvedValue({ id: 'analysis-1', status: 'COMPLETED' });

            const req = {
                id: 'req-trace-1',
                headers: { 'upstash-message-id': 'qmsg-1' },
                body: { analysisId: 'analysis-1', userId: 'user-1', dispatchId: 'disp-1' }
            };
            const res = mockRes();
            const next = jest.fn();

            await processJob(req, res, next);

            expect(next).not.toHaveBeenCalled();
            expect(res.statusCode).toBe(200);
            expect(mockPerformAnalysis).toHaveBeenCalledWith(
                'user-1',
                'Build an immutable audit trail service.',
                'proj-1',
                null,
                'analysis-1',
                { format: 'iso29148', depth: 4 },
                'analysis-1',
                expect.objectContaining({ budget: expect.any(Object) })
            );
        });

        test('extractGraphJob enforces analysis and project ownership before running extractGraph', async () => {
            mockPrisma.analysis.findFirst.mockResolvedValue({
                inputText: 'Requirements text',
                metadata: { promptSettings: { modelProvider: 'GEMINI' } }
            });
            mockPrisma.project.findFirst.mockResolvedValue(null);

            const res404 = mockRes();
            await extractGraphJob(
                { body: { analysisId: 'a-1', projectId: 'p-other', userId: 'user-1', traceId: 't-1' } },
                res404,
                jest.fn()
            );
            expect(res404.statusCode).toBe(404);
            expect(mockExtractGraph).not.toHaveBeenCalled();

            mockPrisma.project.findFirst.mockResolvedValue({ id: 'p-1' });
            mockResolveProviderForUser.mockResolvedValue({ provider: 'GEMINI', apiKey: 'k-1', modelName: null, userId: 'user-1' });
            mockExtractGraph.mockResolvedValue(undefined);

            const res200 = mockRes();
            await extractGraphJob(
                { body: { analysisId: 'a-1', projectId: 'p-1', userId: 'user-1', traceId: 't-1' } },
                res200,
                jest.fn()
            );
            expect(res200.statusCode).toBe(200);
            expect(mockExtractGraph).toHaveBeenCalledWith(
                'Requirements text',
                'p-1',
                undefined,
                expect.objectContaining({ provider: 'GEMINI', userId: 'user-1' }),
                'a-1'
            );
        });
    });

    describe('pdfExportService remote delegation & bounded concurrency', () => {
        test('delegates compilation to PDF_WORKER_URL when configured', async () => {
            process.env.PDF_WORKER_URL = 'https://pdf-worker.example.com/';
            process.env.PDF_WORKER_SECRET = 'shared-secret';
            const expectedPdf = Buffer.from('%PDF-1.7 remote');
            const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
                ok: true,
                arrayBuffer: async () => expectedPdf
            });

            const buf = await compileLatexToPdf({ tex: '\\documentclass{article}\\begin{document}Hi\\end{document}' });

            expect(Buffer.compare(buf, expectedPdf)).toBe(0);
            expect(fetchSpy).toHaveBeenCalledWith(
                'https://pdf-worker.example.com/compile',
                expect.objectContaining({
                    method: 'POST',
                    headers: expect.objectContaining({ 'x-worker-secret': 'shared-secret' })
                })
            );
            expect(mockCompile).not.toHaveBeenCalled();
        });

        test('returns 503 when local PDF semaphore and wait queue are saturated', async () => {
            delete process.env.PDF_WORKER_URL;
            const blockers = [];
            mockCompile.mockImplementation(() => new Promise((resolve) => {
                blockers.push(() => resolve({ success: true, pdfBuffer: Buffer.from('%PDF-ok') }));
            }));

            // 2 active slots + 10 queued slots = 12 in-flight permitted before rejecting with 503
            const inFlight = Array.from({ length: 12 }, () =>
                compileLatexToPdf({ tex: '\\documentclass{article}\\begin{document}x\\end{document}', compiler: mockCompile })
            );

            await expect(
                compileLatexToPdf({ tex: '\\documentclass{article}\\begin{document}overflow\\end{document}', compiler: mockCompile })
            ).rejects.toMatchObject({ statusCode: 503 });

            // Release all queued jobs sequentially until empty
            while (blockers.length > 0 || mockCompile.mock.calls.length < 12) {
                if (blockers.length > 0) {
                    blockers.shift()();
                }
                await new Promise((r) => setTimeout(r, 5));
            }
            const results = await Promise.all(inFlight);
            expect(results).toHaveLength(12);
        });
    });
});
