import { jest, describe, it, expect, beforeEach } from '@jest/globals';

/**
 * Where the pipeline is allowed to stop.
 *
 * Everything after the Developer draft — diagram repair, the reflection passes, the final
 * evaluation — used to run with no yield point between them. A checkpoint landing just inside
 * the deadline was followed by two minutes of unguarded work, and the invocation was killed
 * mid-audit: the analysis stayed IN_PROGRESS holding a stale checkpoint, the progress stream
 * went silent, and the page sat on the last stage it had been told about. That is the dead
 * state a production run hit on 2026-07-29 (draft checkpointed at 220s, killed at 300s
 * during the second reflection pass).
 */

const analysisRow = { metadata: {} };
const mockCompletionUpdate = jest.fn(async ({ data }) => data);
const mockAnalysisUpdate = jest.fn(async ({ data }) => {
    if (data.metadata) analysisRow.metadata = data.metadata;
    return data;
});
const mockAnalysisUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
const mockTokenUsageBackfill = jest.fn().mockResolvedValue({ count: 1 });
const mockCheckpointWrite = jest.fn();
const mockLockFailedRow = jest.fn(async () => [analysisRow]);
const mockTransactionCommitted = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        $transaction: jest.fn(async (cb) => {
            let aborted;
            const result = await cb({
                $queryRaw: mockLockFailedRow,
                analysis: {
                    findUnique: jest.fn(async () => ({ id: 'a1', title: null, metadata: analysisRow.metadata })),
                    findFirst: jest.fn(),
                    update: mockCompletionUpdate,
                    updateMany: mockAnalysisUpdateMany,
                    delete: jest.fn(),
                    deleteMany: jest.fn().mockResolvedValue({ count: 0 })
                },
                analysisCheckpoint: { upsert: mockCheckpointWrite },
                tokenUsageEvent: {
                    updateMany: async (options) => {
                        try {
                            return await mockTokenUsageBackfill(options);
                        } catch (error) {
                            aborted = error;
                            throw error;
                        }
                    }
                },
                project: { create: jest.fn(async () => ({ id: 'p1' })), findFirst: jest.fn() },
                knowledgeChunk: { createMany: jest.fn(), deleteMany: jest.fn() }
            });
            if (aborted) throw aborted;
            mockTransactionCommitted();
            return result;
        }),
        $queryRaw: jest.fn().mockResolvedValue([]),
        analysis: {
            findUnique: jest.fn(async () => analysisRow),
            update: mockAnalysisUpdate,
            updateMany: mockAnalysisUpdateMany
        },
        tokenUsageEvent: { updateMany: mockTokenUsageBackfill },
        user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', name: 'Tester' }) }
    }
}));

const mockGenerateSrsSections = jest.fn(async () => ({
    srsShell: { introduction: { purpose: 'p' } },
    allFeatures: [{ name: 'F1' }],
    srsRequirements: { nonFunctionalRequirements: {} },
    srsAppendices: { appendices: {} },
    srsDraft: { projectTitle: 'Draft', introduction: { purpose: 'p' } }
}));
jest.unstable_mockModule('../../src/services/pipeline/developerStage.js', () => ({
    generateSrsSections: mockGenerateSrsSections
}));

const mockRepairDiagrams = jest.fn().mockResolvedValue(undefined);
jest.unstable_mockModule('../../src/services/pipeline/diagramRepair.js', () => ({
    validateAndAutoRepairDiagrams: mockRepairDiagrams
}));

const mockReflectionLoop = jest.fn(async ({ srsDraft, sections }) => ({
    srsDraft: srsDraft ?? sections.srsDraft, loopCount: 0, finalIndustryAudit: { overallScore: 91 }
}));
jest.unstable_mockModule('../../src/services/pipeline/reflectionStage.js', () => ({
    runReflectionLoop: mockReflectionLoop,
    normalizeScore: (n) => n,
    isApprovedStatus: () => true
}));

