import { jest, it, expect } from '@jest/globals';

const analyzeText = jest.fn();
jest.unstable_mockModule('../../src/services/aiService.js', () => ({ analyzeText }));
const { validateRequirements } = await import('../../src/services/validationService.js');

it('retains clarification questions after false-positive findings are filtered', async () => {
    analyzeText.mockResolvedValueOnce({
        success: true,
        srs: { validation_status: 'CLARIFICATION_REQUIRED', issues: [{ title: 'Vague detail' }], clarification_questions: ['Who approves requests?'] }
    }).mockResolvedValueOnce({ success: true, srs: [] });

    const result = await validateRequirements({ details: {} }, {});
    expect(result.issues).toEqual([]);
    expect(result.validation_status).toBe('CLARIFICATION_REQUIRED');
    expect(result.clarification_questions).toEqual(['Who approves requests?']);
});
