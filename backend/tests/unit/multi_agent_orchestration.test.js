import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

let stateCounter = 1;
const mockAnalysisRow = {
    id: 'a-orch-1',
    userId: 'user-1',
    version: 1,
    stateVersion: 1,
    metadata: {
        workerDispatchId: 'disp-orch-1',
        draftData: {
            details: {
                projectName: { content: 'VolerePay' },
                fullDescription: { content: 'Multi-currency treasury settlement platform.' }
            }
        }
    }
};

const stateUpdates = [];
const mockPrisma = {
    user: { findUnique: jest.fn().mockResolvedValue({ name: 'Aniket' }) },
    analysis: {
        findUnique: jest.fn().mockImplementation(async () => ({ ...mockAnalysisRow, stateVersion: stateCounter })),
        updateMany: jest.fn().mockImplementation(async ({ data }) => {
            stateUpdates.push(data?.stateVersion?.increment || 0);
            stateCounter += data?.stateVersion?.increment || 0;
            return { count: 1 };
        }),
        update: jest.fn().mockImplementation(async ({ data }) => ({
            id: 'a-orch-1',
            version: 1,
            resultJson: data.resultJson || {},
            metadata: data.metadata || {}
        }))
    },
    analysisCheckpoint: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn().mockResolvedValue({}),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 })
    },
    project: { create: jest.fn().mockResolvedValue({ id: 'p-new' }) },
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};

const mockResolveProviderKey = jest.fn();
const mockCheckAlignment = jest.fn().mockResolvedValue({ status: 'ALIGNED', aligned: true });
const mockRecordQualityMetric = jest.fn().mockResolvedValue({});

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: jest.fn(() => null) }));
jest.unstable_mockModule('../../src/services/progressService.js', () => ({ publishProgress: jest.fn().mockResolvedValue(undefined) }));
jest.unstable_mockModule('../../src/services/opportunisticReconcile.js', () => ({ triggerReconcileInBackground: jest.fn() }));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderKey: mockResolveProviderKey,
    asAiSettings: (cfg) => ({ provider: cfg?.provider, apiKey: cfg?.apiKey, modelName: cfg?.modelName }),
    listProviderKeys: jest.fn().mockResolvedValue([]),
    resolveProviderForUser: jest.fn(),
    upsertProviderKey: jest.fn(),
    deleteProviderKey: jest.fn(),
    refreshProviderModels: jest.fn()
}));
jest.unstable_mockModule('../../src/services/qualityService.js', () => ({
    lintRequirements: jest.fn(() => ({ score: 92, issues: [], deterministicFindings: [], status: 'PASSED' })),
    checkAlignment: mockCheckAlignment,
    recordQualityMetric: mockRecordQualityMetric
}));
jest.unstable_mockModule('../../src/services/knowledge/ragService.js', () => ({
    retrieveContext: jest.fn().mockResolvedValue([]),
    prepareBatchRetrieval: jest.fn().mockResolvedValue(null),
    retrieveNamedRequirements: jest.fn().mockResolvedValue([]),
    retrieveDirectAnalysisChunks: jest.fn().mockResolvedValue([]),
    formatRagContext: jest.fn().mockResolvedValue('')
}));
jest.unstable_mockModule('../../src/services/knowledge/graphService.js', () => ({
    extractGraph: jest.fn().mockResolvedValue(undefined),
    traverseGraph: jest.fn().mockResolvedValue('')
}));

const poRefine = jest.fn().mockResolvedValue({
    projectTitle: 'VolerePay',
    scopeSummary: 'Settlement platform',
    features: [{ name: 'Ledger Match', description: 'Reconciles ledger rows', priority: 'High' }],
    userStories: []
});
const archDesign = jest.fn().mockResolvedValue({ logicalComponents: [{ name: 'LedgerEngine', role: 'Settlement' }], entityModel: [], logicalPrinciples: [] });
const devFormatChunk = jest.fn().mockResolvedValue({
    purpose: { businessProblem: 'Automate settlement', goals: ['99.9% match'] },
    stakeholders: [{ role: 'Treasury', interest: 'Auditability' }],
    constraints: { solutionConstraints: ['PCI-DSS'], implementationEnvironment: 'Cloud', assumptions: [] },
    namingConventions: [{ term: 'Ledger', definition: 'Audit book' }],
    functionalRequirements: [{ name: 'Ledger Match', description: 'Settlement', functionalRequirements: [{ id: 'VR-1', description: 'Match payouts', fitCriterion: '< 5s' }] }],
    nonFunctionalRequirements: { performance: [{ id: 'NP-1', description: 'Latency', fitCriterion: '< 200ms' }] },
    projectIssues: [],
    appendices: {
        analysisModels: {
            flowchartDiagram: { syntaxExplanation: 'Flow', code: 'flowchart TD\n A-->B', caption: 'Flow' },
            sequenceDiagram: { syntaxExplanation: 'Seq', code: 'sequenceDiagram\n A->>B: Go', caption: 'Seq' },
            entityRelationshipDiagram: { syntaxExplanation: 'ERD', code: 'erDiagram\n A ||--o{ B : has', caption: 'ERD' }
        },
        tbdList: []
    }
});
const reviewerCall = jest.fn().mockResolvedValue({ status: 'APPROVED', score: 93, feedback: [] });
const criticCall = jest.fn().mockResolvedValue({ overallScore: 93, scores: { clarity: 93, completeness: 93, conciseness: 93, consistency: 93, correctness: 93, context: 93 }, criticalIssues: [], suggestions: [] });
const evalCall = jest.fn().mockResolvedValue({ faithfulness: 95, contextPrecision: 90, answerRelevancy: 94 });

