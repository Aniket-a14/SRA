import { describe, it, expect, afterEach, jest } from '@jest/globals';
import { SchemaType } from '../../src/utils/schemaType.js';

const recordTokenUsage = jest.fn();
jest.unstable_mockModule('../../src/services/tokenUsageService.js', () => ({ recordTokenUsage }));
const { BaseAgent, _clearTokenWindowCache } = await import('../../src/agents/BaseAgent.js');

/**
 * Gemini's `responseSchema` only constrains Gemini itself — OpenAI/Claude/Grok output was
 * previously only run through jsonRepair.js's syntactic (not shape) repair. This covers the
 * validation BaseAgent.callLLM now does against that same schema for every provider, and the
 * one-shot correction retry before it gives up.
 */

const TEST_SCHEMA = {
    type: SchemaType.OBJECT,
    properties: {
        title: { type: SchemaType.STRING },
        count: { type: SchemaType.NUMBER },
        tags: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING } },
    },
    required: ['title', 'count'],
};

function agentReturning(responses) {
    const agent = new BaseAgent('Test Agent', { provider: 'gemini', modelName: 'gemini-x', userId: 'u1' });
    const state = { calls: 0, prompts: [] };
    agent.getAdapter = () => ({
        generateContent: async (request) => {
            state.prompts.push(request.prompt);
            const response = responses[Math.min(state.calls, responses.length - 1)];
            state.calls++;
            return typeof response === 'function' ? response() : response;
        },
        classifyError: () => ({ isRateLimit: false, isServerError: false, isAuthError: false }),
    });
    return { agent, state };
}

