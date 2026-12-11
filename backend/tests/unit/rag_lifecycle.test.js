import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockEmbedText = jest.fn();
const mockEmbedBatch = jest.fn();
const mockEmbedTextWithMeta = jest.fn();
const mockEmbedBatchWithMeta = jest.fn();
const mockBackfillMissingChunkVectors = jest.fn();
const mockPublishRoomEvent = jest.fn().mockResolvedValue(undefined);
const mockInvalidateProjectMembersCaches = jest.fn().mockResolvedValue(undefined);
const mockAssertAnalysisCapability = jest.fn();
const mockResolveAnalysisAccess = jest.fn();

const mockTx = {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn().mockResolvedValue(1),
    analysis: {
        findMany: jest.fn(),
        update: jest.fn()
    },
    knowledgeChunk: {
        updateMany: jest.fn(),
        createMany: jest.fn()
    },
    graphEdge: {
        updateMany: jest.fn()
    }
};

const mockPrisma = {
    $transaction: jest.fn(async (fn) => fn(mockTx)),
    $queryRaw: jest.fn(),
    analysis: {
        findFirst: jest.fn(),
        findUnique: jest.fn()
    },
    // Read by the shared-pool decision at finalize. Left unmocked a lookup throws, which the
    // decision treats as "do not share".
    user: { findUnique: jest.fn() },
    project: { findUnique: jest.fn() },
    organization: { findFirst: jest.fn() },
    organizationMember: { findFirst: jest.fn() },
    team: { findFirst: jest.fn() },
    teamMember: { findFirst: jest.fn() }
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    REDACTED_PATHS: []
}));
jest.unstable_mockModule('../../src/services/knowledge/embeddingService.js', () => ({
    embedText: mockEmbedText,
    embedBatch: mockEmbedBatch,
    embedTextWithMeta: mockEmbedTextWithMeta,
    embedBatchWithMeta: mockEmbedBatchWithMeta,
    backfillMissingChunkVectors: mockBackfillMissingChunkVectors
}));
jest.unstable_mockModule('../../src/services/collabService.js', () => ({
    publishRoomEvent: mockPublishRoomEvent,
    resetCollabEpochTx: jest.fn()
}));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    analysisAccessWhere: (userId) => ({ userId }),
    projectAccessWhere: (userId) => ({ userId }),
    analysisVisibilitySql: jest.fn(),
    assertOwned: jest.fn(),
    evaluateProjectAccess: jest.fn(),
    assertAnalysisAccess: jest.fn(),
    assertAnalysisCapability: mockAssertAnalysisCapability,
    assertProjectAccess: jest.fn(),
    assertProjectCapability: jest.fn(),
    assertTeamAccess: jest.fn(),
    resolveTeamAccess: jest.fn(),
    invalidateProjectMembersCaches: mockInvalidateProjectMembersCaches,
    invalidateTeamMembersCaches: jest.fn(),
    resolveAnalysisAccess: mockResolveAnalysisAccess,
    resolveProjectAccess: jest.fn(),
    ORG_ROLE_RANK: {},
    hasMinimumOrgRole: jest.fn(() => true),
    computeOrgCapabilities: jest.fn(() => ({})),
    assertOrgAccess: jest.fn(),
    assertOrgCapability: jest.fn(),
    resolveOrgAccess: jest.fn(),
    organizationAccessWhere: jest.fn(() => ({})),
    teamAccessWhere: jest.fn(() => ({}))
}));
jest.unstable_mockModule('../../src/services/analysisService.js', () => ({
    getUserAnalyses: jest.fn(),
    getAnalysisById: jest.fn(),
    getAnalysisHistory: jest.fn(),
    deleteAnalysis: jest.fn(),
    createDraftAnalysis: jest.fn(),
    performAnalysis: jest.fn()
}));
jest.unstable_mockModule('../../src/services/queueService.js', () => ({
    addAnalysisJob: jest.fn(),
    getJobStatus: jest.fn(),
    resumeAnalysisJob: jest.fn(),
    enqueueContinuation: jest.fn(),
    enqueueKnowledgeBackfill: jest.fn().mockResolvedValue({ queued: true }),
    enqueueGraphExtraction: jest.fn().mockResolvedValue({ queued: true })
}));
jest.unstable_mockModule('../../src/services/chatService.js', () => ({ processChat: jest.fn(), processChatStream: jest.fn() }));
jest.unstable_mockModule('../../src/services/surgicalRefineService.js', () => ({ surgicalRefine: jest.fn() }));
jest.unstable_mockModule('../../src/services/diffService.js', () => ({ compareAnalyses: jest.fn() }));
jest.unstable_mockModule('../../src/services/qualityService.js', () => ({ lintRequirements: jest.fn(), checkAlignment: jest.fn() }));
jest.unstable_mockModule('../../src/services/validationService.js', () => ({ validateRequirements: jest.fn(), autoFixRequirements: jest.fn() }));
jest.unstable_mockModule('../../src/services/aiService.js', () => ({ repairDiagram: jest.fn() }));
jest.unstable_mockModule('../../src/services/knowledge/reuseService.js', () => ({ findReuseCandidate: jest.fn() }));
jest.unstable_mockModule('../../src/services/quotaService.js', () => ({ assertWithinQuota: jest.fn() }));
jest.unstable_mockModule('../../src/services/featureService.js', () => ({ expandFeatureContent: jest.fn() }));
jest.unstable_mockModule('../../src/services/pdfExportService.js', () => ({ compileLatexToPdf: jest.fn() }));
jest.unstable_mockModule('../../src/services/reconciliationService.js', () => ({ runReconciliation: jest.fn() }));
jest.unstable_mockModule('../../src/services/knowledge/graphService.js', () => ({ extractGraph: jest.fn() }));

