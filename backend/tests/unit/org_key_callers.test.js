import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

/**
 * Every caller that spends a key has to say which organization the work belongs to, or an
 * org-key user can start a document and then neither resume nor chat with it.
 */

const resolveProviderKey = jest.fn();
const assertAnalysisAccess = jest.fn();
const chatAgentConfigs = [];
const updateMany = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => {
    const client = {
        analysis: { updateMany, findMany: jest.fn(async () => []) },
        chatMessage: {
            findUnique: jest.fn(async () => null),
            findMany: jest.fn(async () => []),
            create: jest.fn(async () => ({}))
        },
        $transaction: jest.fn(async (cb) => cb(client))
    };
    return { default: client };
});
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    analysisAccessWhere: jest.fn(() => ({})),
    assertAnalysisAccess,
    assertProjectAccess: jest.fn(),
    invalidateProjectMembersCaches: jest.fn()
}));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({ resolveProviderKey }));
jest.unstable_mockModule('../../src/services/providers/modelQuotaService.js', () => ({
    isModelExhausted: jest.fn(async () => false)
}));
jest.unstable_mockModule('../../src/agents/ChatAgent.js', () => ({
    ChatAgent: jest.fn().mockImplementation((config) => {
        chatAgentConfigs.push(config);
        return { chat: jest.fn(async () => ({ reply: 'ok' })) };
    })
}));
jest.unstable_mockModule('../../src/services/progressService.js', () => ({ publishProgress: jest.fn(async () => {}) }));
jest.unstable_mockModule('../../src/services/collabService.js', () => ({ publishRoomEvent: jest.fn(async () => {}) }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: jest.fn(() => null) }));

// queueService reads BACKEND_URL once, when it is imported.
process.env.BACKEND_URL ||= 'http://localhost:3001';
const { resumeAnalysisJob } = await import('../../src/services/queueService.js');
const { processChat } = await import('../../src/services/chatService.js');

const analysis = ({ project = null, promptSettings = {} } = {}) => ({
    id: 'a-1',
    userId: 'u-1',
    rootId: 'a-1',
    status: 'FAILED',
    stateVersion: 3,
    inputText: 'brief',
    resultJson: {},
    project,
    metadata: { promptSettings }
});

const prevEnv = { MOCK_AI: process.env.MOCK_AI };

beforeEach(() => {
    jest.clearAllMocks();
    chatAgentConfigs.length = 0;
    process.env.MOCK_AI = 'false';
    resolveProviderKey.mockResolvedValue({ provider: 'GEMINI', apiKey: 'k', modelName: 'm' });
    // Zero rows updated stops the resume right after the metadata it would persist.
    updateMany.mockResolvedValue({ count: 0 });
});

afterEach(() => {
    process.env.MOCK_AI = prevEnv.MOCK_AI;
});

const cases = [
    ['the stored prompt settings', { promptSettings: { organizationId: 'org-1' } }],
    ['the organization project the analysis sits in', { project: { organizationId: 'org-1' } }],
    ['the organization of the owning team', { project: { organizationId: null, team: { organizationId: 'org-1' } } }]
];

describe('resume pre-flight', () => {
    it.each(cases)('takes the organization from %s', async (_label, shape) => {
        assertAnalysisAccess.mockResolvedValue({ analysis: analysis(shape) });

        await expect(resumeAnalysisJob('u-1', 'a-1')).rejects.toMatchObject({ statusCode: 409 });

        expect(resolveProviderKey.mock.calls[0][3]).toEqual({ organizationId: 'org-1' });
        // The worker resolves keys from the stored settings, so the scope has to be written.
        expect(updateMany.mock.calls[0][0].data.metadata.promptSettings.organizationId).toBe('org-1');
    });
});

describe('chat', () => {
    it.each(cases)('takes the organization from %s', async (_label, shape) => {
        assertAnalysisAccess.mockResolvedValue({ analysis: analysis(shape) });

        await processChat('u-1', 'a-1', 'what does this cover?');

        expect(resolveProviderKey.mock.calls[0][3]).toEqual({ organizationId: 'org-1' });
    });

    it('tags the fallback chain with the organization so a mid-call switch keeps the scope', async () => {
        assertAnalysisAccess.mockResolvedValue({
            analysis: analysis({
                promptSettings: {
                    organizationId: 'org-1',
                    allowModelFallback: true,
                    fallbackModels: [{ modelProvider: 'OPENAI', modelName: 'gpt' }]
                }
            })
        });

        await processChat('u-1', 'a-1', 'what does this cover?');

        expect(chatAgentConfigs[0].fallbackModels).toEqual([
            { modelProvider: 'OPENAI', modelName: 'gpt', organizationId: 'org-1' }
        ]);
    });
});
