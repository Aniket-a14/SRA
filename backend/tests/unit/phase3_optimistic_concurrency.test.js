import { jest, describe, test, expect, beforeEach } from '@jest/globals';

const mockPrisma = {
    analysis: { update: jest.fn() },
    $transaction: jest.fn((callback) => callback(mockPrisma))
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));

const getAnalysisById = jest.fn();
jest.unstable_mockModule('../../src/services/analysisService.js', () => ({
    getAnalysisById,
    performAnalysis: jest.fn(),
    getUserAnalyses: jest.fn(),
    getAnalysisHistory: jest.fn(),
    deleteAnalysis: jest.fn(),
    createDraftAnalysis: jest.fn()
}));

jest.unstable_mockModule('../../src/services/qualityService.js', () => ({
    checkAlignment: jest.fn().mockResolvedValue({ status: 'ALIGNED' }),
    lintRequirements: () => ({ score: 90, issues: [] })
}));

jest.unstable_mockModule('../../src/services/versioning.js', () => ({
    createNextVersion: jest.fn(async (_tx, _rootId, build) => ({ id: 'new-id', version: 4, ...build(4) }))
}));

const { updateAnalysis } = await import('../../src/controllers/analysisController.js');

const respond = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (payload) => { res.body = payload; return res; };
    return res;
};

describe('updateAnalysis expectedVersion optimistic concurrency', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        getAnalysisById.mockResolvedValue({
            id: 'analysis-1',
            userId: 'user-1',
            version: 3,
            inputText: 'raw',
            metadata: {},
            resultJson: { formatId: 'ieee830', projectTitle: 'Demo', systemFeatures: [] }
        });
        mockPrisma.analysis.update.mockImplementation(async ({ data }) => ({
            id: 'analysis-1',
            version: 3,
            ...data
        }));
    });

    test('returns 409 VERSION_CONFLICT when expectedVersion does not match current version', async () => {
        const next = jest.fn();
        await updateAnalysis({
            params: { id: 'analysis-1' },
            user: { userId: 'user-1' },
            body: { inPlace: true, expectedVersion: 2, metadata: { cliTraceability: { summary: { groups: 1 } } } }
        }, respond(), next);

        expect(next).toHaveBeenCalledTimes(1);
        expect(next.mock.calls[0][0]).toMatchObject({
            statusCode: 409,
            code: 'VERSION_CONFLICT'
        });
        expect(mockPrisma.analysis.update).not.toHaveBeenCalled();
    });

    test('updates cleanly and strips expectedVersion when version matches', async () => {
        const next = jest.fn();
        const res = respond();
        await updateAnalysis({
            params: { id: 'analysis-1' },
            user: { userId: 'user-1' },
            body: { inPlace: true, skipAlignment: true, expectedVersion: 3, projectTitle: 'Updated Demo' }
        }, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(res.statusCode).toBe(200);
        const written = mockPrisma.analysis.update.mock.calls[0][0].data.resultJson;
        expect(written).not.toHaveProperty('expectedVersion');
        expect(written.projectTitle).toBe('Updated Demo');
    });
});
