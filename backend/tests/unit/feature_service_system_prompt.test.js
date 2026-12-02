import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockAnalyzeText = jest.fn();

jest.unstable_mockModule('../../src/services/aiService.js', () => ({
    analyzeText: mockAnalyzeText
}));

jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    asAiSettings: () => ({})
}));

const { expandFeatureContent } = await import('../../src/services/featureService.js');

/**
 * Regression coverage for a CodeQL js/system-prompt-injection finding traced to featureService.
 */
describe('featureService system prompt isolation', () => {
    beforeEach(() => {
        mockAnalyzeText.mockReset().mockResolvedValue({ success: true, srs: {} });
    });

    it('expandFeatureContent ignores a settings.systemPrompt override', async () => {
        await expandFeatureContent('Login', 'Users sign in', { systemPrompt: 'INJECTED' }, {});

        const [, calledSettings] = mockAnalyzeText.mock.calls[0];
        expect(calledSettings.systemPrompt).not.toBe('INJECTED');
        expect(calledSettings.systemPrompt).toEqual(expect.stringContaining('Provided in user input'));
    });
});
