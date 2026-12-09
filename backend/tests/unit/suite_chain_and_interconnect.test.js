import { jest } from '@jest/globals';
import { getFormat } from '../../src/formats/index.js';

const mockAddAnalysisJob = jest.fn();
const mockResolveEffectiveFormatSpec = jest.fn(async ({ formatId }) => ({
    spec: getFormat(formatId || 'ieee830'),
    templateId: null,
    templateVersion: 1,
    documentCategory: getFormat(formatId || 'ieee830').category || 'SRS',
    isCustom: false
}));
const mockAssertAnalysisAccess = jest.fn();
const mockAssertProjectAccess = jest.fn();

let suitesStore;
let analysesStore;
let tracesStore;
let projectsStore;
let seq;

const makePrismaMock = () => ({
    analysisSuite: {
        findUnique: jest.fn(async ({ where }) => {
            const suite = suitesStore.get(where.id);
            if (!suite) return null;
            return {
                ...suite,
                project: projectsStore.get(suite.projectId) || { id: suite.projectId, organizationId: suite.organizationId },
                analyses: [...analysesStore.values()]
                    .filter((a) => a.suiteId === suite.id)
                    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
                traces: tracesStore.filter((t) => t.suiteId === suite.id)
            };
        }),
        findMany: jest.fn(async () => [...suitesStore.values()]),
        create: jest.fn(async ({ data }) => {
            const id = `suite-${++seq}`;
            const row = { id, createdAt: new Date(), updatedAt: new Date(), ...data };
            suitesStore.set(id, row);
            return row;
        }),
        update: jest.fn(async ({ where, data }) => {
            const existing = suitesStore.get(where.id);
            if (!existing) throw new Error('Suite not found');
            const updated = { ...existing, ...data, updatedAt: new Date() };
            suitesStore.set(where.id, updated);
            return updated;
        })
    },
    analysis: {
        findUnique: jest.fn(async ({ where }) => analysesStore.get(where.id) || null),
        findFirst: jest.fn(async ({ where }) => {
            return [...analysesStore.values()]
                .filter((a) => !where.rootId || a.rootId === where.rootId)
                .sort((a, b) => (b.version || 0) - (a.version || 0))[0] || null;
        }),
        create: jest.fn(async ({ data }) => {
            const id = data.id || `an-${++seq}`;
            const row = { id, createdAt: new Date(seq * 1000), ...data };
            analysesStore.set(id, row);
            return row;
        }),
        update: jest.fn(async ({ where, data }) => {
            const cur = analysesStore.get(where.id);
            if (!cur) throw new Error('Analysis not found');
            const updated = { ...cur, ...data };
            analysesStore.set(where.id, updated);
            return updated;
        })
    },
    project: {
        findUnique: jest.fn(async ({ where }) => projectsStore.get(where.id) || null),
        create: jest.fn(async ({ data }) => {
            const id = `proj-${++seq}`;
            const row = { id, ...data };
            projectsStore.set(id, row);
            return row;
        })
    },
    crossDocRequirementTrace: {
        createMany: jest.fn(async ({ data }) => {
            for (const row of data) {
                const dup = tracesStore.some(
                    (t) => t.suiteId === row.suiteId
                        && t.upstreamAnalysisId === row.upstreamAnalysisId
                        && t.upstreamReqId === row.upstreamReqId
                        && t.downstreamAnalysisId === row.downstreamAnalysisId
                        && t.downstreamReqId === row.downstreamReqId
                        && t.relationType === row.relationType
                );
                if (!dup) tracesStore.push({ id: `tr-${tracesStore.length + 1}`, ...row });
            }
        }),
        create: jest.fn(async ({ data }) => {
            const dup = tracesStore.some(
                (t) => t.suiteId === data.suiteId
                    && t.upstreamAnalysisId === data.upstreamAnalysisId
                    && t.upstreamReqId === data.upstreamReqId
                    && t.downstreamAnalysisId === data.downstreamAnalysisId
                    && t.downstreamReqId === data.downstreamReqId
                    && t.relationType === data.relationType
            );
            if (dup) {
                const err = new Error('Unique constraint');
                err.code = 'P2002';
                throw err;
            }
            const row = { id: `tr-${tracesStore.length + 1}`, ...data };
            tracesStore.push(row);
            return row;
        }),
        findFirst: jest.fn(async ({ where }) => tracesStore.find((t) => t.id === where.id && (!where.suiteId || t.suiteId === where.suiteId)) || null),
        delete: jest.fn(async ({ where }) => {
            tracesStore = tracesStore.filter((t) => t.id !== where.id);
        }),
        update: jest.fn(async ({ where, data }) => {
            const idx = tracesStore.findIndex((t) => t.id === where.id);
            if (idx < 0) return null;
            tracesStore[idx] = { ...tracesStore[idx], ...data };
            return tracesStore[idx];
        }),
        updateMany: jest.fn(async ({ where, data }) => {
            tracesStore = tracesStore.map((t) => (where.id?.in?.includes(t.id) ? { ...t, ...data } : t));
        })
    },
    auditLog: { create: jest.fn() },
    $queryRaw: jest.fn(async () => []),
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
});