jest.unstable_mockModule('../../src/agents/ProductOwnerAgent.js', () => ({
    ProductOwnerAgent: class { constructor(cfg) { this.cfg = cfg; } refineIntent = poRefine; }
}));
jest.unstable_mockModule('../../src/agents/ArchitectAgent.js', () => ({
    ArchitectAgent: class { constructor(cfg) { this.cfg = cfg; } generateQueries = async () => ['ledger settlement']; designSystem = archDesign; }
}));
jest.unstable_mockModule('../../src/agents/DeveloperAgent.js', () => ({
    DeveloperAgent: class {
        constructor(cfg) { this.provider = cfg?.provider; this.modelName = cfg?.modelName; }
        generateFormatChunk = devFormatChunk;
        refineFormatSection = jest.fn();
    }
}));
jest.unstable_mockModule('../../src/agents/ReviewerAgent.js', () => ({
    ReviewerAgent: class { constructor(cfg) { this.cfg = cfg; } reviewSRS = reviewerCall; }
}));
jest.unstable_mockModule('../../src/agents/CriticAgent.js', () => ({
    CriticAgent: class { constructor(cfg) { this.cfg = cfg; } auditSRS = criticCall; }
}));
jest.unstable_mockModule('../../src/services/knowledge/evalService.js', () => ({
    EvalService: class { constructor(cfg) { this.cfg = cfg; } evaluateRAG = evalCall; }
}));

const { performAnalysis } = await import('../../src/services/analysisService.js');

describe('Multi-Agent End-to-End Orchestration (Role Routing, Universal Format Reflection & Telemetry)', () => {
    const prevMockAi = process.env.MOCK_AI;

    beforeEach(() => {
        jest.clearAllMocks();
        stateCounter = 1;
        stateUpdates.length = 0;
        process.env.MOCK_AI = 'false';
        mockResolveProviderKey.mockImplementation(async (_u, provider, modelName) => ({
            provider: provider || 'OPENAI',
            apiKey: `key-${provider}`,
            modelName: modelName || `${provider}-default`
        }));
    });

    afterEach(() => {
        process.env.MOCK_AI = prevMockAi;
    });

    it('resolves BYOK roleModels, runs unified reflection + concurrent alignment/eval on volere, and persists agentTelemetry', async () => {
        const res = await performAnalysis('user-1', 'Multi-currency settlement', 'proj-1', null, null, {
            format: 'volere',
            modelProvider: 'OPENAI',
            modelName: 'gpt-writer',
            roleModels: {
                reviewer: { modelProvider: 'CLAUDE', modelName: 'claude-reviewer' },
                critic: { modelProvider: 'CLAUDE', modelName: 'claude-critic' }
            }
        }, 'a-orch-1');

        expect(mockResolveProviderKey).toHaveBeenCalledTimes(3); // primary writer + 2 distinct Claude reviewer/critic models
        expect(reviewerCall).toHaveBeenCalledTimes(1);
        expect(criticCall).toHaveBeenCalledTimes(1);
        expect(mockCheckAlignment).toHaveBeenCalledTimes(1);
        expect(evalCall).toHaveBeenCalledTimes(1);

        expect(res.resultJson.layer3Status).toBeDefined();
        expect(res.metadata.agentTelemetry).toEqual(expect.objectContaining({
            formatId: 'volere',
            featureConcurrency: 2,
            parallelAudit: true,
            auditStatus: 'PASSED',
            roleModels: expect.objectContaining({
                developer: 'OPENAI:gpt-writer',
                reviewer: 'CLAUDE:claude-reviewer',
                critic: 'CLAUDE:claude-critic'
            })
        }));
        expect(stateUpdates.length).toBeGreaterThan(0);
    });
});
