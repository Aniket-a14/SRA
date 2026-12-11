import { describe, it, expect, beforeAll, beforeEach, afterAll } from '@jest/globals';

/**
 * The real @google/genai SDK (no mock) against a stubbed fetch: proves what the adapter
 * actually puts on the wire and how it reads the answer, since CI cannot reach Google and the
 * mocked suites never touch the SDK. Embeddings are not here: they use direct REST calls
 * (services/knowledge/embeddings/drivers.js) and have their own tests.
 */
const seen = [];
let respond;

const jsonResponse = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const candidate = (text, finishReason = 'STOP') => ({ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason, index: 0 }] });

const frame = (t, fr) => `data: ${JSON.stringify(candidate(t, fr))}\r\n\r\n`;
const sse = (...frames) => new Response(frames.join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const drain = async (adapter, options = {}) => {
    const parts = [];
    for await (const t of adapter.generateContentStream({ prompt: 'p', maxOutputTokens: 9, jsonMode: true, modelName: 'm', ...options })) parts.push(t);
    return parts;
};

const defaultRespond = (url) => {
    if (url.includes(':streamGenerateContent')) return sse(frame('{"a":'), frame('1}'));
    if (url.includes(':countTokens')) return jsonResponse(200, { totalTokens: 7 });
    if (url.includes(':generateContent')) return jsonResponse(200, candidate('{"ok":true}'));
    return jsonResponse(404, { error: { code: 404, message: url } });
};

const last = () => seen[seen.length - 1];
const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] };

beforeAll(() => {
    process.env.GEMINI_MODEL_NAME = 'gemini-default-model';
});

beforeEach(() => {
    seen.length = 0;
    respond = defaultRespond;
    globalThis.fetch = async (input, init = {}) => {
        const url = typeof input === 'string' ? input : input.url;
        const headers = new Headers(init.headers || {});
        seen.push({ url, headers, body: init.body ? JSON.parse(init.body) : null });
        return respond(url, seen[seen.length - 1].body);
    };
});

