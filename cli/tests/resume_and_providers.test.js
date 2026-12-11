import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals';

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockConfigLoad = jest.fn();
const mockFollowAnalysis = jest.fn();
const mockSync = jest.fn();
const mockJson = jest.fn();
const mockError = jest.fn();
const mockWarn = jest.fn();
const mockInfo = jest.fn();
const mockTable = jest.fn();
const mockRaw = jest.fn();

jest.unstable_mockModule('../src/api/api-client.js', () => ({
    api: { get: mockGet, post: mockPost },
    describeError: (e) => e?.message || 'err'
}));

jest.unstable_mockModule('../src/config/config-manager.js', () => ({
    configManager: { load: mockConfigLoad }
}));

jest.unstable_mockModule('../src/lib/progress.js', () => ({
    followAnalysis: mockFollowAnalysis,
    describeStage: (e) => e?.message || 'stage',
    reportFailure: async () => null
}));

jest.unstable_mockModule('../src/commands/sync.js', () => ({
    sync: mockSync
}));

jest.unstable_mockModule('../src/utils/logger.js', () => ({
    logger: {
        setJsonMode: jest.fn(),
        json: mockJson,
        error: mockError,
        warn: mockWarn,
        info: mockInfo,
        table: mockTable,
        raw: mockRaw,
        startSpinner: jest.fn(),
        updateSpinner: jest.fn(),
        stopSpinner: jest.fn()
    }
}));

const { providers } = await import('../src/commands/providers.js');
const { resume } = await import('../src/commands/resume.js');

describe('sra providers & sra resume commands', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        process.exitCode = undefined;
    });

    afterAll(() => {
        process.exitCode = 0;
    });

    it('sra providers fetches keys + model quotas and emits structured JSON', async () => {
        mockGet.mockImplementation(async (url) => {
            if (url === '/api/settings/provider-keys') {
                return {
                    data: [{
                        provider: 'GROQ',
                        isActive: true,
                        maskedKey: 'gsk_...1234',
                        availableModels: [{ id: 'openai/gpt-oss-120b', label: 'OSS 120B', inputTokenLimit: 131072, outputTokenLimit: 65536 }]
                    }]
                };
            }
            if (url === '/api/settings/model-quota') {
                return { data: [{ provider: 'GROQ', modelName: 'openai/gpt-oss-120b', tokensRemaining: 7500, isExhausted: false }] };
            }
            return {};
        });

        await providers({ json: true });

        expect(mockJson).toHaveBeenCalledWith({
            providers: [{
                provider: 'GROQ',
                isActive: true,
                maskedKey: 'gsk_...1234',
                label: null,
                models: [{
                    id: 'openai/gpt-oss-120b',
                    label: 'OSS 120B',
                    inputTokenLimit: 131072,
                    outputTokenLimit: 65536,
                    isExhausted: false,
                    requestsRemaining: null,
                    tokensRemaining: 7500
                }]
            }]
        });
    });

    it('sra resume posts optional provider/model override, follows progress, and syncs on completion', async () => {
        mockConfigLoad.mockResolvedValue({ analysisId: 'analysis-42' });
        mockPost.mockResolvedValue({ data: { ok: true } });
        mockFollowAnalysis.mockResolvedValue({ status: 'COMPLETED' });
        mockSync.mockResolvedValue({ formatId: 'ieee830', version: 2, features: [{ name: 'F1' }] });

        await resume({ provider: 'groq', model: 'openai/gpt-oss-120b', json: true });

        expect(mockPost).toHaveBeenCalledWith('/api/analyze/analysis-42/resume', {
            modelProvider: 'GROQ',
            modelName: 'openai/gpt-oss-120b'
        });
        expect(mockSync).toHaveBeenCalledWith({ analysis: 'analysis-42', json: true, emitJson: false });
        expect(mockJson).toHaveBeenCalledWith({
            analysisId: 'analysis-42',
            formatId: 'ieee830',
            version: 2,
            features: 1
        });
    });

    it('sra resume rejects non-Gemini --provider without --model before hitting the network', async () => {
        mockConfigLoad.mockResolvedValue({ analysisId: 'analysis-42' });

        await resume({ provider: 'groq' });

        expect(mockPost).not.toHaveBeenCalled();
        expect(mockError).toHaveBeenCalledWith('Invalid provider/model options', expect.stringContaining('--model is required'));
        expect(process.exitCode).toBe(1);
    });
});
