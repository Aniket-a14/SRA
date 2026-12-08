import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockPrisma = { analysis: { update: jest.fn() } };
const getAnalysisById = jest.fn();
const validateRequirements = jest.fn();

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/services/analysisService.js', () => ({
    getAnalysisById,
    performAnalysis: jest.fn(),
    getUserAnalyses: jest.fn(),
    getAnalysisHistory: jest.fn(),
    deleteAnalysis: jest.fn(),
    createDraftAnalysis: jest.fn()
}));
jest.unstable_mockModule('../../src/services/validationService.js', () => ({
    validateRequirements,
    autoFixRequirements: jest.fn()
}));
const providerKeys = await import('../../src/services/providers/providerKeyService.js');
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    ...providerKeys,
    resolveProviderForUser: async () => ({})
}));

const { validateAnalysis } = await import('../../src/controllers/analysisController.js');

const call = async (analysis) => {
    getAnalysisById.mockResolvedValue({ id: 'a1', resultJson: {}, ...analysis });
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    await validateAnalysis({ params: { id: 'a1' }, user: { userId: 'u1' }, body: {} }, res, next);
    return { res, next };
};

describe('validate checks a brief, never a generated specification', () => {
    beforeEach(() => {
        validateRequirements.mockResolvedValue({ validation_status: 'PASS', issues: [] });
        mockPrisma.analysis.update.mockImplementation(async ({ data }) => ({ id: 'a1', resultJson: {}, ...data }));
    });

    it.each(['COMPLETED', 'PENDING', 'IN_PROGRESS'])('refuses a %s analysis without spending a model call', async (status) => {
        const { next } = await call({ status, metadata: {} });
        expect(next.mock.calls[0][0]).toMatchObject({ statusCode: 409, code: 'NOT_A_DRAFT' });
        expect(validateRequirements).not.toHaveBeenCalled();
        expect(mockPrisma.analysis.update).not.toHaveBeenCalled();
    });

    it.each([
        ['a draft', { status: 'DRAFT', metadata: { status: 'DRAFT' } }],
        ['a failed run', { status: 'FAILED', metadata: {} }],
        ['an older draft row', { status: 'COMPLETED', metadata: { status: 'NEEDS_FIX' } }]
    ])('still checks %s', async (_label, analysis) => {
        const { next } = await call(analysis);
        expect(next).not.toHaveBeenCalled();
        expect(mockPrisma.analysis.update.mock.calls[0][0].data.metadata.status).toBe('VALIDATED');
    });
});
