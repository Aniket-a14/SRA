import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

const mockFindUnique = jest.fn();
const mockFindMany = jest.fn();
const mockAnalysisFindFirst = jest.fn();
const mockAnalysisCreate = jest.fn();
const mockChatMessageFindUnique = jest.fn();
const mockChatMessageFindFirst = jest.fn();
const mockChatMessageFindMany = jest.fn();
const mockChatMessageUpsert = jest.fn();
const mockChatMessageCreate = jest.fn();
const mockChatAgentChat = jest.fn();

const txClient = {
    analysis: {
        findFirst: mockAnalysisFindFirst,
        create: mockAnalysisCreate
    }
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: {
        analysis: {
            findUnique: mockFindUnique,
            findFirst: mockFindUnique,
            findMany: mockFindMany
        },
        chatMessage: {
            findUnique: mockChatMessageFindUnique,
            findFirst: mockChatMessageFindFirst,
            findMany: mockChatMessageFindMany,
            upsert: mockChatMessageUpsert,
            create: mockChatMessageCreate
        },
        $transaction: jest.fn(async (fn) => fn(txClient))
    }
}));

jest.unstable_mockModule('../../src/agents/ChatAgent.js', () => ({
    ChatAgent: jest.fn().mockImplementation(() => ({ chat: mockChatAgentChat }))
}));

jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderKey: jest.fn().mockResolvedValue({ provider: 'GEMINI', apiKey: 'test-key', modelName: 'gemini-2.5-flash' })
}));

jest.unstable_mockModule('../../src/utils/promptCompaction.js', () => ({
    createChatSnapshot: jest.fn(() => ({}))
}));

jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
    REDACTED_PATHS: []
}));

const { processChat } = await import('../../src/services/chatService.js');

describe('processChat dedup via clientMessageId', () => {
    const originalMockAi = process.env.MOCK_AI;

    beforeEach(() => {
        process.env.MOCK_AI = 'true';
        mockFindUnique.mockReset();
        mockFindMany.mockReset().mockResolvedValue([{ id: 'analysis-1' }]);
        mockAnalysisFindFirst.mockReset().mockResolvedValue({ version: 1 });
        mockAnalysisCreate.mockReset().mockImplementation(({ data }) => Promise.resolve({ id: 'new-version-id', ...data }));
        mockChatMessageFindUnique.mockReset();
        mockChatMessageFindFirst.mockReset();
        mockChatMessageFindMany.mockReset().mockResolvedValue([]);
        mockChatMessageUpsert.mockReset();
        mockChatMessageCreate.mockReset();
        mockChatAgentChat.mockReset();

        mockFindUnique.mockResolvedValue({
            id: 'analysis-1',
            userId: 'user-1',
            rootId: null,
            resultJson: {},
            metadata: {}
        });
    });

    afterEach(() => {
        process.env.MOCK_AI = originalMockAi;
    });

    it('short-circuits and returns the stored reply when clientMessageId was already processed', async () => {
        const existingTurn = { analysisId: 'analysis-1', createdAt: new Date('2026-01-01T00:00:00Z') };
        mockChatMessageFindUnique.mockResolvedValue(existingTurn);
        mockChatMessageFindFirst.mockResolvedValue({ content: 'Previously computed reply' });

        const result = await processChat('user-1', 'analysis-1', 'hello again', 'dup-uuid');

        expect(result.reply).toBe('Previously computed reply');
        expect(mockChatMessageCreate).not.toHaveBeenCalled();
        expect(mockChatMessageUpsert).not.toHaveBeenCalled();
    });

    it('upserts on clientMessageId for a new send instead of blind create()', async () => {
        mockChatMessageFindUnique.mockResolvedValue(null);

        const result = await processChat('user-1', 'analysis-1', 'hello', 'new-uuid');

        expect(mockChatMessageUpsert).toHaveBeenCalledWith({
            where: { clientMessageId: 'new-uuid' },
            create: { analysisId: 'analysis-1', userId: 'user-1', role: 'user', content: 'hello', clientMessageId: 'new-uuid' },
            update: {}
        });
        expect(result.reply).toBe('Mocked AI Reply');
    });

    it('falls back to a plain create() when no clientMessageId is supplied', async () => {
        mockChatMessageFindUnique.mockResolvedValue(null);

        await processChat('user-1', 'analysis-1', 'hello');

        expect(mockChatMessageUpsert).not.toHaveBeenCalled();
        expect(mockChatMessageCreate).toHaveBeenCalledWith({
            data: { analysisId: 'analysis-1', userId: 'user-1', role: 'user', content: 'hello' }
        });
    });

    it('merges sparse sectionPatches onto existing resultJson and preserves projectId', async () => {
        process.env.MOCK_AI = 'false';
        mockChatMessageFindUnique.mockResolvedValue(null);
        mockFindUnique.mockResolvedValue({
            id: 'analysis-1',
            userId: 'user-1',
            rootId: null,
            projectId: 'proj-99',
            resultJson: {
                formatId: 'volere',
                projectTitle: 'Old Title',
                purpose: { businessProblem: 'Preserved', goals: ['G1'] }
            },
            metadata: { heuristicSignature: { domainTag: 'FinTech' } }
        });
        mockChatAgentChat.mockResolvedValue({
            reply: 'Updated project title.',
            sectionPatches: { projectTitle: 'New Title' }
        });

        await processChat('user-1', 'analysis-1', 'Rename to New Title');

        const created = mockAnalysisCreate.mock.calls[0][0].data;
        expect(created.projectId).toBe('proj-99');
        expect(created.resultJson.projectTitle).toBe('New Title');
        expect(created.resultJson.purpose.businessProblem).toBe('Preserved');
        expect(created.metadata.heuristicSignature).toEqual({ domainTag: 'FinTech' });
    });

    it('fails closed with 409 when the same clientMessageId is still in flight without a reply', async () => {
        mockChatMessageFindUnique.mockResolvedValue({
            analysisId: 'analysis-1',
            createdAt: new Date()
        });
        mockChatMessageFindFirst.mockResolvedValue(null);

        await expect(processChat('user-1', 'analysis-1', 'hello', 'in-flight-id'))
            .rejects.toMatchObject({ statusCode: 409 });
    });
});
