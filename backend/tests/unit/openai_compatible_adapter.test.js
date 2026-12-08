import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockCreate = jest.fn();

jest.unstable_mockModule('openai', () => ({
    default: class MockOpenAI {
        constructor(opts) {
            this.opts = opts;
            this.chat = {
                completions: {
                    create: (...args) => {
                        const res = mockCreate(...args);
                        return { withResponse: async () => res };
                    }
                }
            };
        }
    }
}));

const { OpenAIAdapter } = await import('../../src/services/providers/OpenAIAdapter.js');
const { GrokAdapter, XAI_BASE_URL } = await import('../../src/services/providers/GrokAdapter.js');
const { GroqAdapter, GROQ_BASE_URL } = await import('../../src/services/providers/GroqAdapter.js');
const { getAdapter, normalizeProvider } = await import('../../src/services/providers/index.js');

describe('OpenAI-compatible adapters & Groq provider wiring', () => {
    beforeEach(() => {
        mockCreate.mockReset();
    });

    it('normalizes groq alias and constructs GroqAdapter via getAdapter', () => {
        expect(normalizeProvider('groq')).toBe('GROQ');
        expect(normalizeProvider('GROQ')).toBe('GROQ');
        const adapter = getAdapter('groq', 'gsk-test');
        expect(adapter).toBeInstanceOf(GroqAdapter);
        expect(adapter.client.opts.baseURL).toBe(GROQ_BASE_URL);
    });

    it('wires GrokAdapter with xAI base URL and OpenAIAdapter without custom baseURL', () => {
        const grok = new GrokAdapter('xai-key');
        expect(grok.client.opts.baseURL).toBe(XAI_BASE_URL);

        const openai = new OpenAIAdapter('sk-key');
        expect(openai.client.opts.baseURL).toBeUndefined();
    });

    it('injects JSON instruction when jsonMode=true and messages omit "json" (prevents 400 on Groq/OpenAI)', async () => {
        mockCreate.mockResolvedValue({
            data: { choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }] },
            response: { headers: new Headers({ 'x-ratelimit-remaining-tokens': '7500' }) }
        });

        const adapter = new GroqAdapter('gsk-test');
        const out = await adapter.generateContent({
            prompt: 'Analyze this product idea',
            systemInstruction: 'Be concise.',
            temperature: 0.2,
            maxOutputTokens: 1024,
            jsonMode: true,
            modelName: 'openai/gpt-oss-120b'
        });

        expect(out).toBe('{"ok":true}');
        const payload = mockCreate.mock.calls[0][0];
        expect(payload.response_format).toEqual({ type: 'json_object' });
        const joined = payload.messages.map((m) => m.content).join('\n');
        expect(joined).toMatch(/\bjson\b/i);
        expect(adapter.lastRateLimit?.tokensRemaining).toBe(7500);
    });

    it('leaves prompt untouched when "json" already appears in systemInstruction or prompt', async () => {
        mockCreate.mockResolvedValue({
            data: { choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }] },
            response: { headers: new Headers() }
        });

        const adapter = new GroqAdapter('gsk-test');
        await adapter.generateContent({
            prompt: 'Return JSON for this app',
            systemInstruction: '',
            temperature: 0.2,
            maxOutputTokens: 512,
            jsonMode: true,
            modelName: 'openai/gpt-oss-20b'
        });

        const payload = mockCreate.mock.calls[0][0];
        expect(payload.messages[0].content).toBe('Return JSON for this app');
    });

    it('injects JSON instruction on streaming jsonMode calls too', async () => {
        async function* fakeStream() {
            yield { choices: [{ delta: { content: '{"a":1}' }, finish_reason: 'stop' }] };
        }
        mockCreate.mockResolvedValue({
            data: fakeStream(),
            response: { headers: new Headers() }
        });

        const adapter = new GroqAdapter('gsk-test');
        let text = '';
        for await (const delta of adapter.generateContentStream({
            prompt: 'Generate shell',
            temperature: 0.3,
            maxOutputTokens: 512,
            jsonMode: true,
            modelName: 'openai/gpt-oss-120b'
        })) {
            text += delta;
        }

        expect(text).toBe('{"a":1}');
        const payload = mockCreate.mock.calls[0][0];
        expect(payload.messages[0].content).toMatch(/\bjson\b/i);
    });

    it('classifies HTTP 413 as isPayloadTooLarge alongside 429/5xx/401', () => {
        const adapter = new GroqAdapter('gsk-test');
        expect(adapter.classifyError({ status: 413 }).isPayloadTooLarge).toBe(true);
        expect(adapter.classifyError({ status: 429 }).isRateLimit).toBe(true);
        expect(adapter.classifyError({ status: 503 }).isServerError).toBe(true);
        expect(adapter.classifyError({ status: 401 }).isAuthError).toBe(true);
    });

    it('uses max_completion_tokens and omits custom temperature for OpenAI o-series / gpt-5 reasoning models', async () => {
        mockCreate.mockResolvedValue({
            data: { choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }] },
            response: { headers: new Headers() }
        });

        const openai = new OpenAIAdapter('sk-test');
        await openai.generateContent({
            prompt: 'Design payment service JSON',
            temperature: 0.2,
            maxOutputTokens: 2048,
            jsonMode: true,
            modelName: 'o3'
        });

        const payload = mockCreate.mock.calls[0][0];
        expect(payload.max_completion_tokens).toBe(2048);
        expect(payload.max_tokens).toBeUndefined();
        expect(payload.temperature).toBeUndefined();
    });

    it('treats dotted gpt-5.x models like gpt-5.4-mini as max_completion_tokens without temperature', async () => {
        mockCreate.mockResolvedValue({
            data: { choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }] },
            response: { headers: new Headers() }
        });

        const openai = new OpenAIAdapter('sk-test');
        await openai.generateContent({
            prompt: 'Validate SRS brief in JSON',
            temperature: 0.4,
            maxOutputTokens: 4096,
            jsonMode: true,
            modelName: 'gpt-5.4-mini'
        });

        const payload = mockCreate.mock.calls[0][0];
        expect(payload.max_completion_tokens).toBe(4096);
        expect(payload.max_tokens).toBeUndefined();
        expect(payload.temperature).toBeUndefined();
    });
});