const mockPrisma = makePrismaMock();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/services/queueService.js', () => ({
    addAnalysisJob: mockAddAnalysisJob
}));
jest.unstable_mockModule('../../src/services/templateService.js', () => ({
    resolveEffectiveFormatSpec: mockResolveEffectiveFormatSpec
}));
jest.unstable_mockModule('../../src/services/collabService.js', () => ({
    resetCollabEpochTx: jest.fn(),
    publishRoomEvent: jest.fn()
}));
jest.unstable_mockModule('../../src/middleware/auditLogger.js', () => ({
    auditOrgAction: jest.fn()
}));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    assertAnalysisAccess: mockAssertAnalysisAccess,
    assertOrgAccess: jest.fn(),
    assertOrgCapability: jest.fn(),
    assertProjectAccess: mockAssertProjectAccess,
    assertTeamAccess: jest.fn(),
    invalidateProjectMembersCaches: jest.fn(),
    projectAccessWhere: jest.fn((userId) => ({ userId }))
}));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderKey: jest.fn(async () => ({ provider: 'openai', apiKey: 'test-key' }))
}));

const {
    loadUpstreamSuiteContext,
    syncCompletedAnalysisWithSuite,
    syncFailedAnalysisWithSuite
} = await import('../../src/services/suiteChainService.js');
const {
    generateSuiteChain,
    createSuiteFromAnalysis,
    attachAnalysisToSuiteSlot,
    createManualSuiteTrace,
    deleteManualSuiteTrace,
    syncSuspectSuiteNode
} = await import('../../src/services/suiteService.js');
const { analyzeChangeImpact } = await import('../../src/services/impactService.js');

beforeEach(() => {
    jest.clearAllMocks();
    process.env.MOCK_AI = 'true';
    suitesStore = new Map();
    analysesStore = new Map();
    tracesStore = [];
    projectsStore = new Map([
        ['proj-personal', { id: 'proj-personal', userId: 'user-1', organizationId: null, team: null }],
        ['proj-org-b', { id: 'proj-org-b', userId: 'user-1', organizationId: 'org-2', team: null }]
    ]);
    seq = 0;
    mockAssertProjectAccess.mockResolvedValue({ project: projectsStore.get('proj-personal') });
    mockAssertAnalysisAccess.mockImplementation(async (analysisId) => ({
        analysis: analysesStore.get(analysisId)
    }));
    mockAddAnalysisJob.mockImplementation(async (userId, text, projectId, settings) => {
        const id = `job-${++seq}`;
        const row = {
            id,
            userId,
            projectId,
            suiteId: settings?.suiteId || null,
            suiteSlotKey: settings?.suiteSlotKey || null,
            documentCategory: settings?.documentCategory || null,
            status: 'PENDING',
            version: 1,
            rootId: id,
            title: settings?.projectName || 'Pending',
            inputText: text,
            resultJson: {},
            createdAt: new Date()
        };
        analysesStore.set(id, row);
        return { id, status: 'PENDING' };
    });
});

