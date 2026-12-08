import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals';

const mockGenerateContent = jest.fn();
const mockGetAdapter = jest.fn(() => ({
    generateContent: mockGenerateContent,
    lastRateLimit: null
}));

jest.unstable_mockModule('../../src/services/providers/index.js', () => ({
    getAdapter: mockGetAdapter,
    normalizeProvider: (p) => String(p || 'GEMINI').trim().toUpperCase(),
    DEFAULT_MODELS: {
        GEMINI: 'gemini-2.5-flash',
        OPENAI: 'gpt-4o-mini',
        CLAUDE: 'claude-3-5-sonnet-20241022',
        GROK: 'grok-3-mini',
        GROQ: 'openai/gpt-oss-120b'
    }
}));

jest.unstable_mockModule('../../src/services/providers/modelQuotaService.js', () => ({
    recordUsage: jest.fn(),
    recordExhausted: jest.fn()
}));

jest.unstable_mockModule('../../src/services/knowledge/ragService.js', () => ({
    retrieveContext: jest.fn().mockResolvedValue([]),
    formatRagContext: jest.fn().mockResolvedValue('')
}));

const { analyzeText, repairDiagram } = await import('../../src/services/aiService.js');

describe('aiService dynamic output ceiling inference', () => {
    const savedMockAi = process.env.MOCK_AI;

    beforeEach(() => {
        delete process.env.MOCK_AI;
        mockGenerateContent.mockReset();
        mockGetAdapter.mockClear();
    });

    afterAll(() => {
        if (savedMockAi !== undefined) process.env.MOCK_AI = savedMockAi;
    });

    it('clamps analyzeText maxOutputTokens using inferModelOutputCeiling when outputTokenLimit is omitted', async () => {
        mockGenerateContent.mockResolvedValue('{"ok":true}');

        await analyzeText('Refine auth feature', {
            modelProvider: 'OPENAI',
            modelName: 'gpt-4o-mini',
            apiKey: 'sk-test',
            maxOutputTokens: 25000,
            zodSchema: null
        });

        expect(mockGenerateContent).toHaveBeenCalledTimes(1);
        expect(mockGenerateContent.mock.calls[0][0].maxOutputTokens).toBe(16384);
    });

    it('scales repairDiagram smallJson budget down cleanly for low-ceiling models', async () => {
        mockGenerateContent.mockResolvedValue('flowchart TD\nA-->B');

        await repairDiagram('flowchart TD\nA->B', 'Syntax error', {
            modelProvider: 'OPENAI',
            modelName: 'gpt-4',
            apiKey: 'sk-test'
        });

        expect(mockGenerateContent).toHaveBeenCalledTimes(1);
        expect(mockGenerateContent.mock.calls[0][0].maxOutputTokens).toBe(4096);
    });
});