describe('BaseAgent.callLLM — structured output validation', () => {
    const originalMockAi = process.env.MOCK_AI;

    afterEach(() => {
        process.env.MOCK_AI = originalMockAi;
        _clearTokenWindowCache();
    });

    it('returns validated data on the first response when it matches the schema', async () => {
        process.env.MOCK_AI = 'false';
        const { agent, state } = agentReturning([JSON.stringify({ title: 'Report', count: 3, tags: ['a', 'b'] })]);

        const result = await agent.callLLM('prompt', 0.2, true, TEST_SCHEMA, 3, 10);

        expect(result).toEqual({ title: 'Report', count: 3, tags: ['a', 'b'] });
        expect(state.calls).toBe(1);
    });

    it('retries once with a correction when a required field is missing, then succeeds', async () => {
        process.env.MOCK_AI = 'false';
        const { agent, state } = agentReturning([
            JSON.stringify({ title: 'Report' }), // missing required `count`
            JSON.stringify({ title: 'Report', count: 3 }),
        ]);

        const result = await agent.callLLM('original prompt', 0.2, true, TEST_SCHEMA, 3, 10);

        expect(result).toEqual({ title: 'Report', count: 3 });
        expect(state.calls).toBe(2);
        // The retry's prompt carries the original instruction plus what was wrong.
        expect(state.prompts[1]).toContain('original prompt');
        expect(state.prompts[1]).toContain('count');
        expect(state.prompts[1]).toContain('OUTPUT CORRECTION REQUIRED');
    });

    it('throws a structured, statusCode-bearing error when still invalid after the correction retry', async () => {
        process.env.MOCK_AI = 'false';
        const { agent, state } = agentReturning([
            JSON.stringify({ title: 'Report' }),
            JSON.stringify({ title: 'Report' }), // still missing `count`
        ]);

        const error = await agent.callLLM('prompt', 0.2, true, TEST_SCHEMA, 3, 10).catch((e) => e);

        expect(error).toBeInstanceOf(Error);
        expect(error.statusCode).toBe(502);
        expect(error.code).toBe('AI_STRUCTURED_OUTPUT_INVALID');
        expect(error.message).toContain('count');
        // Exactly the correction retry — no network-level retries, no fallback attempts.
        expect(state.calls).toBe(2);
    });

    it('does not attempt a corrective retry against the network-error retry budget', async () => {
        process.env.MOCK_AI = 'false';
        // Both responses are invalid; the run must not consume the `retries` argument's
        // budget (which is for transient network failures) doing so.
        const { agent, state } = agentReturning([
            JSON.stringify({ notTitle: true }),
            JSON.stringify({ notTitle: true }),
        ]);

        await expect(agent.callLLM('prompt', 0.2, true, TEST_SCHEMA, /* retries */ 1, 10)).rejects.toMatchObject({
            code: 'AI_STRUCTURED_OUTPUT_INVALID',
        });
        expect(state.calls).toBe(2); // original + one correction retry, not gated by retries=1
    });

    it('skips validation entirely when no responseSchema is given (e.g. chat replies)', async () => {
        process.env.MOCK_AI = 'false';
        const { agent, state } = agentReturning([JSON.stringify({ anything: 'goes', no: ['schema', 'here'] })]);

        const result = await agent.callLLM('prompt', 0.2, true, null, 3, 10);

        expect(result).toEqual({ anything: 'goes', no: ['schema', 'here'] });
        expect(state.calls).toBe(1);
    });

    it('tolerates extra fields a provider adds beyond the schema (passthrough, not strict)', async () => {
        process.env.MOCK_AI = 'false';
        const { agent } = agentReturning([
            JSON.stringify({ title: 'Report', count: 1, extraFieldNoOneAskedFor: 'ok' }),
        ]);

        const result = await agent.callLLM('prompt', 0.2, true, TEST_SCHEMA, 3, 10);

        expect(result.extraFieldNoOneAskedFor).toBe('ok');
    });

    it('injects compact schema guidance for non-Gemini providers when <output_format> is absent', async () => {
        process.env.MOCK_AI = 'false';
        const agent = new BaseAgent('Test Agent', { provider: 'groq', modelName: 'openai/gpt-oss-120b' });
        const captured = [];
        agent.getAdapter = () => ({
            generateContent: async (request) => {
                captured.push(request.prompt);
                return JSON.stringify({ title: 'Spec', count: 2 });
            },
            classifyError: () => ({ isRateLimit: false, isServerError: false, isAuthError: false }),
        });

        await agent.callLLM('Draft section', 0.2, true, TEST_SCHEMA, 3, 10);

        expect(captured[0]).toContain('<output_format>');
        expect(captured[0]).toContain('"title": string');
        expect(captured[0]).toContain('"count": number');
        expect(captured[0]).toContain('"tags?": [string]');
    });

    it('estimates usage from the system instruction, schema guidance, and correction sent on each request', async () => {
        process.env.MOCK_AI = 'false';
        const agent = new BaseAgent('Test Agent', { provider: 'groq', modelName: 'test-model' });
        const adapter = {
            generateContent: jest.fn()
                .mockResolvedValueOnce('{"title":"Spec"}')
                .mockResolvedValueOnce('{"title":"Spec","count":2}')
        };
        agent.getAdapter = () => adapter;

        await agent.callLLM('Spec', 0.2, true, TEST_SCHEMA, 0, 10, { systemInstruction: 'a'.repeat(4000) });

        expect(adapter.generateContent.mock.calls[0][0].prompt).toContain('<output_format>');
        expect(adapter.generateContent.mock.calls[1][0].prompt).toContain('OUTPUT CORRECTION REQUIRED');
        expect(recordTokenUsage).toHaveBeenCalledTimes(2);
        for (const [index, [request]] of adapter.generateContent.mock.calls.entries()) {
            expect(recordTokenUsage).toHaveBeenNthCalledWith(index + 1, expect.objectContaining({
                usage: expect.objectContaining({
                    inputTokens: Math.ceil((request.prompt.length + request.systemInstruction.length) / 4),
                    usageSource: 'ESTIMATED'
                })
            }));
        }
    });

    it('keeps the prompt-only estimate and prefers actual provider usage when available', async () => {
        process.env.MOCK_AI = 'false';
        const agent = new BaseAgent('Test Agent', { provider: 'gemini', modelName: 'test-model' });
        const adapter = { generateContent: jest.fn().mockResolvedValue('Done') };
        agent.getAdapter = () => adapter;

        await agent.callLLM('Spec', 0.2, false);
        expect(recordTokenUsage).toHaveBeenLastCalledWith(expect.objectContaining({
            usage: { inputTokens: 1, outputTokens: 1, cachedTokens: 0, usageSource: 'ESTIMATED' }
        }));

        adapter.lastUsage = { inputTokens: 10, outputTokens: 2, usageSource: 'PROVIDER' };
        await agent.callLLM('Spec', 0.2, false, null, 0, 10, { systemInstruction: 'a'.repeat(4000) });
        expect(recordTokenUsage).toHaveBeenLastCalledWith(expect.objectContaining({ usage: adapter.lastUsage }));
    });

    it.each(['before', 'during'])('keeps the lease-abort outcome if execution is cancelled %s the provider call', async (when) => {
        process.env.MOCK_AI = 'false';
        const controller = new AbortController();
        const agent = new BaseAgent('Test Agent', { provider: 'gemini', modelName: 'test-model', signal: controller.signal });
        const adapter = {
            generateContent: jest.fn(async ({ signal }) => {
                controller.abort();
                signal.throwIfAborted();
            }),
            classifyError: jest.fn(() => ({}))
        };
        agent.getAdapter = () => adapter;
        if (when === 'before') controller.abort();

        await expect(agent.callLLM('Spec')).rejects.toMatchObject({ code: 'LEASE_ABORTED', statusCode: 409 });
        expect(adapter.generateContent).toHaveBeenCalledTimes(when === 'during' ? 1 : 0);
        expect(adapter.classifyError).not.toHaveBeenCalled();
        expect(recordTokenUsage).not.toHaveBeenCalled();
    });

    it('paces subsequent call when previous rateLimit reported insufficient remaining tokens', async () => {
        process.env.MOCK_AI = 'false';
        const agent = new BaseAgent('Test Agent', { provider: 'groq', modelName: 'openai/gpt-oss-120b' });
        let calls = 0;
        const timestamps = [];
        agent.getAdapter = () => ({
            get lastRateLimit() {
                return calls === 1
                    ? { tokensRemaining: 10, tokenResetsAt: new Date(Date.now() + 600) }
                    : { tokensRemaining: 50000, tokenResetsAt: new Date(Date.now() + 60000) };
            },
            generateContent: async () => {
                calls++;
                timestamps.push(Date.now());
                return JSON.stringify({ title: 'Spec', count: calls });
            },
            classifyError: () => ({ isRateLimit: false, isServerError: false, isAuthError: false }),
        });

        await agent.callLLM('Call one', 0.2, true, TEST_SCHEMA, 3, 10);
        await agent.callLLM('Call two', 0.2, true, TEST_SCHEMA, 3, 10);

        expect(calls).toBe(2);
        // Second call waited for the ~1000ms clamped token window reset instead of firing immediately.
        expect(timestamps[1] - timestamps[0]).toBeGreaterThanOrEqual(800);
    });
});
