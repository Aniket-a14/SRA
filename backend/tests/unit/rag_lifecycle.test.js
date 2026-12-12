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
const mockDetectPersonNames = jest.fn();

const mockTx = {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn().mockResolvedValue(1),
    analysis: {
        findMany: jest.fn(),
        update: jest.fn()
    },
    knowledgeChunk: {
        updateMany: jest.fn(),
        createMany: jest.fn(),
        count: jest.fn()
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
jest.unstable_mockModule('../../src/services/knowledge/personalData.js', () => ({
    detectPersonNames: mockDetectPersonNames
}));
jest.unstable_mockModule('../../src/services/collabService.js', () => ({
    publishRoomEvent: mockPublishRoomEvent,
    resetCollabEpochTx: jest.fn()
}));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    analysisAccessWhere: (userId) => ({ userId }),
    projectAccessWhere: (userId) => ({ userId }),
    analysisVisibilitySql: jest.fn(),
    analysisWorkspaceVisibilitySql: jest.fn(),
    personalAnalysisVisibilitySql: jest.fn(),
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
        // By default an earlier finalized version is remembered.
        mockTx.analysis.findMany.mockResolvedValue([{ id: 'a-v1', version: 1, isFinalized: true }]);
        mockTx.analysis.update.mockResolvedValue({});
        mockTx.knowledgeChunk.updateMany.mockResolvedValue({ count: 2 });
        mockTx.knowledgeChunk.createMany.mockResolvedValue({ count: 3 });
        mockTx.graphEdge.updateMany.mockResolvedValue({ count: 4 });
        // Active memory belongs to the finalized versions of the chain this test set up.
        mockTx.knowledgeChunk.count.mockImplementation(async ({ where }) => {
            const chain = (await mockTx.analysis.findMany.mock.results.at(-1)?.value) || [];
            return chain.filter((r) => r.isFinalized && where.sourceAnalysisId.in.includes(r.id)).length;
        });
        mockDetectPersonNames.mockResolvedValue({ names: [], method: 'rules_only' });
    });

    afterEach(() => {
        process.env = prevEnv;
    });

    it('gives each Volere requirement its own chunk, splits an oversized one, normalizes qualityScore to [0..1], and retires prior rootId lineage', async () => {
        const longReqDesc = (i, repeat = 25) => `BH-REQ-${i}: ${'Requirement validation detail '.repeat(repeat)}`;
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
                    formatId: 'volere',
                    qualityAudit: { score: 92 },
                    functionalRequirements: [
                        {
                            id: 'BH-REQ-01',
                            title: 'Multi-Currency Reconciliation',
                            description: longReqDesc(1),
                            functionalRequirements: [
                                { id: 'BH-REQ-01A', description: longReqDesc('1A', 80), fitCriterion: '99.9% exact match' },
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

        // One chunk per requirement, long ones split, with sequential chunkIndex, projectId and [0..1] score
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
        expect(createdChunks[0].chunkText).toContain('Multi-Currency Reconciliation (Part 1/2)');
        expect(createdChunks[0].chunkText).not.toContain('undefined');
        for (const reqId of ['BH-REQ-01B', 'BH-REQ-01C']) {
            expect(createdChunks.filter((c) => c.metadata.reqId === reqId)).toHaveLength(1);
        }
        expect(createdChunks.every((c) => c.chunkText.length <= 1600)).toBe(true);
    });

    describe('what finalize remembers', () => {
        const draft = (resultJson) => ({
            analysis: {
                id: 'a-v2', rootId: 'a-v1', projectId: 'proj-1', userId: 'author', isFinalized: false,
                project: { id: 'proj-1', teamId: null, organizationId: null, team: null },
                inputText: 'Stock control for the warehouse.', metadata: {}, resultJson
            }
        });
        const finalize = async (resultJson) => {
            mockAssertAnalysisCapability.mockResolvedValue(draft(resultJson));
            const res = makeRes();
            await finalizeAnalysis({ params: { id: 'a-v2' }, body: {}, user: { userId: 'author' } }, res, jest.fn());
            expect(res.status).toHaveBeenCalledWith(200);
            return res;
        };
        const stored = () => mockTx.knowledgeChunk.createMany.mock.calls.flatMap(([args]) => args.data);
        const retired = () => mockTx.knowledgeChunk.updateMany.mock.calls.length;
        beforeEach(() => {
            mockPrisma.analysis.findUnique.mockResolvedValue({ userId: 'author' });
            mockPrisma.user.findUnique.mockResolvedValue({ plan: 'PERSONAL', indexingProvider: null, contributeToPool: true, deletedAt: null });
            mockPrisma.project.findUnique.mockResolvedValue({ teamId: null, organizationId: null });
            for (const m of [mockPrisma.organization, mockPrisma.organizationMember, mockPrisma.team, mockPrisma.teamMember]) {
                m.findFirst.mockResolvedValue(null);
            }
        });
        const doc = {
            formatId: 'urs',
            userNeeds: [{ id: 'URS-001', description: 'Priya Raman (priya.raman@acme.io) shall see stock levels.', source: 'Call 98765 43210' }],
            intendedUse: 'Used by pickers. Ask Priya Raman.'
        };

        it('stores no contact details, keeps names, and leaves the document itself unchanged', async () => {
            const input = structuredClone(doc);
            await finalize(input);
            expect(stored().length).toBeGreaterThan(0);
            const text = JSON.stringify(stored().map(({ content, chunkText, tags, metadata }) => ({ content, chunkText, tags, metadata })));
            expect(text).not.toMatch(/acme\.io|98765/i);
            expect(text).toContain('Priya Raman ([email]) shall see stock levels.');
            expect(input).toEqual(doc);
        });

        it('builds the signature, chunks and reuse hints from a brief without contact details', async () => {
            process.env.MOCK_AI = 'false';
            mockEmbedTextWithMeta.mockResolvedValue({ vector: Array(768).fill(0.1), embeddingModel: 'bge-base-en-v1.5' });
            mockEmbedBatchWithMeta.mockImplementation(async (texts) => ({ vectors: texts.map(() => Array(768).fill(0.1)), embeddingModel: 'bge-base-en-v1.5' }));
            const analysis = draft({ formatId: 'ieee830', introduction: { productScope: 'Mail ops@acme.io to run the stock counts.' } });
            analysis.analysis.inputText = 'Mail priya.raman@acme.io about stock control.';
            mockAssertAnalysisCapability.mockResolvedValue(analysis);
            await finalizeAnalysis({ params: { id: 'a-v2' }, body: {}, user: { userId: 'author' } }, makeRes(), jest.fn());

            const [signed] = mockEmbedTextWithMeta.mock.calls[0];
            expect(signed).toBe('Mail [email] about stock control.');
            const { heuristicSignature } = mockTx.analysis.update.mock.calls[0][0].data.metadata;
            expect(heuristicSignature.domainTag).toContain('run the stock counts');
            expect(JSON.stringify(heuristicSignature)).not.toContain('acme');
        });

        const pooled = () => stored().filter((c) => c.sharedPool).map((c) => c.metadata.reqId);
        const needs = (...descriptions) => ({ formatId: 'urs', userNeeds: descriptions.map((description, i) => ({ id: `URS-00${i + 1}`, description })) });

        it('keeps a statement that mentions a person out of the shared pool, and only that one', async () => {
            mockDetectPersonNames.mockResolvedValue({ names: ['Zanele Dube'], method: 'ai' });
            await finalize(needs('Zanele Dube approves each count.', 'Dube receives the report.', 'The system shall print labels.'));
            expect(pooled()).toEqual(['URS-003']);
            // The statements themselves are remembered as written.
            expect(JSON.stringify(stored().map((c) => c.chunkText))).toContain('Zanele Dube approves each count.');
        });

        it('sends the check only the statements that could be shared, with the document\'s own model choice', async () => {
            mockDetectPersonNames.mockResolvedValue({ names: [], method: 'ai' });
            const analysis = draft({ ...needs('The system shall print labels.'), intendedUse: 'Used by pickers in the cold store.' });
            analysis.analysis.metadata = { promptSettings: { modelProvider: 'OPENAI', modelName: 'gpt-x' } };
            mockAssertAnalysisCapability.mockResolvedValue(analysis);
            await finalizeAnalysis({ params: { id: 'a-v2' }, body: {}, user: { userId: 'author' } }, makeRes(), jest.fn());
            expect(mockDetectPersonNames).toHaveBeenCalledWith(expect.any(String), { userId: 'author', organizationId: null, provider: 'OPENAI', modelName: 'gpt-x' });
            const [seen] = mockDetectPersonNames.mock.calls[0];
            expect(seen).toContain('The system shall print labels.');
            expect(seen).not.toMatch(/pickers in the cold store|Stock control for the warehouse/);
            expect(pooled()).toEqual(['URS-001']);
        });

        it('calls nobody\'s model when nothing could be shared', async () => {
            mockPrisma.user.findUnique.mockResolvedValue({ plan: 'PRO', indexingProvider: null, contributeToPool: false, deletedAt: null });
            await finalize(structuredClone(doc));
            expect(mockDetectPersonNames).not.toHaveBeenCalled();
            expect(stored().every((c) => c.sharedPool === false && !('nameDetection' in c.metadata))).toBe(true);
        });

        // The two forms the app stores a brief in; a phone number is invisible through either.
        const spoken = 'Call +91 98765 43210 or priya.raman@acme.io. Card 4111 1111 1111 1111 for stock control.';
        it.each([
            ['the web app\'s list of words', JSON.stringify(spoken.split(/\s+/))],
            ['the structured form', JSON.stringify({ details: { fullDescription: { content: spoken } }, approvedBy: 'Kwabena Osei' })]
        ])('reads a brief stored as %s before removing from it', async (_, inputText) => {
            process.env.MOCK_AI = 'false';
            mockEmbedTextWithMeta.mockResolvedValue({ vector: Array(768).fill(0.1), embeddingModel: 'bge-base-en-v1.5' });
            mockEmbedBatchWithMeta.mockImplementation(async (texts) => ({ vectors: texts.map(() => Array(768).fill(0.1)), embeddingModel: 'bge-base-en-v1.5' }));
            const analysis = draft(structuredClone(doc));
            analysis.analysis.inputText = inputText;
            mockAssertAnalysisCapability.mockResolvedValue(analysis);
            await finalizeAnalysis({ params: { id: 'a-v2' }, body: {}, user: { userId: 'author' } }, makeRes(), jest.fn());
            const [sent] = mockEmbedTextWithMeta.mock.calls[0];
            expect(sent).not.toMatch(/98765|43210|4111|acme/i);
            expect(sent).toContain('for stock control');
        });

        it('does not put an older version back in memory once a newer one is remembered', async () => {
            mockTx.analysis.findMany.mockResolvedValue([{ id: 'a-v3', version: 3, isFinalized: true }]);
            await finalize(structuredClone(doc));
            expect(stored()).toHaveLength(0);
            expect(retired()).toBe(0);
            expect(mockTx.graphEdge.updateMany).not.toHaveBeenCalled();
        });

        it('still replaces the earlier memory when the newer version was never finalized', async () => {
            mockTx.analysis.findMany.mockResolvedValue([{ id: 'a-v3', version: 3, isFinalized: false }]);
            await finalize(structuredClone(doc));
            expect(stored().length).toBeGreaterThan(0);
            expect(retired()).toBe(1);
        });

        const chunksStored = (res) => res.json.mock.calls[0][0].data.chunksStored;
        const signatureWrites = () => mockTx.$executeRaw.mock.calls
            .filter(([sql]) => sql.join('').includes('"vectorSignature"')).length;
        const settle = () => new Promise((resolve) => setImmediate(resolve));
        const titleOnly = { formatId: 'urs', projectTitle: 'Stock control', revisionHistory: [{ version: '2', description: 'Draft' }] };

        it('stores no chunks for a version with only a title when an earlier version is kept', async () => {
            mockTx.analysis.findMany.mockResolvedValue([{ id: 'a-v1', version: 1, isFinalized: true }]);
            const res = await finalize(structuredClone(titleOnly));
            expect(stored()).toHaveLength(0);
            expect(chunksStored(res)).toBe(0);
            expect(retired()).toBe(0);
        });

        it('stores a version with only a title when the earlier versions were never finalized', async () => {
            mockTx.analysis.findMany.mockResolvedValue([{ id: 'a-v1', version: 1, isFinalized: false }]);
            const res = await finalize(structuredClone(titleOnly));
            expect(stored().length).toBeGreaterThan(0);
            expect(chunksStored(res)).toBe(stored().length);
        });

        it('stores a version with only a title when the earlier versions hold no active memory', async () => {
            mockTx.analysis.findMany.mockResolvedValue([{ id: 'a-v1', version: 1, isFinalized: true }]);
            mockTx.knowledgeChunk.count.mockResolvedValue(0);
            const res = await finalize(structuredClone(titleOnly));
            expect(stored().length).toBeGreaterThan(0);
            expect(chunksStored(res)).toBe(stored().length);
            expect(mockTx.knowledgeChunk.count).toHaveBeenCalledWith({
                where: { sourceAnalysisId: { in: ['a-v1'] }, isActive: true }
            });
        });

        it('still stores a first version that holds only a title, since nothing earlier is kept', async () => {
            mockTx.analysis.findMany.mockResolvedValue([]);
            const res = await finalize(structuredClone(titleOnly));
            expect(chunksStored(res)).toBe(stored().length);
        });

        it('gives an outdated version no reuse signature and reports nothing stored', async () => {
            mockTx.analysis.findMany.mockResolvedValue([{ id: 'a-v3', version: 3, isFinalized: true }]);
            const res = await finalize(structuredClone(doc));
            expect(signatureWrites()).toBe(0);
            expect(chunksStored(res)).toBe(0);
        });

        it('queues no vector backfill for an outdated version', async () => {
            process.env.MOCK_AI = 'false';
            mockEmbedTextWithMeta.mockResolvedValue({ vector: Array(768).fill(0.1), embeddingModel: 'bge-base-en-v1.5' });
            // The embedding service is down, so every chunk would be left without a vector.
            mockEmbedBatchWithMeta.mockResolvedValue({ vectors: [], embeddingModel: null });
            const { enqueueKnowledgeBackfill } = await import('../../src/services/queueService.js');
            mockTx.analysis.findMany.mockResolvedValue([{ id: 'a-v3', version: 3, isFinalized: true }]);
            await finalize(structuredClone(doc));
            await settle();
            expect(enqueueKnowledgeBackfill).not.toHaveBeenCalled();

            // The same document as the newest version does queue one.
            jest.clearAllMocks();
            mockTx.analysis.findMany.mockResolvedValue([{ id: 'a-v1', version: 1, isFinalized: true }]);
            mockEmbedBatchWithMeta.mockResolvedValue({ vectors: [], embeddingModel: null });
            mockEmbedTextWithMeta.mockResolvedValue({ vector: Array(768).fill(0.1), embeddingModel: 'bge-base-en-v1.5' });
            mockDetectPersonNames.mockResolvedValue({ names: [], method: 'rules_only' });
            await finalize(structuredClone(doc));
            await settle();
            expect(enqueueKnowledgeBackfill).toHaveBeenCalledTimes(1);
        });

        // Eval: every combination of what came before and what the new version holds.
        // What is remembered must match what the response says was stored, and an
        // older version's memory is only retired when this version replaces it.
        it.each([
            ['first version', [], 'content', { stores: true, retires: false, signs: true }],
            ['first version', [], 'title only', { stores: true, retires: false, signs: true }],
            ['newer than v1', [{ id: 'a-v1', version: 1, isFinalized: true }], 'content', { stores: true, retires: true, signs: true }],
            ['newer than v1', [{ id: 'a-v1', version: 1, isFinalized: true }], 'title only', { stores: false, retires: false, signs: true }],
            ['older than a finalized v3', [{ id: 'a-v3', version: 3, isFinalized: true }], 'content', { stores: false, retires: false, signs: false }],
            ['older than a finalized v3', [{ id: 'a-v3', version: 3, isFinalized: true }], 'title only', { stores: false, retires: false, signs: false }],
            ['older than a draft v3', [{ id: 'a-v3', version: 3, isFinalized: false }], 'content', { stores: true, retires: true, signs: true }],
            ['older than a draft v3', [{ id: 'a-v3', version: 3, isFinalized: false }], 'title only', { stores: true, retires: true, signs: true }],
            ['newer than a draft v1', [{ id: 'a-v1', version: 1, isFinalized: false }], 'content', { stores: true, retires: true, signs: true }],
            ['newer than a draft v1', [{ id: 'a-v1', version: 1, isFinalized: false }], 'title only', { stores: true, retires: true, signs: true }],
            ['newer than a finalized v1, beside an unfinalized copy', [{ id: 'a-v1', version: 1, isFinalized: true }, { id: 'a-v1-copy', version: 1, isFinalized: false }], 'title only', { stores: false, retires: false, signs: true }]
        ])('eval: %s, new version holds %s', async (_, chain, holds, expected) => {
            mockTx.analysis.findMany.mockResolvedValue(chain);
            const res = await finalize(holds === 'content' ? structuredClone(doc) : structuredClone(titleOnly));
            expect(stored().length > 0).toBe(expected.stores);
            expect(chunksStored(res)).toBe(stored().length);
            expect(retired()).toBe(expected.retires ? 1 : 0);
            expect(signatureWrites()).toBe(expected.signs ? 1 : 0);
        });

        it('pools requirement statements only', async () => {
            mockDetectPersonNames.mockResolvedValue({ names: [], method: 'ai' });
            await finalize(structuredClone(doc));
            const byKind = stored().map((c) => [c.metadata.kind, c.sharedPool]);
            expect(byKind).toContainEqual(['requirement', true]);
            expect(byKind.filter(([, pooled]) => pooled).every(([kind]) => ['requirement', 'feature'].includes(kind))).toBe(true);
            expect(byKind.some(([kind, pooled]) => !['requirement', 'feature'].includes(kind) && pooled === false)).toBe(true);
        });

        it.each(['rules_only', 'partial'])('pools nothing when the name check was %s, and still indexes privately', async (method) => {
            mockDetectPersonNames.mockResolvedValue({ names: [], method });
            await finalize(structuredClone(doc));
            expect(stored().length).toBeGreaterThan(0);
            expect(stored().every((c) => c.sharedPool === false && c.metadata.nameDetection === method)).toBe(true);
        });

        it.each([
            ['is empty', { formatId: 'urs' }],
            ['holds only a title', { formatId: 'urs', projectTitle: 'Stock control', revisionHistory: [{ version: '2', description: 'Draft' }] }]
        ])('keeps the earlier chunks and graph when the new version %s', async (_, resultJson) => {
            const res = await finalize(resultJson);
            expect(res.json).toHaveBeenCalled();
            expect(retired()).toBe(0);
            expect(mockTx.graphEdge.updateMany).not.toHaveBeenCalled();
        });

        it('retires the earlier chunks and graph once the new version has content', async () => {
            await finalize(structuredClone(doc));
            expect(retired()).toBe(1);
            expect(mockTx.graphEdge.updateMany).toHaveBeenCalledTimes(1);
        });

        it('indexes nothing and erases nothing when personal data cannot be removed', async () => {
            const hostile = { formatId: 'urs', userNeeds: [{ id: 'URS-001', get description() { throw new Error('boom'); } }] };
            await finalize(hostile);
            expect(stored()).toHaveLength(0);
            expect(retired()).toBe(0);
        });

        it('stores every row of a 500 requirement document with its vector, written in batches', async () => {
            await finalize({
                formatId: 'urs',
                userNeeds: Array.from({ length: 500 }, (_, i) => ({ id: `URS-${i + 1}`, description: `The system shall track item type ${i + 1}.` }))
            });
            const requirements = stored().filter((c) => c.metadata.kind === 'requirement');
            expect(requirements).toHaveLength(500);
            expect(new Set(requirements.map((c) => c.metadata.reqId)).size).toBe(500);
            // One vectorSignature update for the analysis, then one per 100 chunks.
            expect(mockTx.$executeRaw).toHaveBeenCalledTimes(1 + Math.ceil(stored().length / 100));
            expect(retired()).toBe(1);
        });
    });

    describe('which finalized chunks join the shared pool', () => {
        beforeEach(() => mockDetectPersonNames.mockResolvedValue({ names: [], method: 'ai' }));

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