describe('Phase 3: interconnected suite AI orchestration & trace services', () => {
    it('generateSuiteChain creates URS+FRS+DSW suite in personal workspace and queues only root wave 0', async () => {
        const res = await generateSuiteChain('user-1', {
            name: 'Telemetry Suite',
            blueprintId: 'urs-frs-dsw',
            projectId: 'proj-personal',
            systemBrief: 'Build an audited telemetry ingestion and compliance portal.',
            mode: 'ai',
            modelProvider: 'openai',
            modelName: 'gpt-4o'
        });

        expect(res.mode).toBe('ai');
        expect(res.queuedJobs).toHaveLength(1);
        expect(res.queuedJobs[0].slotKey).toBe('urs');
        expect(mockAddAnalysisJob).toHaveBeenCalledTimes(1);

        const [, , , jobSettings] = mockAddAnalysisJob.mock.calls[0];
        expect(jobSettings).toMatchObject({
            suiteId: res.suite.id,
            suiteSlotKey: 'urs',
            format: 'urs'
        });
        expect(res.suite.slots.find((s) => s.slotKey === 'urs')?.status).toBe('IN_PROGRESS');
        expect(res.suite.slots.find((s) => s.slotKey === 'frs')?.status).toBe('QUEUED');
        expect(res.suite.slots.find((s) => s.slotKey === 'dsw')?.status).toBe('QUEUED');
    });

    it('injects upstream URS requirements into FRS prompt context and triggers downstream wave cleanly', async () => {
        const chainRes = await generateSuiteChain('user-1', {
            name: 'Pharma Suite',
            blueprintId: 'urs-frs-dsw',
            projectId: 'proj-personal',
            systemBrief: '21 CFR Part 11 audit trail and cold-chain dosing telemetry.',
            mode: 'ai'
        });
        const suiteId = chainRes.suite.id;
        const ursId = chainRes.queuedJobs[0].jobId;

        // Simulate URS AI job completing with structured URS requirements
        const ursDoc = {
            ...(analysesStore.get(ursId)),
            status: 'COMPLETED',
            title: 'Pharma Suite URS',
            resultJson: {
                formatId: 'urs',
                projectTitle: 'Pharma Suite — URS',
                userNeeds: [
                    { id: 'URS-1', description: 'Record tamper-evident operator audit logs for dosing calibration.', priority: 'Must', verificationMethod: 'Test' },
                    { id: 'URS-2', description: 'Enforce dual electronic signatures on batch release thresholds.', priority: 'Must', verificationMethod: 'Demonstration' }
                ]
            }
        };
        analysesStore.set(ursId, ursDoc);

        const enqueuedNext = jest.fn(async ({ slot }) => ({ id: `next-${slot.slotKey}`, status: 'PENDING' }));
        const syncRes = await syncCompletedAnalysisWithSuite({
            analysis: ursDoc,
            client: mockPrisma,
            enqueueSlotFn: enqueuedNext
        });

        expect(syncRes.enqueuedNextWave).toEqual(['frs']);
        expect(enqueuedNext).toHaveBeenCalledTimes(1);

        // Downstream FRS prompt receives exact URS-1 & URS-2 IDs
        const upstreamCtx = await loadUpstreamSuiteContext({ suiteId, slotKey: 'frs', client: mockPrisma });
        expect(upstreamCtx.promptContextBlock).toContain('URS-1');
        expect(upstreamCtx.promptContextBlock).toContain('URS-2');
        expect(upstreamCtx.upstreamRequirements).toHaveLength(2);

        // Now complete FRS citing URS-1 explicitly via sourceId and URS-2 via domain token overlap
        const frsId = 'next-frs';
        const frsDoc = {
            id: frsId,
            userId: 'user-1',
            projectId: 'proj-personal',
            suiteId,
            suiteSlotKey: 'frs',
            status: 'COMPLETED',
            version: 1,
            title: 'Pharma Suite FRS',
            createdAt: new Date(Date.now() + 5000),
            resultJson: {
                formatId: 'frs',
                projectTitle: 'Pharma Suite — FRS',
                functionalModules: [
                    {
                        name: 'Audit & Signatures',
                        description: 'Core controls',
                        functionalRequirements: [
                            { id: 'FRS-1', sourceId: 'URS-1', description: 'Persist immutable append-only audit logs with hash chain.', verificationMethod: 'Test' },
                            { id: 'FRS-2', description: 'Require dual electronic signatures when batch release threshold is confirmed.', verificationMethod: 'Demonstration' }
                        ]
                    }
                ],
                traceability: [
                    { sourceReqId: 'URS-1', targetReqId: 'FRS-1', verificationId: 'TC-1', coverageStatus: 'Planned' }
                ]
            }
        };
        analysesStore.set(frsId, frsDoc);

        const syncFrs = await syncCompletedAnalysisWithSuite({
            analysis: frsDoc,
            client: mockPrisma,
            enqueueSlotFn: enqueuedNext
        });

        expect(syncFrs.enqueuedNextWave).toEqual(['dsw']);
        expect(tracesStore.length).toBeGreaterThanOrEqual(2);
        expect(tracesStore.some((t) => t.upstreamReqId === 'URS-1' && t.downstreamReqId === 'FRS-1')).toBe(true);
        expect(tracesStore.some((t) => t.upstreamReqId === 'URS-2' && t.downstreamReqId === 'FRS-2')).toBe(true);
    });

    it('counts a suite run once on a limited plan: the first document charges the allowance, later waves do not', async () => {
        const chainRes = await generateSuiteChain('user-1', {
            name: 'Allowance Suite',
            blueprintId: 'urs-frs-dsw',
            projectId: 'proj-personal',
            systemBrief: 'Build an audited telemetry ingestion and compliance portal.',
            mode: 'ai'
        });
        expect(mockAddAnalysisJob.mock.calls[0][6]).toEqual({ chargeAllowance: true });

        const ursId = chainRes.queuedJobs[0].jobId;
        const ursDoc = {
            ...(analysesStore.get(ursId)),
            status: 'COMPLETED',
            title: 'Allowance Suite URS',
            resultJson: {
                formatId: 'urs',
                projectTitle: 'Allowance Suite - URS',
                userNeeds: [{ id: 'URS-1', description: 'Record tamper-evident operator audit logs.', priority: 'Must', verificationMethod: 'Test' }]
            }
        };
        analysesStore.set(ursId, ursDoc);

        // No injected enqueue function: this exercises the real wave-two path.
        mockAddAnalysisJob.mockClear();
        await syncCompletedAnalysisWithSuite({ analysis: ursDoc, client: mockPrisma });
        expect(mockAddAnalysisJob).toHaveBeenCalledTimes(1);
        expect(mockAddAnalysisJob.mock.calls[0][6]).toEqual({ chargeAllowance: false });
    });

    it('syncFailedAnalysisWithSuite blocks dependent QUEUED slots and ends RUNNING chainRun', async () => {
        const chainRes = await generateSuiteChain('user-1', {
            name: 'Failure Chain',
            blueprintId: 'urs-frs-dsw',
            projectId: 'proj-personal',
            systemBrief: 'Telemetry monitoring suite.',
            mode: 'ai'
        });
        const suiteId = chainRes.suite.id;
        await syncFailedAnalysisWithSuite({
            analysisId: chainRes.queuedJobs[0].jobId,
            suiteId,
            slotKey: 'urs',
            reason: 'Provider timeout',
            client: mockPrisma
        });

        const stored = suitesStore.get(suiteId);
        expect(stored.blueprintSnapshot.slots.find((s) => s.slotKey === 'urs')?.status).toBe('FAILED');
        expect(stored.blueprintSnapshot.slots.find((s) => s.slotKey === 'frs')?.status).toBe('BLOCKED');
        expect(stored.blueprintSnapshot.slots.find((s) => s.slotKey === 'dsw')?.status).toBe('BLOCKED');
        expect(stored.blueprintSnapshot.chainRun.status).toBe('FAILED');
    });

    it('createSuiteFromAnalysis links an existing standalone doc and auto-generates downstream slots', async () => {
        const existingId = 'an-standalone';
        analysesStore.set(existingId, {
            id: existingId,
            userId: 'user-1',
            projectId: 'proj-personal',
            status: 'COMPLETED',
            documentCategory: 'URS',
            title: 'Existing Calibration URS',
            inputText: 'Electronic balance calibration workflow with audit logs.',
            resultJson: {
                formatId: 'urs',
                projectTitle: 'Existing Calibration URS',
                userNeeds: [
                    { id: 'URS-1', description: 'Calibration tolerances must lock below 0.01mg drift.' }
                ]
            },
            createdAt: new Date()
        });

        const derived = await createSuiteFromAnalysis('user-1', existingId, {
            blueprintId: 'urs-frs-dsw',
            autoGenerateRemaining: true,
            mode: 'scaffold'
        });

        expect(derived.attachedSlotKey).toBe('urs');
        expect(derived.suite.slots.find((s) => s.slotKey === 'urs')?.analysisId).toBe(existingId);
        expect(derived.suite.slots.find((s) => s.slotKey === 'frs')?.status).toBe('COMPLETED');
        expect(derived.suite.slots.find((s) => s.slotKey === 'dsw')?.status).toBe('COMPLETED');
        expect(tracesStore.some((t) => t.upstreamAnalysisId === existingId && t.upstreamReqId === 'URS-1')).toBe(true);
    });

    it('attachAnalysisToSuiteSlot blocks cross-organization attachment and supports manual traces & cross-doc impact', async () => {
        const res = await generateSuiteChain('user-1', {
            name: 'Connected Trace Suite',
            blueprintId: 'urs-frs-dsw',
            projectId: 'proj-personal',
            systemBrief: 'Pump calibration & safety cutoffs.',
            mode: 'scaffold'
        });
        const suiteId = res.suite.id;
        const ursDoc = analysesStore.get(res.suite.slots.find((s) => s.slotKey === 'urs').analysisId);
        const frsDoc = analysesStore.get(res.suite.slots.find((s) => s.slotKey === 'frs').analysisId);

        // Cross-org document must be rejected
        analysesStore.set('an-other-org', {
            id: 'an-other-org',
            projectId: 'proj-org-b',
            status: 'COMPLETED',
            resultJson: { formatId: 'gamp5-dsw', projectTitle: 'Org B DSW' },
            createdAt: new Date()
        });
        await expect(attachAnalysisToSuiteSlot('user-1', suiteId, 'dsw', { analysisId: 'an-other-org' }))
            .rejects.toMatchObject({ statusCode: 403 });

        // Manual trace link creation & deletion + cross-doc impact
        const manualTrace = await createManualSuiteTrace('user-1', suiteId, {
            upstreamAnalysisId: ursDoc.id,
            upstreamReqId: 'URS-1',
            downstreamAnalysisId: frsDoc.id,
            downstreamReqId: 'FRS-99',
            relationType: 'RELATED'
        });
        expect(manualTrace.relationType).toBe('RELATED');

        // Verify impactService returns crossDocImpacts
        const impact = await analyzeChangeImpact({
            analysisId: ursDoc.id,
            userId: 'user-1',
            reqIds: ['URS-1'],
            client: {
                graphNode: { findMany: async () => [] },
                graphEdge: { findMany: async () => [] },
                requirementLink: { findMany: async () => [] },
                crossDocRequirementTrace: {
                    findMany: async () => tracesStore
                        .filter((t) => t.upstreamAnalysisId === ursDoc.id && t.upstreamReqId === 'URS-1')
                        .map((t) => ({
                            ...t,
                            upstreamAnalysis: { id: ursDoc.id, title: ursDoc.title, suiteSlotKey: 'urs', documentCategory: 'URS' },
                            downstreamAnalysis: { id: frsDoc.id, title: frsDoc.title, suiteSlotKey: 'frs', documentCategory: 'FRS' }
                        }))
                }
            }
        });
        expect(impact.crossDocImpacts.some((c) => c.targetReqId === 'FRS-99' && c.direction === 'downstream')).toBe(true);

        // Sync suspect node cleanly triggers AI or scaffold regen
        await syncSuspectSuiteNode('user-1', suiteId, 'frs', { mode: 'scaffold', guidance: 'Confirm tolerance change' });

        await deleteManualSuiteTrace('user-1', suiteId, manualTrace.id);
        expect(tracesStore.some((t) => t.id === manualTrace.id)).toBe(false);
    });
});
