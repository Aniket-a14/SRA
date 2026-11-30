import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockCreateNextVersion = jest.fn(async (_tx, _rootId, build) => ({
    id: 'analysis-v2',
    ...build(2)
}));
const mockChatCreate = jest.fn().mockResolvedValue({});
const mockChatUpsert = jest.fn().mockResolvedValue({ id: 'msg-user' });
const mockPublishRoomEvent = jest.fn().mockResolvedValue(undefined);
const mockLintRequirements = jest.fn(() => ({ score: 88, issues: ['Minor warning'] }));

const mockPrisma = {
    analysis: {
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([{ id: 'a-1' }])
    },
    chatMessage: {
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        upsert: mockChatUpsert,
        create: mockChatCreate
    },
    $transaction: jest.fn((fn) => fn(mockPrisma))
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/services/versioning.js', () => ({ createNextVersion: mockCreateNextVersion }));
jest.unstable_mockModule('../../src/services/collabService.js', () => ({ publishRoomEvent: mockPublishRoomEvent }));
jest.unstable_mockModule('../../src/services/qualityService.js', () => ({ lintRequirements: mockLintRequirements }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
jest.unstable_mockModule('../../src/services/knowledge/ragService.js', () => ({ publishProgress: jest.fn() }));
jest.unstable_mockModule('../../src/agents/ChatAgent.js', () => ({
    ChatAgent: jest.fn().mockImplementation(() => ({
        chat: jest.fn().mockResolvedValue({
            reply: 'Updated purpose statement.',
            updatedAnalysis: { introduction: { purpose: 'Refined purpose' } }
        })
    }))
}));
jest.unstable_mockModule('../../src/config/logger.js', () => ({
    default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
    REDACTED_PATHS: []
}));

const { processChat } = await import('../../src/services/chatService.js');

describe('chatService quality & alignment invalidation gate', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        process.env.MOCK_AI = 'true';
        mockPrisma.analysis.findMany.mockResolvedValue([{ id: 'a-1' }]);
        mockPrisma.chatMessage.findUnique.mockResolvedValue(null);
        mockPrisma.chatMessage.findMany.mockResolvedValue([]);
    });

    it('re-runs lintRequirements and invalidates stale alignmentResult on IEEE 830 chat edits', async () => {
        mockPrisma.analysis.findUnique.mockResolvedValueOnce({
            id: 'a-1',
            userId: 'u-1',
            projectId: null,
            rootId: 'a-1',
            inputText: 'Build API',
            version: 1,
            resultJson: {
                formatId: 'ieee830',
                projectTitle: 'API Platform',
                layer3Status: 'PASS',
                alignmentResult: { status: 'ALIGNED' },
                qualityAudit: { score: 96, issues: [] },
                introduction: { purpose: 'Old purpose' }
            }
        });

        await processChat('u-1', 'a-1', 'Please update the purpose', 'msg-1');

        const written = mockCreateNextVersion.mock.calls[0][2](2).resultJson;
        expect(mockLintRequirements).toHaveBeenCalled();
        expect(written.qualityAudit).toMatchObject({ score: 88, evaluatedBy: 'chat_linter', stale: false });
        expect(written.layer3Status).toBe('UNVERIFIED');
        expect(written.alignmentResult).toBeUndefined();
    });

    it('marks non-IEEE qualityAudit as stale rather than claiming prior 6Cs score stays current', async () => {
        mockPrisma.analysis.findUnique.mockResolvedValueOnce({
            id: 'a-2',
            userId: 'u-1',
            projectId: null,
            rootId: 'a-2',
            inputText: 'Build wallet',
            version: 1,
            resultJson: {
                formatId: 'volere',
                projectTitle: 'Wallet',
                layer3Status: 'PASS',
                qualityAudit: { score: 94, issues: [] },
                purpose: { businessProblem: 'Old problem' }
            }
        });

        await processChat('u-1', 'a-2', 'Change the purpose wording', 'msg-2');

        const written = mockCreateNextVersion.mock.calls[0][2](2).resultJson;
        expect(written.qualityAudit.stale).toBe(true);
        expect(written.layer3Status).toBe('UNVERIFIED');
    });
});