const mockSelectNextFallbackModel = jest.fn();
const mockEnqueueContinuation = jest.fn();
jest.unstable_mockModule('../../src/services/providers/modelFallbackService.js', () => ({
    selectNextFallbackModel: mockSelectNextFallbackModel
}));
jest.unstable_mockModule('../../src/services/queueService.js', () => ({
    enqueueContinuation: mockEnqueueContinuation
}));
jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: jest.fn(() => null)
}));
const mockPublishProgress = jest.fn().mockResolvedValue(undefined);
jest.unstable_mockModule('../../src/services/progressService.js', () => ({ publishProgress: mockPublishProgress }));

jest.unstable_mockModule('../../src/services/knowledge/ragService.js', () => ({
    retrieveContext: jest.fn().mockResolvedValue([]),
    prepareBatchRetrieval: jest.fn().mockResolvedValue(null),
    retrieveNamedRequirements: jest.fn().mockResolvedValue([]),
    retrieveDirectAnalysisChunks: jest.fn().mockResolvedValue([]),
    formatRagContext: jest.fn().mockResolvedValue('')
}));

jest.unstable_mockModule('../../src/services/knowledge/evalService.js', () => ({
    EvalService: class { evaluateRAG() { return Promise.resolve({ faithfulness: 1 }); } }
}));

jest.unstable_mockModule('../../src/services/knowledge/graphService.js', () => ({
    extractGraph: jest.fn().mockResolvedValue(undefined),
    traverseGraph: jest.fn().mockResolvedValue('')
}));

const mockRecordQualityMetric = jest.fn().mockResolvedValue(null);
jest.unstable_mockModule('../../src/services/qualityService.js', () => ({
    lintRequirements: jest.fn(() => ({ issues: [] })),
    checkAlignment: jest.fn().mockResolvedValue({ status: 'ALIGNED' }),
    recordQualityMetric: mockRecordQualityMetric
}));

const { performAnalysis } = await import('../../src/services/analysisService.js');
const { createStageBudget, STAGE_COST_MS } = await import('../../src/services/pipelineBudget.js');
const { default: prisma } = await import('../../src/config/prisma.js');

const run = (budget, settings = {}, options = {}) => performAnalysis(
    'u1', 'build a leave tracker', 'p1', null, 'r1', settings, 'a1', { budget, ...options }
);

beforeEach(() => {
    analysisRow.metadata = {};
    delete prisma.analysisCheckpoint;
    mockAnalysisUpdateMany.mockReset().mockResolvedValue({ count: 1 });
    mockTokenUsageBackfill.mockReset().mockResolvedValue({ count: 1 });
    mockCheckpointWrite.mockReset().mockResolvedValue({});
    mockAnalysisUpdate.mockClear();
    mockCompletionUpdate.mockClear();
    mockGenerateSrsSections.mockClear();
    mockRepairDiagrams.mockClear();
    mockReflectionLoop.mockClear();
    mockRecordQualityMetric.mockClear();
    mockSelectNextFallbackModel.mockReset();
    mockEnqueueContinuation.mockReset();
    mockEnqueueContinuation.mockResolvedValue({ continued: true });
});

