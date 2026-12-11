import { jest, describe, it, expect } from '@jest/globals';
import { ApiError } from '@google/genai';

/**
 * When the vision call fails, the upload still succeeds and the user sees a warning. @google/genai
 * puts Google's raw JSON error body in `error.message`, so the warning has to show the sentence
 * inside it, not the JSON.
 */
const generateContent = jest.fn();
jest.unstable_mockModule('../../src/services/providers/index.js', () => ({
    getAdapter: () => ({ generateContent }),
    DEFAULT_MODELS: { GEMINI: 'gemini-test' },
    normalizeProvider: (p) => String(p).toUpperCase(),
}));
const { ingestBriefArtifact } = await import('../../src/services/ingestService.js');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const ingest = () => ingestBriefArtifact({
    userId: 'u1', filename: 'diagram.png', mimeType: 'image/png', base64Data: PNG.toString('base64'),
    providerConfig: { provider: 'gemini', apiKey: 'user-key' }, client: {},
});

describe('image ingest when the vision call fails', () => {
    it('shows Google\'s sentence, not its raw JSON body', async () => {
        const body = { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } };
        generateContent.mockRejectedValueOnce(new ApiError({ status: 400, message: JSON.stringify(body) }));
        const prevMock = process.env.MOCK_AI;
        process.env.MOCK_AI = 'false';
        try {
            const result = await ingest();
            const warning = result.warnings.find((w) => w.startsWith('Vision extraction unavailable'));
            expect(warning).toContain('API key not valid. Please pass a valid API key.');
            expect(warning).not.toContain('{"error"');
        } finally {
            process.env.MOCK_AI = prevMock;
        }
    });

    it('keeps a plain error message as it is', async () => {
        generateContent.mockRejectedValueOnce(new Error('fetch failed'));
        const prevMock = process.env.MOCK_AI;
        process.env.MOCK_AI = 'false';
        try {
            const result = await ingest();
            expect(result.warnings.join(' ')).toContain('Vision extraction unavailable (fetch failed)');
        } finally {
            process.env.MOCK_AI = prevMock;
        }
    });
});