describe('GeminiAdapter on the real SDK', () => {
    it('sends the BYOK key (not the platform key), the chosen model, system instruction and generation config', async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        const text = await new GeminiAdapter('user-key').generateContent({
            prompt: 'hello', systemInstruction: 'be brief', temperature: 0.2, maxOutputTokens: 321,
            jsonMode: true, responseSchema: schema, modelName: 'gemini-user-model'
        });

        expect(text).toBe('{"ok":true}');
        const req = last();
        expect(req.url).toContain('/models/gemini-user-model:generateContent');
        expect(req.headers.get('x-goog-api-key')).toBe('user-key');
        expect(req.body.contents).toEqual([{ role: 'user', parts: [{ text: 'hello' }] }]);
        expect(req.body.systemInstruction.parts).toEqual([{ text: 'be brief' }]);
        expect(req.body.generationConfig).toMatchObject({ temperature: 0.2, maxOutputTokens: 321, responseMimeType: 'application/json' });
        expect(req.body.generationConfig.responseSchema.properties.ok.type.toLowerCase()).toBe('boolean');
    });

    it('falls back to GEMINI_MODEL_NAME, plain text and no system instruction when none are given', async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        await new GeminiAdapter('user-key').generateContent({ prompt: 'hi', temperature: 0.7, maxOutputTokens: 50, jsonMode: false });

        expect(last().url).toContain('/models/gemini-default-model:generateContent');
        expect(last().body.systemInstruction).toBeUndefined();
        expect(last().body.generationConfig.responseMimeType).toBe('text/plain');
        expect(last().body.generationConfig.responseSchema).toBeUndefined();
    });

    it('does not treat the unspecified block reason as a block', async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        respond = () => jsonResponse(200, { ...candidate('{"ok":true}'), promptFeedback: { blockReason: 'BLOCK_REASON_UNSPECIFIED' } });
        expect(await new GeminiAdapter('k').generateContent({ prompt: 'p', maxOutputTokens: 9, modelName: 'm' })).toBe('{"ok":true}');
        respond = () => jsonResponse(200, { promptFeedback: { blockReason: 'SAFETY' } });
        await expect(new GeminiAdapter('k').generateContent({ prompt: 'p', maxOutputTokens: 9, modelName: 'm' })).rejects.toThrow(/blocked the prompt \(SAFETY\)/);
    });

    it('a stream cut off mid-frame fails with an error the retry logic treats as transient', async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        const { isTransientProviderError } = await import('../../src/services/providers/errorClassifier.js');
        respond = () => new Response(`data: ${JSON.stringify(candidate('{"a":'))}\r\n\r\ndata: {"candidates":[{"content"`, { status: 200, headers: { 'content-type': 'text/event-stream' } });
        const error = await drain(new GeminiAdapter('k')).then(() => null, (e) => e);
        expect(error).toBeTruthy();
        expect(isTransientProviderError(error)).toBe(true);
    });

    it('sends attachments as inline data next to the prompt text', async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        await new GeminiAdapter('user-key').generateContent({
            prompt: 'read this', maxOutputTokens: 9, modelName: 'm',
            attachments: [{ mimeType: 'application/pdf', base64: 'QUJD' }]
        });

        expect(last().body.contents).toEqual([{
            role: 'user',
            parts: [{ text: 'read this' }, { inlineData: { mimeType: 'application/pdf', data: 'QUJD' } }]
        }]);
    });

    it('records the provider token counts for the call', async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        respond = () => jsonResponse(200, { ...candidate('{"ok":true}'), usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 5, cachedContentTokenCount: 2 } });
        const adapter = new GeminiAdapter('user-key');
        await adapter.generateContent({ prompt: 'p', maxOutputTokens: 9, modelName: 'm' });
        expect(adapter.lastUsage).toEqual({ inputTokens: 11, outputTokens: 5, cachedTokens: 2, usageSource: 'PROVIDER' });
    });

    it('records token counts from a stream, taking the last report', async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        const withUsage = (t, fr, usage) => `data: ${JSON.stringify({ ...candidate(t, fr), usageMetadata: usage })}\r\n\r\n`;
        respond = () => sse(withUsage('{"a":', undefined, { promptTokenCount: 4, candidatesTokenCount: 1 }), withUsage('1}', 'STOP', { promptTokenCount: 4, candidatesTokenCount: 3 }));
        const adapter = new GeminiAdapter('k');
        await drain(adapter);
        expect(adapter.lastUsage).toEqual({ inputTokens: 4, outputTokens: 3, cachedTokens: 0, usageSource: 'PROVIDER' });
    });

    it('stops the request when the caller aborts, for generation and for token counting', async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        let sawSignal = 0;
        let started;
        globalThis.fetch = (input, init = {}) => new Promise((_, reject) => {
            if (init.signal) sawSignal += 1;
            if (init.signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'));
            init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
            started();
        });
        const adapter = new GeminiAdapter('k');
        for (const run of [
            (signal) => adapter.generateContent({ prompt: 'p', maxOutputTokens: 9, modelName: 'm', signal }),
            (signal) => adapter.countTokens('text', 'm', signal),
        ]) {
            const controller = new AbortController();
            const requestStarted = new Promise((resolve) => { started = resolve; });
            const pending = run(controller.signal);
            await requestStarted;
            controller.abort();
            await expect(pending).rejects.toBeTruthy();
        }
        expect(sawSignal).toBe(2);
    });

    it('streams text chunks in order', async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        const parts = await drain(new GeminiAdapter('k'), { responseSchema: schema });

        expect(parts).toEqual(['{"a":', '1}']);
        expect(last().url).toContain('/models/m:streamGenerateContent');
        expect(last().url).toContain('alt=sse');
    });

    it('refuses a response cut off at the token ceiling instead of returning the partial JSON', async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        respond = (url) => (url.includes(':streamGenerateContent')
            ? sse(frame('{"a":[1,', 'MAX_TOKENS'))
            : jsonResponse(200, candidate('{"a":[1,', 'MAX_TOKENS')));
        const adapter = new GeminiAdapter('k');

        await expect(adapter.generateContent({ prompt: 'p', maxOutputTokens: 5, jsonMode: true })).rejects.toMatchObject({ name: 'TruncatedOutputError' });
        await expect(drain(adapter)).rejects.toMatchObject({ name: 'TruncatedOutputError' });
    });

    describe('streaming edge cases', () => {
        const usageOnly = `data: ${JSON.stringify({ usageMetadata: { totalTokenCount: 5 } })}\r\n\r\n`;

        it('keeps the finish reason across chunks, so a trailing usage-only chunk cannot hide a truncation', async () => {
            const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
            respond = () => sse(frame('{"a":[1,', null), frame('2,', 'MAX_TOKENS'), usageOnly);
            await expect(drain(new GeminiAdapter('k'))).rejects.toMatchObject({ name: 'TruncatedOutputError' });

            respond = () => sse(frame('{"a":', null), frame('1}', 'STOP'), usageOnly);
            await expect(drain(new GeminiAdapter('k'))).resolves.toEqual(['{"a":', '1}']);
        });

        it('rejects a JSON stream that ends cleanly without ever reporting a finish reason', async () => {
            const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
            respond = () => sse(frame('{"a":[1,', null));
            await expect(drain(new GeminiAdapter('k'))).rejects.toThrow(/without a finish reason/);
            // A chat reply that runs long is just a long reply.
            await expect(drain(new GeminiAdapter('k'), { jsonMode: false })).resolves.toEqual(['{"a":[1,']);
        });

        it('propagates a mid-stream error frame with its status', async () => {
            const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
            respond = () => sse(frame('{"a":'), `data: ${JSON.stringify({ error: { code: 503, message: 'overloaded', status: 'UNAVAILABLE' } })}\r\n\r\n`);
            const adapter = new GeminiAdapter('k');
            const error = await drain(adapter).catch((e) => e);
            expect(error.status).toBe(503);
            expect(adapter.classifyError(error).isServerError).toBe(true);
        });

        it('throws on a blocked chunk instead of yielding nothing', async () => {
            const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
            respond = () => sse(frame('{"a":'), `data: ${JSON.stringify({ candidates: [{ finishReason: 'SAFETY', index: 0 }] })}\r\n\r\n`);
            await expect(drain(new GeminiAdapter('k'))).rejects.toThrow(/SAFETY/);
        });
    });

    // The retired SDK's text() threw on these; the new `.text` returns undefined, which would
    // reach the JSON repair pipeline as an empty document.
    it.each([
        ['a blocked prompt', { promptFeedback: { blockReason: 'SAFETY' } }, /blocked the prompt \(SAFETY\)/],
        ['a safety stop', { candidates: [{ finishReason: 'SAFETY', index: 0 }] }, /SAFETY/],
        ['a recitation stop', { candidates: [{ finishReason: 'RECITATION', index: 0 }] }, /RECITATION/]
    ])('throws on %s rather than returning an empty string', async (_label, body, message) => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        respond = () => jsonResponse(200, body);
        await expect(new GeminiAdapter('k').generateContent({ prompt: 'p', maxOutputTokens: 5 })).rejects.toThrow(message);
    });

    it.each([
        ['no candidates at all', {}, /no text \(no candidates\)/],
        ['an OTHER finish with no parts', { candidates: [{ finishReason: 'OTHER', index: 0 }] }, /no text \(finishReason OTHER\)/],
        ['a malformed function call', { candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL', index: 0 }] }, /MALFORMED_FUNCTION_CALL/],
        ['a stop with an empty content', { candidates: [{ content: { role: 'model' }, finishReason: 'STOP', index: 0 }] }, /no text/]
    ])('throws on %s instead of handing an empty document downstream', async (_label, body, message) => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        respond = () => jsonResponse(200, body);
        await expect(new GeminiAdapter('k').generateContent({ prompt: 'p', maxOutputTokens: 5 })).rejects.toThrow(message);
    });

    it('counts tokens for the requested model', async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        expect(await new GeminiAdapter('k').countTokens('count these words', 'gemini-user-model')).toBe(7);
        expect(last().url).toContain('/models/gemini-user-model:countTokens');
    });
});