describe('performAnalysis — yielding in the tail', () => {
    it('hands the run on rather than starting a reflection pass it cannot finish', async () => {
        // The shape of the run that timed out: the draft lands with a little budget left —
        // enough to pass a past-the-deadline check, nowhere near enough for the reflection loop.
        const budget = createStageBudget(STAGE_COST_MS.model_section + 5000);

        await expect(run(budget)).rejects.toMatchObject({ paused: true });

        expect(mockGenerateSrsSections).toHaveBeenCalledTimes(1);
        // The tail never starts. Previously it did, and was killed part-way through.
        expect(mockReflectionLoop).not.toHaveBeenCalled();
    });

    it('checkpoints the draft before yielding, so nothing paid for is lost', async () => {
        const budget = createStageBudget(STAGE_COST_MS.model_section + 5000);

        await run(budget).catch(() => {});

        expect(analysisRow.metadata.checkpoint).toMatchObject({
            srsDraft: { projectTitle: 'Draft' }
        });
        expect(analysisRow.metadata.checkpoint.legacySections).toBeDefined();
    });

    it('does not mark a paused run FAILED or persist it as a partial result', async () => {
        const budget = createStageBudget(0);

        await run(budget).catch(() => {});

        // A normal handoff leaves the record active.
        const statuses = mockAnalysisUpdate.mock.calls.map(([{ data }]) => data.status).filter(Boolean);
        expect(statuses).not.toContain('FAILED');
        expect(statuses).not.toContain('COMPLETED');
    });

    it('resumes into the tail without redrafting or re-repairing', async () => {
        // First invocation stops after the draft.
        await run(createStageBudget(STAGE_COST_MS.model_section + 5000)).catch(() => {});
        expect(analysisRow.metadata.checkpoint.srsDraft).toBeDefined();
        mockGenerateSrsSections.mockClear();

        // Second invocation, full budget: picks up where the first stopped.
        await run(createStageBudget(240000));

        expect(mockGenerateSrsSections).not.toHaveBeenCalled();
        expect(mockReflectionLoop).toHaveBeenCalledTimes(1);
    });

    it('skips diagram repair that a previous invocation already paid for', async () => {
        // Stop with just enough budget to repair diagrams but not to audit.
        await run(createStageBudget(STAGE_COST_MS.model_section + 5000)).catch(() => {});
        await run(createStageBudget(STAGE_COST_MS.reflection_pass + 5000)).catch(() => {});
        const repairsSoFar = mockRepairDiagrams.mock.calls.length;

        await run(createStageBudget(240000));

        // Repair rewrites the draft in place; running it again is an AI call fixing nothing.
        expect(mockRepairDiagrams.mock.calls.length).toBe(repairsSoFar);
    });

    it('stores the draft once per checkpoint, not once per place that reads it', async () => {
        mockReflectionLoop.mockImplementationOnce(async ({ sections, onPassComplete }) => {
            await onPassComplete({
                loopCount: 1, finalIndustryAudit: { overallScore: 70 },
                srsDraft: sections.srsDraft, allFeatures: sections.allFeatures, done: false
            });
            return { srsDraft: sections.srsDraft, loopCount: 1, finalIndustryAudit: { overallScore: 91 } };
        });

        await run(createStageBudget(240000));

        // A generated SRS runs to tens of kilobytes; keeping a copy inside `reflection` as
        // well would write it three times over on every pass.
        expect(analysisRow.metadata.checkpoint.reflection).toEqual({
            loopCount: 1, finalIndustryAudit: { overallScore: 70 }, done: false
        });
    });

    it('persists Developer progress before handoff and completes the same failed row as FULL', async () => {
        const developerSections = { srsShell: {}, allFeatures: ['first chunk'], nextFeatureIndex: 2 };
        mockGenerateSrsSections.mockImplementationOnce(async ({ onCheckpoint }) => {
            await onCheckpoint(developerSections, 'developer_features');
            throw Object.assign(new Error('AI Request Timeout'), { invocationDeadline: true });
        });
        await expect(run(createStageBudget(240000))).rejects.toMatchObject({
            paused: true, stage: 'developer_features'
        });
        expect(analysisRow.metadata.checkpoint.developerSections).toEqual(developerSections);

        analysisRow.metadata = { ...analysisRow.metadata, failureReason: 'old failure', resumable: true };
        await run(createStageBudget(240000));
        expect(mockGenerateSrsSections.mock.calls.at(-1)[0].resumeFrom).toEqual(developerSections);
        const [{ where, data }] = mockCompletionUpdate.mock.calls.at(-1);
        expect(where).toEqual({ id: 'a1' });
        expect(data).toMatchObject({ status: 'COMPLETED', resultQuality: 'FULL' });
        expect(data.metadata).not.toHaveProperty('checkpoint');
        expect(data.metadata).not.toHaveProperty('failureReason');
        expect(data.metadata).not.toHaveProperty('resumable');
    });

    it('persists PARTIAL resultQuality and NEEDS_WORK reasons when the quality gate stays rejected', async () => {
        mockReflectionLoop.mockResolvedValueOnce({
            srsDraft: { projectTitle: 'Blocked Draft', introduction: { purpose: 'p' } },
            loopCount: 2,
            finalIndustryAudit: {
                status: 'NEEDS_WORK',
                overallScore: 82,
                criticalIssues: ['Feature Librarian Overrides lacks specification prose.']
            }
        });
        const qualityService = await import('../../src/services/qualityService.js');
        qualityService.lintRequirements.mockReturnValueOnce({
            status: 'NEEDS_WORK',
            score: 82,
            issues: ['Librarian Overrides FR #1 uses bare placeholder ID P-REQ-001.'],
            deterministicFindings: []
        });

        await run(createStageBudget(240000));
        const [{ data }] = mockCompletionUpdate.mock.calls.at(-1);
        expect(data.status).toBe('COMPLETED');
        expect(data.resultQuality).toBe('PARTIAL');
        expect(data.metadata.qualityGateStatus).toBe('NEEDS_WORK');
        expect(data.metadata.needsWorkReasons).toEqual(expect.arrayContaining([
            'Librarian Overrides FR #1 uses bare placeholder ID P-REQ-001.',
            'Feature Librarian Overrides lacks specification prose.',
            'Quality score 82/100 is below the 85 approval threshold.'
        ]));
        expect(mockPublishProgress).toHaveBeenCalledWith('a1', expect.objectContaining({
            terminal: true,
            status: 'COMPLETED',
            resultQuality: 'PARTIAL',
            qualityGateStatus: 'NEEDS_WORK'
        }));
    });

    it('ends an invocation with no new progress without re-enqueuing it forever', async () => {
        analysisRow.metadata = { checkpoint: { poOutput: {}, archDone: true, ragContext: '' } };
        mockGenerateSrsSections.mockRejectedValueOnce(Object.assign(new Error('AI Request Timeout'), {
            invocationDeadline: true
        }));
        await expect(run(createStageBudget(240000))).rejects.toMatchObject({ paused: true });
        expect(analysisRow.metadata.checkpointRetryUsed).toBe(true);
        mockGenerateSrsSections.mockRejectedValueOnce(Object.assign(new Error('AI Request Timeout'), {
            invocationDeadline: true
        }));
        await expect(run(createStageBudget(240000))).rejects.toThrow(/took too long/i);
        expect(mockAnalysisUpdate.mock.calls.at(-1)[0].data).toMatchObject({
            status: 'FAILED', metadata: { resumable: true, retryable: true, failureCode: 'SYS_003' }
        });
    });

    it('runs straight through when the budget is ample', async () => {
        await run(createStageBudget(240000));

        expect(mockGenerateSrsSections).toHaveBeenCalledTimes(1);
        expect(mockRepairDiagrams).toHaveBeenCalledTimes(1);
        expect(mockReflectionLoop).toHaveBeenCalledTimes(1);
    });

    it('records one quality metric for a completed run, with the audit it actually produced', async () => {
        await run(createStageBudget(240000), { promptVersion: '2.1.0' });

        expect(mockRecordQualityMetric).toHaveBeenCalledTimes(1);
        expect(mockRecordQualityMetric).toHaveBeenCalledWith(expect.objectContaining({
            analysisId: 'a1',
            userId: 'u1',
            promptVersion: '2.1.0',
            modelProvider: 'GEMINI',
            audit: { overallScore: 91 },
            ragFaithfulness: 1
        }));
    });

    it('commits completion before backfilling usage and still publishes completion if backfill fails', async () => {
        mockTokenUsageBackfill.mockRejectedValueOnce(new Error('token usage write rejected'));

        await expect(run(createStageBudget(240000))).resolves.toMatchObject({ status: 'COMPLETED' });
        expect(mockTokenUsageBackfill).toHaveBeenCalledWith({
            where: { analysisId: 'a1', projectId: null },
            data: { projectId: 'p1' }
        });
        expect(mockTransactionCommitted.mock.invocationCallOrder[0])
            .toBeLessThan(mockTokenUsageBackfill.mock.invocationCallOrder[0]);
        expect(mockPublishProgress).toHaveBeenCalledWith('a1', expect.objectContaining({
            status: 'COMPLETED', terminal: true
        }));
    });

    it('persists failure separately from checkpoint errors and publishes the terminal status', async () => {
        const saved = { poOutput: {}, archDone: true, ragContext: '' };
        prisma.analysisCheckpoint = {
            findUnique: jest.fn().mockResolvedValue({ payload: saved, stage: 'architect_complete' }),
            upsert: mockCheckpointWrite
        };
        mockGenerateSrsSections.mockRejectedValueOnce(new Error('generation failed'));
        mockCheckpointWrite.mockRejectedValueOnce(new Error('checkpoint write rejected'));

        await expect(run(createStageBudget(240000))).rejects.toMatchObject({ alreadyPersistedFailure: true });
        expect(mockAnalysisUpdate).toHaveBeenCalledWith({
            where: { id: 'a1' }, data: expect.objectContaining({ status: 'FAILED' })
        });
        expect(mockCheckpointWrite).toHaveBeenCalledTimes(1);
        expect(mockAnalysisUpdate.mock.invocationCallOrder.at(-1))
            .toBeLessThan(mockCheckpointWrite.mock.invocationCallOrder[0]);
        expect(mockPublishProgress).toHaveBeenCalledWith('a1', expect.objectContaining({
            status: 'FAILED', terminal: true
        }));
    });

    it('leaves a resumed analysis checkpoint untouched after the original failure commits', async () => {
        prisma.analysisCheckpoint = {
            findUnique: jest.fn().mockResolvedValue({
                payload: { poOutput: {}, archDone: true, ragContext: '' },
                stage: 'architect_complete'
            }),
            upsert: mockCheckpointWrite
        };
        mockGenerateSrsSections.mockRejectedValueOnce(new Error('generation failed'));
        mockLockFailedRow.mockResolvedValueOnce([]);

        await expect(run(createStageBudget(240000))).rejects.toMatchObject({ alreadyPersistedFailure: true });
        const [sql] = mockLockFailedRow.mock.calls[0];
        expect(sql.join('?')).toMatch(/"status" = 'FAILED'[\s\S]*"metadata" = \?::jsonb[\s\S]*FOR UPDATE/);
        expect(mockCheckpointWrite).not.toHaveBeenCalled();
    });

    it('resolves the default "latest" prompt version to a concrete one', async () => {
        await run(createStageBudget(240000));
        const { promptVersion } = mockRecordQualityMetric.mock.calls[0][0];
        expect(promptVersion).not.toBe('latest');
        expect(promptVersion).toMatch(/^\d+\.\d+\.\d+$/);
    });

    it('records no metric for a run that paused', async () => {
        await run(createStageBudget(STAGE_COST_MS.model_section + 5000)).catch(() => {});
        expect(mockRecordQualityMetric).not.toHaveBeenCalled();
    });

    it('queues an approved model fallback instead of finalizing a quota failure as partial', async () => {
        mockReflectionLoop.mockRejectedValueOnce(Object.assign(new Error('daily quota exhausted'), {
            quotaExhausted: true
        }));
        mockSelectNextFallbackModel.mockResolvedValueOnce({
            provider: 'OPENAI',
            modelName: 'gpt-backup'
        });

        await run(createStageBudget(240000), {
            modelProvider: 'GEMINI',
            modelName: 'gemini-primary',
            allowModelFallback: true,
            fallbackModels: [{ modelProvider: 'OPENAI', modelName: 'gpt-backup' }]
        });

        expect(mockSelectNextFallbackModel).toHaveBeenCalledWith(
            'u1',
            expect.objectContaining({ allowModelFallback: true }),
            [{ provider: 'GEMINI', modelName: 'gemini-primary' }]
        );
        expect(mockEnqueueContinuation).toHaveBeenCalledWith(
            expect.objectContaining({
                analysisId: 'a1',
                settings: expect.objectContaining({
                    modelProvider: 'OPENAI',
                    modelName: 'gpt-backup'
                })
            }),
            'quota_fallback'
        );

        const statuses = mockAnalysisUpdate.mock.calls
            .map(([{ data }]) => data.status)
            .filter(Boolean);
        expect(statuses).toContain('IN_PROGRESS');
        expect(statuses).not.toContain('COMPLETED');
    });

    it('does not leave the analysis IN_PROGRESS when the fallback handoff cannot be queued', async () => {
        mockReflectionLoop.mockRejectedValueOnce(Object.assign(new Error('daily quota exhausted'), {
            quotaExhausted: true
        }));
        mockSelectNextFallbackModel.mockResolvedValueOnce({
            provider: 'OPENAI',
            modelName: 'gpt-backup'
        });
        mockEnqueueContinuation.mockRejectedValueOnce(new Error('QStash unavailable'));

        await run(createStageBudget(240000), {
            modelProvider: 'GEMINI',
            modelName: 'gemini-primary',
            allowModelFallback: true,
            fallbackModels: [{ modelProvider: 'OPENAI', modelName: 'gpt-backup' }]
        });

        const lastCall = mockAnalysisUpdate.mock.calls.at(-1)[0];
        expect(lastCall.data.status).not.toBe('IN_PROGRESS');
        expect(lastCall.data.metadata.promptSettings?.modelName).not.toBe('gpt-backup');
    });

    it('checks both ownership values on the quota fallback and skips a superseded continuation', async () => {
        analysisRow.metadata = { workerDispatchId: 'dispatch-1', workerExecutionToken: 'owner-1' };
        mockReflectionLoop.mockRejectedValueOnce(Object.assign(new Error('daily quota exhausted'), {
            quotaExhausted: true
        }));
        mockSelectNextFallbackModel.mockResolvedValueOnce({ provider: 'OPENAI', modelName: 'gpt-backup' });
        mockAnalysisUpdateMany.mockResolvedValueOnce({ count: 0 });

        await expect(run(createStageBudget(240000), { allowModelFallback: true }, { executionToken: 'owner-1' }))
            .rejects.toMatchObject({ code: 'LEASE_ABORTED', statusCode: 409 });

        expect(mockAnalysisUpdateMany).toHaveBeenCalledTimes(1);
        expect(mockAnalysisUpdateMany).toHaveBeenCalledWith({
            where: { id: 'a1', status: 'IN_PROGRESS', AND: [
                { metadata: { path: ['workerDispatchId'], equals: 'dispatch-1' } },
                { metadata: { path: ['workerExecutionToken'], equals: 'owner-1' } }
            ] },
            data: expect.objectContaining({ status: 'IN_PROGRESS' })
        });
        expect(mockEnqueueContinuation).not.toHaveBeenCalled();
        expect(mockAnalysisUpdate.mock.calls.some(([{ data }]) => data.status)).toBe(false);
    });

    it('keeps an exhausted fallback chain resumable with its checkpoint', async () => {
        mockReflectionLoop.mockRejectedValueOnce(Object.assign(new Error('daily quota exhausted'), {
            quotaExhausted: true
        }));
        mockSelectNextFallbackModel.mockResolvedValueOnce(null);

        await run(createStageBudget(240000), {
            modelProvider: 'GEMINI',
            modelName: 'gemini-primary',
            allowModelFallback: true,
            fallbackModels: [{ modelProvider: 'OPENAI', modelName: 'gpt-backup' }]
        });

        const lastCall = mockAnalysisUpdate.mock.calls.at(-1)[0];
        expect(lastCall.data.status).toBe('FAILED');
        expect(lastCall.data.resultQuality).toBe('PARTIAL');
        expect(lastCall.data.metadata.resumable).toBe(true);
        expect(lastCall.data.metadata.checkpoint.srsDraft).toBeDefined();
        expect(lastCall.data.metadata.userFriendlyError).toMatch(/add another approved model and resume/i);
    });
});

it('does not write a second failure after the queue recorded a failed fallback handoff', async () => {
    mockReflectionLoop.mockRejectedValueOnce(Object.assign(new Error('daily quota exhausted'), {
        quotaExhausted: true
    }));
    mockSelectNextFallbackModel.mockResolvedValueOnce({ provider: 'OPENAI', modelName: 'gpt-backup' });
    mockEnqueueContinuation.mockResolvedValueOnce({ continued: false, failed: true });

    await run(createStageBudget(240000), { allowModelFallback: true });
    expect(mockAnalysisUpdate.mock.calls.map(([{ data }]) => data.status)).not.toContain('FAILED');
});
