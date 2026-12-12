import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

/**
 * Pipeline side of organization scope: role-model overrides must resolve keys inside the
 * organization, and a project the worker creates for an organization run must belong to the
 * organization instead of becoming a personal project nobody else can see.
 */

const row = { id: 'a-1', userId: 'user-1', version: 1, stateVersion: 1, metadata: {} };
const world = { role: 'MEMBER' };

const mockPrisma = {
    user: { findUnique: jest.fn(async () => ({ name: 'A' })) },
    organization: {
        findFirst: jest.fn(async () => ({
            id: 'org-1',
            ownerId: 'owner',
            members: world.role ? [{ userId: 'user-1', role: world.role }] : []
        })),
        findUnique: jest.fn(async () => ({ id: 'org-1' }))
    },
    analysis: {
        findUnique: jest.fn(async () => ({ ...row })),
        updateMany: jest.fn(async () => ({ count: 1 })),
        update: jest.fn(async ({ data }) => ({ id: 'a-1', version: 1, ...data }))
    },
    analysisCheckpoint: {
        findUnique: jest.fn(async () => null),
        upsert: jest.fn(async () => ({})),
        deleteMany: jest.fn(async () => ({ count: 1 }))
    },
    project: { create: jest.fn(async () => ({ id: 'p-new' })) },
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};

const resolveProviderKey = jest.fn();
const agentConfigs = [];

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: jest.fn(() => null) }));
jest.unstable_mockModule('../../src/services/progressService.js', () => ({ publishProgress: jest.fn(async () => {}) }));
jest.unstable_mockModule('../../src/services/opportunisticReconcile.js', () => ({ triggerReconcileInBackground: jest.fn() }));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderKey,
    asAiSettings: (cfg) => cfg,
    listProviderKeys: jest.fn(async () => []),
    resolveProviderForUser: jest.fn()
}));
jest.unstable_mockModule('../../src/services/qualityService.js', () => ({
    lintRequirements: jest.fn(() => ({ score: 92, issues: [] })),
    checkAlignment: jest.fn(async () => ({ status: 'ALIGNED', aligned: true })),
    recordQualityMetric: jest.fn(async () => ({}))
}));
jest.unstable_mockModule('../../src/services/knowledge/ragService.js', () => ({
    retrieveContext: jest.fn(async () => []),
    prepareBatchRetrieval: jest.fn(async () => null),
    retrieveNamedRequirements: jest.fn().mockResolvedValue([]),
    retrieveDirectAnalysisChunks: jest.fn(async () => []),
    formatRagContext: jest.fn(async () => '')
}));
jest.unstable_mockModule('../../src/services/knowledge/graphService.js', () => ({
    extractGraph: jest.fn(async () => {}),
    traverseGraph: jest.fn(async () => '')
}));
jest.unstable_mockModule('../../src/services/queueService.js', () => ({
    enqueueGraphExtraction: jest.fn(async () => ({})),
    enqueueContinuation: jest.fn()
}));
jest.unstable_mockModule('../../src/agents/ProductOwnerAgent.js', () => ({
    ProductOwnerAgent: class {
        constructor(cfg) { agentConfigs.push(cfg); }
        refineIntent = async () => ({ projectTitle: 'VolerePay', features: [], userStories: [] });
    }
}));
jest.unstable_mockModule('../../src/agents/ArchitectAgent.js', () => ({
    ArchitectAgent: class {
        generateQueries = async () => [];
        designSystem = async () => ({ logicalComponents: [], entityModel: [] });
    }
}));
jest.unstable_mockModule('../../src/agents/DeveloperAgent.js', () => ({
    DeveloperAgent: class {
        generateFormatChunk = async () => ({ projectTitle: 'VolerePay', functionalRequirements: [] });
        refineFormatSection = jest.fn();
    }
}));
jest.unstable_mockModule('../../src/agents/ReviewerAgent.js', () => ({
    ReviewerAgent: class { reviewSRS = async () => ({ status: 'APPROVED', score: 93, feedback: [] }); }
}));
jest.unstable_mockModule('../../src/agents/CriticAgent.js', () => ({
    CriticAgent: class {
        auditSRS = async () => ({ overallScore: 93, scores: {}, criticalIssues: [], suggestions: [] });
    }
}));
jest.unstable_mockModule('../../src/services/knowledge/evalService.js', () => ({
    EvalService: class { evaluateRAG = async () => ({ faithfulness: 95 }); }
}));

const { performAnalysis } = await import('../../src/services/analysisService.js');
const { retrieveNamedRequirements } = await import('../../src/services/knowledge/ragService.js');

const prevMockAi = process.env.MOCK_AI;

beforeEach(() => {
    jest.clearAllMocks();
    agentConfigs.length = 0;
    world.role = 'MEMBER';
    process.env.MOCK_AI = 'false';
    resolveProviderKey.mockImplementation(async (_u, provider, modelName) => ({
        provider: provider || 'OPENAI', apiKey: 'k', modelName: modelName || 'm'
    }));
});

afterEach(() => {
    process.env.MOCK_AI = prevMockAi;
});

const run = (settings) => performAnalysis('user-1', 'brief', null, null, null, { format: 'volere', ...settings }, 'a-1');

describe('role-model overrides', () => {
    it('resolve inside the same organization as the primary model', async () => {
        await run({
            organizationId: 'org-1',
            modelProvider: 'OPENAI',
            modelName: 'writer',
            roleModels: { reviewer: { modelProvider: 'CLAUDE', modelName: 'reviewer' } },
            allowModelFallback: true,
            fallbackModels: [{ modelProvider: 'OPENAI', modelName: 'backup' }]
        });

        expect(resolveProviderKey.mock.calls.map((c) => c[3])).toEqual([
            { organizationId: 'org-1' },
            { organizationId: 'org-1' }
        ]);
        expect(agentConfigs[0].fallbackModels).toEqual([
            { modelProvider: 'OPENAI', modelName: 'backup', organizationId: 'org-1' }
        ]);
    });
});

describe('deferred project creation', () => {
    it('creates the project inside the organization', async () => {
        await run({ organizationId: 'org-1' });

        expect(mockPrisma.project.create.mock.calls[0][0].data).toMatchObject({ organizationId: 'org-1', userId: 'user-1' });
    });

    it('does not let someone removed mid-run write into the organization', async () => {
        world.role = null;

        await run({ organizationId: 'org-1' });

        expect(mockPrisma.project.create.mock.calls[0][0].data).not.toHaveProperty('organizationId');
    });

    it('stays personal without an organization', async () => {
        await run({});

        expect(mockPrisma.project.create.mock.calls[0][0].data).not.toHaveProperty('organizationId');
    });
});

describe('requirement IDs named in the brief', () => {
    it('are looked up from the brief itself, for this user and project', async () => {
        await performAnalysis('user-1', 'Change URS-002 to a full day', null, null, null, { format: 'volere' }, 'a-1');

        expect(retrieveNamedRequirements).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'user-1', text: 'Change URS-002 to a full day'
        }));
    });
});
