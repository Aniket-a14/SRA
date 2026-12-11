import { describe, it, expect } from '@jest/globals';
import { isTransientProviderError } from '../../src/services/providers/errorClassifier.js';
import { GeminiAdapter } from '../../src/services/providers/GeminiAdapter.js';
import { ClaudeAdapter } from '../../src/services/providers/ClaudeAdapter.js';
import { GroqAdapter } from '../../src/services/providers/GroqAdapter.js';

describe('isTransientProviderError & adapter classifyError', () => {
    it('flags GoogleGenerativeAI truncated stream errors without HTTP status codes', () => {
        const streamErr = new Error('[GoogleGenerativeAI Error]: Failed to parse stream');
        expect(isTransientProviderError(streamErr)).toBe(true);

        const gemini = new GeminiAdapter('AIza-test');
        expect(gemini.classifyError(streamErr).isServerError).toBe(true);
    });

    it.each([
        'Incomplete JSON segment at the end',
        'exception parsing stream chunk SyntaxError: Unexpected token in JSON',
        'Response body is empty',
        'Gemini stream ended without a finish reason; the JSON may be incomplete.',
    ])('flags the @google/genai truncated-stream error "%s" as transient, so the stage retries', (message) => {
        const err = new Error(message);
        expect(isTransientProviderError(err)).toBe(true);
        expect(new GeminiAdapter('AIza-test').classifyError(err).isServerError).toBe(true);
    });

    it('flags socket/network errors on Gemini, Claude, and OpenAI-compatible adapters', () => {
        const netErr = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
        const causeErr = new Error('fetch failed', { cause: { code: 'UND_ERR_SOCKET' } });
        const terminatedErr = new TypeError('terminated');

        for (const err of [netErr, causeErr, terminatedErr]) {
            expect(isTransientProviderError(err)).toBe(true);
            expect(new GeminiAdapter('AIza-test').classifyError(err).isServerError).toBe(true);
            expect(new ClaudeAdapter('sk-ant-test').classifyError(err).isServerError).toBe(true);
            expect(new GroqAdapter('gsk-test').classifyError(err).isServerError).toBe(true);
        }
    });

    it('does not flag intentional aborts or 4xx client/validation errors as server errors', () => {
        const abortErr = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
        const sdkAbort = Object.assign(new Error('Request aborted when reading from the stream'), { name: 'GoogleGenerativeAIAbortError' });
        const clientErr = Object.assign(new Error('Invalid schema'), { status: 400 });

        expect(isTransientProviderError(abortErr)).toBe(false);
        expect(isTransientProviderError(sdkAbort)).toBe(false);
        expect(isTransientProviderError(clientErr)).toBe(false);
        expect(new GeminiAdapter('AIza-test').classifyError(clientErr).isServerError).toBe(false);
    });
});
