import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

// Mock the provider SDKs so this suite verifies modelDiscovery's own filtering,
// labelling, and error-classification logic — not real network calls.
const mockOpenAIList = jest.fn();
jest.unstable_mockModule('openai', () => ({
    default: class MockOpenAI {
        constructor(opts) { this.opts = opts; this.models = { list: mockOpenAIList }; }
    }
}));

const mockAnthropicList = jest.fn();
/**
 * Shaped like the SDK's PagePromise: awaiting it gives the first page only, iterating it with
 * `for await` walks every page. A plain resolved promise would hide a first-page-only bug.
 */
const anthropicPages = (...pages) => ({
    then: (resolve, reject) => Promise.resolve({ data: pages[0] || [] }).then(resolve, reject),
    async *[Symbol.asyncIterator]() { for (const page of pages) yield* page; }
});
jest.unstable_mockModule('@anthropic-ai/sdk', () => ({
    default: class MockAnthropic {
        constructor(opts) { this.opts = opts; this.models = { list: mockAnthropicList }; }
    }
}));

const { discoverModels, formatModelLabel, ModelDiscoveryError } = await import('../../src/services/providers/modelDiscovery.js');

describe('modelDiscovery', () => {
    beforeEach(() => {
        mockOpenAIList.mockReset();
        mockAnthropicList.mockReset();
    });

    describe('formatModelLabel', () => {
        it('humanizes raw provider model ids (fallback when the API gives no display name)', () => {
            expect(formatModelLabel('gpt-5.6')).toBe('GPT 5.6');
            expect(formatModelLabel('claude-opus-4-8')).toBe('Claude Opus 4 8');
            expect(formatModelLabel('gemini-2.5-flash')).toBe('Gemini 2.5 Flash');
            expect(formatModelLabel('models/gemini-2.5-pro')).toBe('Gemini 2.5 Pro');
            expect(formatModelLabel('grok-4.5')).toBe('Grok 4.5');
        });
    });

    describe('discoverModels — OpenAI', () => {
        it('keeps only generation models and drops embeddings/audio/image', async () => {
            mockOpenAIList.mockResolvedValue({
                data: [
                    { id: 'gpt-5.6' },
                    { id: 'gpt-4o-mini' },
                    { id: 'o3' },
                    { id: 'text-embedding-3-large' },
                    { id: 'whisper-1' },
                    { id: 'dall-e-3' },
                    { id: 'omni-moderation-latest' }
                ]
            });

            const { models } = await discoverModels('OPENAI', 'sk-valid');
            const ids = models.map(m => m.id);

            expect(ids).toContain('gpt-5.6');
            expect(ids).toContain('o3');
            expect(ids).not.toContain('text-embedding-3-large');
            expect(ids).not.toContain('whisper-1');
            expect(ids).not.toContain('dall-e-3');
            expect(ids).not.toContain('omni-moderation-latest');
            expect(models[0]).toHaveProperty('label');
        });

        it('maps a 401 to an auth-kind ModelDiscoveryError (reject the save)', async () => {
            const err = new Error('Incorrect API key provided');
            err.status = 401;
            mockOpenAIList.mockRejectedValue(err);

            const thrown = await discoverModels('OPENAI', 'sk-bad').catch(e => e);
            expect(thrown).toBeInstanceOf(ModelDiscoveryError);
            expect(thrown.kind).toBe('auth');
            expect(thrown.statusCode).toBe(400);
        });

        it('maps a 500 to an unavailable-kind error (key may still be valid)', async () => {
            const err = new Error('server error');
            err.status = 500;
            mockOpenAIList.mockRejectedValue(err);

            const thrown = await discoverModels('OPENAI', 'sk-valid').catch(e => e);
            expect(thrown).toBeInstanceOf(ModelDiscoveryError);
            expect(thrown.kind).toBe('unavailable');
            expect(thrown.statusCode).toBe(502);
        });

        it('rejects an empty key before making any network call', async () => {
            const thrown = await discoverModels('OPENAI', '   ').catch(e => e);
            expect(thrown).toBeInstanceOf(ModelDiscoveryError);
            expect(thrown.kind).toBe('auth');
            expect(mockOpenAIList).not.toHaveBeenCalled();
        });

        it('treats a verified key with zero generation models as unavailable', async () => {
            mockOpenAIList.mockResolvedValue({ data: [{ id: 'text-embedding-3-large' }] });
            const thrown = await discoverModels('OPENAI', 'sk-valid').catch(e => e);
            expect(thrown).toBeInstanceOf(ModelDiscoveryError);
        });
    });

    describe('discoverModels — Groq', () => {
        it('keeps chat models, drops audio/TTS/guard models, and captures token limits', async () => {
            mockOpenAIList.mockResolvedValue({
                data: [
                    { id: 'openai/gpt-oss-120b', context_window: 131072, max_completion_tokens: 65536 },
                    { id: 'qwen/qwen3.8-27b', context_window: 131072, max_completion_tokens: 16384 },
                    { id: 'whisper-large-v3' },
                    { id: 'canopylabs/orpheus-v1-english' },
                    { id: 'meta-llama/llama-guard-4-12b' }
                ]
            });

            const { provider, models } = await discoverModels('GROQ', 'gsk-valid');
            expect(provider).toBe('GROQ');
            const ids = models.map((m) => m.id);
            expect(ids).toEqual(['openai/gpt-oss-120b', 'qwen/qwen3.8-27b']);
            expect(models[0]).toMatchObject({ inputTokenLimit: 131072, outputTokenLimit: 65536 });
        });
    });

    describe('discoverModels — Claude', () => {
        it('returns claude models with their display names and uses max_tokens or modern 64k fallback', async () => {
            mockAnthropicList.mockReturnValue(anthropicPages([
                { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', max_tokens: 128000 },
                { id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5' },
                { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' },
                { id: 'claude-fable-5-2', display_name: 'Claude Fable 5.2' },
                { id: 'claude-opus-4-8', display_name: 'Claude Opus 4.8' }
            ]));

            const { models } = await discoverModels('CLAUDE', 'sk-ant-valid');
            // Order is the ranking's business and is covered elsewhere; this is about limits.
            expect(models).toHaveLength(5);
            expect(models).toEqual(expect.arrayContaining([
                { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', outputTokenLimit: 128000 },
                { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', outputTokenLimit: 64000 },
                { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', outputTokenLimit: 64000 },
                { id: 'claude-fable-5-2', label: 'Claude Fable 5.2', outputTokenLimit: 64000 },
                { id: 'claude-opus-4-8', label: 'Claude Opus 4.8', outputTokenLimit: 64000 }
            ]));
        });

        it('lists models from every page, not only the first', async () => {
            mockAnthropicList.mockReturnValue(anthropicPages(
                [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }],
                [{ id: 'claude-haiku-4-5', display_name: 'Claude Haiku 4.5' }]
            ));

            const { models } = await discoverModels('CLAUDE', 'sk-ant-valid');
            expect(models.map(m => m.id)).toEqual(['claude-opus-5-5', 'claude-haiku-4-5']);
        });

        it('rejects an empty key before the SDK can fall back to environment credentials', async () => {
            const thrown = await discoverModels('CLAUDE', '').catch(e => e);
            expect(thrown).toBeInstanceOf(ModelDiscoveryError);
            expect(thrown.kind).toBe('auth');
            expect(mockAnthropicList).not.toHaveBeenCalled();
        });
    });

    describe('discoverModels — Gemini (REST)', () => {
        const realFetch = global.fetch;
        afterEach(() => { global.fetch = realFetch; });

        it('keeps only generateContent models and strips the models/ prefix', async () => {
            global.fetch = jest.fn().mockResolvedValue({
                ok: true,
                json: async () => ({
                    models: [
                        { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
                        { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
                        { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }
                    ]
                })
            });

            const { models } = await discoverModels('GEMINI', 'AIza-valid');
            const ids = models.map(m => m.id);
            expect(ids).toContain('gemini-2.5-flash');
            expect(ids).toContain('gemini-2.5-pro');
            expect(ids).not.toContain('text-embedding-004');
        });

        it('maps a 403 from the REST endpoint to an auth error', async () => {
            global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 403, json: async () => ({}) });
            const thrown = await discoverModels('GEMINI', 'AIza-bad').catch(e => e);
            expect(thrown).toBeInstanceOf(ModelDiscoveryError);
            expect(thrown.kind).toBe('auth');
        });

        // ListModels advertises plenty of models that advertise generateContent but cannot
        // produce structured SRS text (speech, image, music, robotics, computer-use,
        // deep-research) — and Gemma, which does not reliably honour system instructions
        // or JSON response types on this endpoint.
        it('drops non-text-generation model families', async () => {
            const listed = [
                'gemini-3.5-flash', 'gemini-3.5-transcribe', 'gemini-2.5-flash-preview-tts', 'gemini-2.5-flash-image',
                'nano-banana-pro-preview', 'lyria-3-pro-preview', 'gemini-robotics-er-1.6-preview',
                'gemini-2.5-computer-use-preview-10-2025', 'deep-research-pro-preview-12-2025',
                'antigravity-preview-05-2026', 'gemma-4-31b-it', 'gemini-embedding-2'
            ];
            global.fetch = jest.fn().mockImplementation((url) =>
                String(url).includes(':generateContent')
                    ? Promise.resolve({ ok: true, json: async () => ({}) })
                    : Promise.resolve({
                        ok: true,
                        json: async () => ({
                            models: listed.map(id => ({
                                name: `models/${id}`,
                                supportedGenerationMethods: id.includes('embedding') ? ['embedContent'] : ['generateContent']
                            }))
                        })
                    })
            );

            const { models } = await discoverModels('GEMINI', 'AIza-valid');
            expect(models.map(m => m.id)).toEqual(['gemini-3.5-flash']);
        });

        // The list endpoint shows models the key's tier cannot call: on a free-tier key
        // every *-pro returns 429 and retired ids return 404, yet all are listed.
        it('drops models the key cannot actually call', async () => {
            global.fetch = jest.fn().mockImplementation((url) => {
                const u = String(url);
                if (u.includes(':generateContent')) {
                    const callable = u.includes('gemini-3.5-flash');
                    return Promise.resolve({ ok: callable, status: callable ? 200 : 429, json: async () => ({}) });
                }
                return Promise.resolve({
                    ok: true,
                    json: async () => ({
                        models: [
                            { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
                            { name: 'models/gemini-3.1-pro-preview', supportedGenerationMethods: ['generateContent'] }
                        ]
                    })
                });
            });

            const { models } = await discoverModels('GEMINI', 'AIza-freetier');
            expect(models.map(m => m.id)).toEqual(['gemini-3.5-flash']);
        });

        // A 503 "high demand" says nothing about the key. Dropping on it removed working models
        // from the saved list until someone happened to refresh again.
        it('keeps a model whose probe hits a temporary server error', async () => {
            global.fetch = jest.fn().mockImplementation((url) => {
                const u = String(url);
                if (u.includes(':generateContent')) {
                    const status = u.includes('gemini-3.5-flash-lite') ? 503 : u.includes('gemini-3-pro') ? 429 : 200;
                    return Promise.resolve({ ok: status === 200, status, json: async () => ({}) });
                }
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: async () => ({
                        models: ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3-pro'].map((id) => ({
                            name: `models/${id}`,
                            supportedGenerationMethods: ['generateContent']
                        }))
                    })
                });
            });

            const { models } = await discoverModels('GEMINI', 'AIza-valid');

            expect(models.map((m) => m.id).sort()).toEqual(['gemini-3.5-flash', 'gemini-3.5-flash-lite']);
        });

        it('falls back to the capability-filtered list when every probe fails', async () => {
            // A wholly throttled key must not produce an empty picker.
            global.fetch = jest.fn().mockImplementation((url) =>
                String(url).includes(':generateContent')
                    ? Promise.resolve({ ok: false, status: 429, json: async () => ({}) })
                    : Promise.resolve({
                        ok: true,
                        json: async () => ({
                            models: [{ name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] }]
                        })
                    })
            );

            const { models } = await discoverModels('GEMINI', 'AIza-throttled');
            expect(models.map(m => m.id)).toEqual(['gemini-3.5-flash']);
        });

        it('drops models whose probe throws/aborts on timeout when another model succeeds', async () => {
            global.fetch = jest.fn().mockImplementation((url) => {
                const u = String(url);
                if (u.includes(':generateContent')) {
                    if (u.includes('gemini-3.5-flash')) {
                        return Promise.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
                    }
                    return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
                }
                return Promise.resolve({
                    ok: true,
                    json: async () => ({
                        models: [
                            { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
                            { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] }
                        ]
                    })
                });
            });

            const { models } = await discoverModels('GEMINI', 'AIza-timeout');
            expect(models.map(m => m.id)).toEqual(['gemini-2.5-flash']);
        });

        it('ranks discovered models best-first across tiers, versions, and stability', async () => {
            global.fetch = jest.fn().mockImplementation((url) =>
                String(url).includes(':generateContent')
                    ? Promise.resolve({ ok: true, json: async () => ({}) })
                    : Promise.resolve({
                        ok: true,
                        json: async () => ({
                            models: [
                                { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
                                { name: 'models/gemini-flash-lite-latest', supportedGenerationMethods: ['generateContent'] },
                                { name: 'models/gemini-3-flash-preview', supportedGenerationMethods: ['generateContent'] },
                                { name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: ['generateContent'] },
                                { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
                                { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
                                { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] },
                                { name: 'models/gemini-3.5-pro', supportedGenerationMethods: ['generateContent'] }
                            ]
                        })
                    })
            );

            const { models } = await discoverModels('GEMINI', 'AIza-valid');
            expect(models.map(m => m.id)).toEqual([
                'gemini-3.5-pro',
                'gemini-3.6-flash',
                'gemini-3.5-flash',
                'gemini-3-flash-preview',
                'gemini-2.5-flash',
                'gemini-3.5-flash-lite',
                'gemini-3.1-flash-lite',
                'gemini-flash-lite-latest'
            ]);
        });
    });
});