describe('the Gemini client', () => {
    const withEnv = (vars, fn) => async () => {
        const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
        Object.assign(process.env, vars);
        try { await fn(); } finally {
            for (const [k, v] of Object.entries(before)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
        }
    };

    it('ignores Vertex and base-URL environment overrides, so a user key only ever goes to Google AI Studio', withEnv(
        { GOOGLE_GENAI_USE_VERTEXAI: 'true', GOOGLE_CLOUD_PROJECT: 'p', GOOGLE_CLOUD_LOCATION: 'l', GOOGLE_GEMINI_BASE_URL: 'https://evil.example' },
        async () => {
            const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
            await new GeminiAdapter('user-key').generateContent({ prompt: 'p', maxOutputTokens: 5 });

            expect(last().url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/')).toBe(true);
            expect(last().headers.get('x-goog-api-key')).toBe('user-key');
        }
    ));

    it('refuses to build without a key unless MOCK_AI is on, rather than falling back to ambient credentials', withEnv(
        { MOCK_AI: 'false', GOOGLE_API_KEY: 'ambient', GEMINI_API_KEY: 'ambient' },
        async () => {
            const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
            expect(() => new GeminiAdapter('')).toThrow(/BYOK API key is required/);
            expect(() => new GeminiAdapter(undefined)).toThrow(/BYOK API key is required/);
            expect(() => new GeminiAdapter('real-key')).not.toThrow();
        }
    ));

    it('createGeminiClient never falls back to ambient keys when none is passed', withEnv(
        { GOOGLE_API_KEY: 'ambient', GEMINI_API_KEY: 'ambient' },
        async () => {
            const { createGeminiClient } = await import('../../src/services/providers/GeminiAdapter.js');
            expect(() => createGeminiClient(undefined)).toThrow(/BYOK API key is required/);
            expect(() => createGeminiClient('')).toThrow(/BYOK API key is required/);
            expect(() => createGeminiClient('user-key')).not.toThrow();
        }
    ));
});

describe('Gemini failures through the real SDK', () => {
    const fail = (status, error) => { respond = () => jsonResponse(status, { error: { code: status, ...error } }); };
    const attempt = async () => {
        const { GeminiAdapter } = await import('../../src/services/providers/GeminiAdapter.js');
        const adapter = new GeminiAdapter('k');
        const error = await adapter.generateContent({ prompt: 'p', maxOutputTokens: 5 }).catch((e) => e);
        return { adapter, error };
    };

    it('recognises a daily quota 429 as exhausted and a per-minute 429 as retryable', async () => {
        const { isExhaustedQuota } = await import('../../src/utils/quotaErrors.js');

        fail(429, { status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] });
        const daily = await attempt();
        expect(daily.adapter.classifyError(daily.error).isRateLimit).toBe(true);
        expect(isExhaustedQuota(daily.error)).toBe(true);

        fail(429, { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for metric: generate_content_requests, limit: 15', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] }] });
        const minute = await attempt();
        expect(isExhaustedQuota(minute.error)).toBe(false);
    });

    it('classifies 503 as a server error and a rejected key as an auth error the user can fix', async () => {
        const { sanitizeError } = await import('../../src/utils/errorSanitizer.js');

        fail(503, { status: 'UNAVAILABLE', message: 'The model is overloaded.' });
        const overload = await attempt();
        expect(overload.adapter.classifyError(overload.error).isServerError).toBe(true);
        expect(sanitizeError(overload.error, { providerHint: 'Gemini' })).toMatchObject({ statusCode: 503, retryable: true });

        fail(400, { status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' });
        const badKey = await attempt();
        expect(badKey.adapter.classifyError(badKey.error).isAuthError).toBe(true);
        expect(sanitizeError(badKey.error, { providerHint: 'Gemini' })).toMatchObject({ statusCode: 401, retryable: false });
    });
});