const { finalizeAnalysis } = await import('../../src/controllers/analysisController.js');
const { backfillKnowledgeJob } = await import('../../src/controllers/workerController.js');
const { deliverClaimedOutboxEvent } = await import('../../src/services/outboxRelayService.js');
const { OUTBOX_EVENT_TYPES } = await import('../../src/contracts/events.js');

const makeRes = () => ({
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis()
});

describe('RAG Lifecycle: Finalize chunking, lineage superseding & QStash backfill', () => {
    const prevEnv = { ...process.env };

    beforeEach(() => {
        jest.clearAllMocks();
        process.env = {
            ...prevEnv,
            MOCK_AI: 'true',
            BACKEND_URL: 'https://backend.example.com'
        };
        mockTx.$queryRaw.mockResolvedValue([{ id: 'a-v2', isFinalized: false }]);
        mockTx.analysis.findMany.mockResolvedValue([{ id: 'a-v1' }]);
        mockTx.analysis.update.mockResolvedValue({});
        mockTx.knowledgeChunk.updateMany.mockResolvedValue({ count: 2 });
        mockTx.knowledgeChunk.createMany.mockResolvedValue({ count: 3 });
        mockTx.graphEdge.updateMany.mockResolvedValue({ count: 4 });
    });

    afterEach(() => {
        process.env = prevEnv;
    });

    it('normalizes flat Volere functionalRequirements, splits oversized items into indexed sub-chunks, normalizes qualityScore to [0..1], and retires prior rootId lineage', async () => {
        const longReqDesc = (i) => `BH-REQ-${i}: ${'Requirement validation detail '.repeat(25)}`;
        mockAssertAnalysisCapability.mockResolvedValue({
            analysis: {
                id: 'a-v2',
                rootId: 'a-v1',
                projectId: 'proj-volere',
                userId: 'user-1',
                isFinalized: false,
                inputText: 'Billing reconciliation specification for multi-currency ledger.',
                metadata: {},
                resultJson: {
                    qualityAudit: { score: 92 },
                    functionalRequirements: [
                        {
                            id: 'BH-REQ-01',
                            title: 'Multi-Currency Reconciliation',
                            description: longReqDesc(1),
                            functionalRequirements: [
                                { id: 'BH-REQ-01A', description: longReqDesc('1A'), fitCriterion: '99.9% exact match' },
                                { id: 'BH-REQ-01B', description: longReqDesc('1B'), fitCriterion: 'Zero duplicate entries' },
                                { id: 'BH-REQ-01C', description: longReqDesc('1C'), fitCriterion: 'Audit trail logged' }
                            ]
                        }
                    ]
                }
            }
        });

        const req = { params: { id: 'a-v2' }, body: {}, user: { userId: 'user-1' } };
        const res = makeRes();
        const next = jest.fn();

        await finalizeAnalysis(req, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(200);

        // Prior version chunks & graph edges retired inside transaction
        expect(mockTx.knowledgeChunk.updateMany).toHaveBeenCalledWith({
            where: { sourceAnalysisId: { in: ['a-v1'] }, isActive: true },
            data: { isActive: false, supersededAt: expect.any(Date) }
        });
        expect(mockTx.graphEdge.updateMany).toHaveBeenCalledWith({
            where: { sourceAnalysisId: { in: ['a-v1'] }, isActive: true },
            data: { isActive: false }
        });

        // Bounded sub-chunks created with sequential chunkIndex, chunkText, projectId, and [0..1] score
        const createdChunks = mockTx.knowledgeChunk.createMany.mock.calls[0][0].data;
        expect(createdChunks.length).toBeGreaterThan(1);
        expect(createdChunks[0]).toEqual(expect.objectContaining({
            type: 'FEATURE',
            projectId: 'proj-volere',
            chunkIndex: 0,
            isActive: true,
            qualityScore: 0.92
        }));
        expect(createdChunks[1].chunkIndex).toBe(1);
        expect(createdChunks[0].chunkText).toContain('Multi-Currency Reconciliation (Part 1/');
        expect(createdChunks[0].chunkText).not.toContain('undefined');
    });

    describe('which finalized chunks join the shared pool', () => {
        const draft = (project, versionOwner = 'author') => ({
            analysis: {
                id: 'a-v2', rootId: 'a-v2', projectId: project ? 'proj-1' : null, project, userId: versionOwner, isFinalized: false,
                inputText: 'Billing reconciliation specification for multi-currency ledger.',
                metadata: {},
                resultJson: { functionalRequirements: [{ id: 'R-1', title: 'Reconcile', description: 'Match ledgers nightly.', fitCriterion: '99.9% match' }] }
            }
        });
        const flags = () => mockTx.knowledgeChunk.createMany.mock.calls[0][0].data.map((c) => c.sharedPool);
        const finalizeAs = async (userId) => {
            const res = makeRes();
            await finalizeAnalysis({ params: { id: 'a-v2' }, body: {}, user: { userId } }, res, jest.fn());
            expect(res.status).toHaveBeenCalledWith(200);
        };
        beforeEach(() => {
            mockPrisma.user.findUnique.mockResolvedValue({ plan: 'PERSONAL', indexingProvider: null, contributeToPool: true, deletedAt: null });
            mockPrisma.project.findUnique.mockResolvedValue({ teamId: null, organizationId: null });
            for (const m of [mockPrisma.organization, mockPrisma.organizationMember, mockPrisma.team, mockPrisma.teamMember]) {
                m.findFirst.mockResolvedValue(null);
            }
        });

        it('a Personal author\'s personal document is shared', async () => {
            mockAssertAnalysisCapability.mockResolvedValue(draft({ id: 'proj-1', teamId: null, organizationId: null, team: null }));
            await finalizeAs('author');
            expect(flags().length).toBeGreaterThan(0);
            expect(flags().every((f) => f === true)).toBe(true);
        });

        it('a Pro author who switched sharing off is not shared', async () => {
            mockPrisma.user.findUnique.mockResolvedValue({ plan: 'PRO', indexingProvider: null, contributeToPool: false, deletedAt: null });
            mockAssertAnalysisCapability.mockResolvedValue(draft({ id: 'proj-1', teamId: null, organizationId: null, team: null }));
            await finalizeAs('author');
            expect(flags().every((f) => f === false)).toBe(true);
        });

        it('organization and team documents are never shared', async () => {
            mockPrisma.project.findUnique.mockResolvedValue({ teamId: null, organizationId: 'org-1' });
            mockAssertAnalysisCapability.mockResolvedValue(draft({ id: 'proj-1', teamId: null, organizationId: 'org-1', team: null }));
            await finalizeAs('author');
            expect(flags().every((f) => f === false)).toBe(true);
        });

        it('a document someone else finalizes is not shared on the author\'s behalf', async () => {
            mockAssertAnalysisCapability.mockResolvedValue(draft({ id: 'proj-1', teamId: null, organizationId: null, team: null }));
            await finalizeAs('collaborator');
            expect(flags().every((f) => f === false)).toBe(true);
        });

        it('a failed lookup shares nothing and still finalizes', async () => {
            mockPrisma.user.findUnique.mockRejectedValue(new Error('db down'));
            mockAssertAnalysisCapability.mockResolvedValue(draft({ id: 'proj-1', teamId: null, organizationId: null, team: null }));
            await finalizeAs('author');
            expect(flags().every((f) => f === false)).toBe(true);
        });
    });

    describe('whose indexing choice governs the text when someone else finalizes', () => {
        // 'a-v2' is a version made by `versionOwner`; the first version in its chain was written by 'author'.
        const draft = (project, versionOwner = 'author') => ({
            analysis: {
                id: 'a-v2',
                rootId: 'a-v1',
                projectId: 'proj-1',
                project,
                userId: versionOwner,
                isFinalized: false,
                inputText: 'Billing reconciliation specification for multi-currency ledger.',
                metadata: {},
                resultJson: {
                    functionalRequirements: [{ id: 'R-1', title: 'Reconcile', description: 'Match ledgers nightly.', fitCriterion: '99.9% match' }]
                }
            }
        });
        const finalizeAs = async (userId) => {
            process.env.MOCK_AI = 'false';
            mockPrisma.analysis.findUnique.mockResolvedValue({ userId: 'author' });
            mockEmbedTextWithMeta.mockResolvedValue({ vector: Array(768).fill(0.1), embeddingModel: 'bge-base-en-v1.5' });
            mockEmbedBatchWithMeta.mockImplementation(async (texts) => ({ vectors: texts.map(() => Array(768).fill(0.1)), embeddingModel: 'bge-base-en-v1.5' }));
            const res = makeRes();
            await finalizeAnalysis({ params: { id: 'a-v2' }, body: {}, user: { userId } }, res, jest.fn());
            expect(res.status).toHaveBeenCalledWith(200);
        };

        it('a teammate finalizing a shared workspace document embeds with the author\'s choice', async () => {
            mockAssertAnalysisCapability.mockResolvedValue(draft({ id: 'proj-1', organizationId: null, team: { organizationId: null } }));
            await finalizeAs('teammate');
            expect(mockEmbedTextWithMeta).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ userId: 'author', organizationId: null }));
            expect(mockEmbedBatchWithMeta).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ userId: 'author', organizationId: null }));
        });

        it('a version a teammate made by editing or regenerating is still indexed with the first author\'s choice', async () => {
            mockAssertAnalysisCapability.mockResolvedValue(draft({ id: 'proj-1', organizationId: null, team: { organizationId: null } }, 'editor'));
            await finalizeAs('editor');
            expect(mockPrisma.analysis.findUnique).toHaveBeenCalledWith({ where: { id: 'a-v1' }, select: { userId: true } });
            expect(mockEmbedTextWithMeta).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ userId: 'author' }));
            expect(mockEmbedBatchWithMeta).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ userId: 'author' }));
        });

        it('organization work still embeds as the caller, because the organization policy decides there', async () => {
            mockAssertAnalysisCapability.mockResolvedValue(draft({ id: 'proj-1', organizationId: 'org-1', team: null }));
            await finalizeAs('member');
            expect(mockEmbedTextWithMeta).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ userId: 'member', organizationId: 'org-1' }));
            expect(mockEmbedBatchWithMeta).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ userId: 'member', organizationId: 'org-1' }));
        });
    });

    it('routes KNOWLEDGE_BACKFILL outbox events to /api/v1/worker/backfill-knowledge and runs worker handler safely', async () => {
        const publisher = jest.fn().mockResolvedValue({ messageId: 'qmsg-bf-1' });
        mockPrisma.outboxEvent = { update: jest.fn().mockResolvedValue({}) };

        const delivered = await deliverClaimedOutboxEvent({
            id: 'evt-bf-1',
            eventType: OUTBOX_EVENT_TYPES.KNOWLEDGE_BACKFILL,
            dispatchId: 'disp-bf-1',
            attempts: 1,
            payload: { analysisId: 'a-1', userId: 'u-1', dispatchId: 'disp-bf-1' }
        }, publisher);

        expect(delivered.delivered).toBe(true);
        expect(publisher).toHaveBeenCalledWith(expect.objectContaining({
            url: 'https://backend.example.com/api/v1/worker/backfill-knowledge',
            failureCallback: undefined,
            retries: 2
        }));

        mockPrisma.analysis.findFirst.mockResolvedValue({ userId: 'u-1' });
        mockBackfillMissingChunkVectors.mockResolvedValue({ scanned: 3, updated: 3 });

        const workerRes = makeRes();
        await backfillKnowledgeJob({ body: { analysisId: 'a-1', userId: 'u-1', traceId: 't-1' } }, workerRes, jest.fn());
        expect(workerRes.status).toHaveBeenCalledWith(200);
        expect(workerRes.json).toHaveBeenCalledWith({
            success: true,
            analysisId: 'a-1',
            scanned: 3,
            updated: 3
        });
    });
});
