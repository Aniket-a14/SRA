import OpenAI from 'openai';
import { assertNotTruncated } from '../../utils/truncationError.js';
import { parseRateLimitHeaders } from '../../utils/rateLimitHeaders.js';

/**
 * Shared Chat Completions adapter for OpenAI-compatible providers (OpenAI, xAI Grok, Groq).
 *
 * Centralizes `response_format: { type: 'json_object' }` enforcement (OpenAI/Groq reject
 * json_object calls with 400 unless "json" appears in `messages`), streaming completion
 * assembly, truncation guards, rate-limit header capture, and HTTP status classification.
 */
export class OpenAICompatibleAdapter {
    /**
     * @param {object} config
     * @param {string} config.apiKey - user-supplied provider API key
     * @param {string} [config.baseURL] - custom OpenAI-compatible base URL (omit for OpenAI)
     * @param {string} config.providerLabel - human-readable label for truncation/error messages
     * @param {() => string} config.defaultModel - lazy resolver for fallback model name
     * @param {string} config.missingKeyMessage - error message when apiKey is empty
     */
    constructor({ apiKey, baseURL, providerLabel, defaultModel, missingKeyMessage }) {
        if (!apiKey) {
            throw new Error(missingKeyMessage);
        }
        this.client = new OpenAI(baseURL ? { apiKey, baseURL } : { apiKey });
        this.providerLabel = providerLabel;
        this.defaultModel = defaultModel;
        /**
         * Rate-limit figures from the last response, for modelQuotaService to record.
         * Exposed as a property rather than folded into the return value because every caller
         * expects `generateContent` to resolve to the completion text; a fresh adapter is
         * constructed per call (see providers/index.js getAdapter), so there is no request
         * interleaving to worry about.
         */
        this.lastRateLimit = null;
    }

    _buildMessages({ prompt, systemInstruction, jsonMode }) {
        // OpenAI and Groq reject `response_format: { type: 'json_object' }` with HTTP 400
        // unless the word "json" appears in the messages array. Injecting a short closing
        // instruction only when absent keeps prompts that already specify JSON untouched.
        const hasJsonMention = /\bjson\b/i.test(`${systemInstruction || ''}\n${prompt || ''}`);
        const userContent = jsonMode && !hasJsonMention
            ? `${prompt}\n\nRespond with valid JSON.`
            : prompt;

        return [
            ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
            { role: 'user', content: userContent }
        ];
    }

    async generateContent({ prompt, systemInstruction, temperature, maxOutputTokens, jsonMode, modelName, signal }) {
        const resolvedModel = modelName || this.defaultModel();
        const { data: completion, response } = await this.client.chat.completions.create({
            model: resolvedModel,
            messages: this._buildMessages({ prompt, systemInstruction, jsonMode }),
            temperature,
            max_tokens: maxOutputTokens,
            response_format: jsonMode ? { type: 'json_object' } : undefined
        }, signal ? { signal } : undefined).withResponse();

        this.lastRateLimit = parseRateLimitHeaders(response?.headers);

        assertNotTruncated(completion.choices?.[0]?.finish_reason, {
            provider: this.providerLabel,
            modelName: resolvedModel,
            maxOutputTokens
        });

        return completion.choices?.[0]?.message?.content ?? '';
    }

    /** Token stream: plain text for chat replies, JSON for the live SRS drafting view. */
    async *generateContentStream({ prompt, systemInstruction, temperature, maxOutputTokens, jsonMode, modelName, signal }) {
        const resolvedModel = modelName || this.defaultModel();
        // withResponse() so a streamed call still records rate-limit headers for the quota service.
        this.lastRateLimit = null;
        const { data: stream, response } = await this.client.chat.completions.create({
            model: resolvedModel,
            messages: this._buildMessages({ prompt, systemInstruction, jsonMode }),
            temperature,
            max_tokens: maxOutputTokens,
            response_format: jsonMode ? { type: 'json_object' } : undefined,
            stream: true
        }, signal ? { signal } : undefined).withResponse();

        this.lastRateLimit = parseRateLimitHeaders(response?.headers);

        let finishReason = null;
        for await (const chunk of stream) {
            const choice = chunk.choices?.[0];
            if (choice?.finish_reason) finishReason = choice.finish_reason;
            const delta = choice?.delta?.content;
            if (delta) yield delta;
        }

        // JSON only — see the note in GeminiAdapter.generateContentStream.
        if (jsonMode) {
            assertNotTruncated(finishReason, {
                provider: this.providerLabel,
                modelName: resolvedModel,
                maxOutputTokens
            });
        }
    }

    async countTokens(text) {
        // No first-class token-count endpoint on the Chat Completions API — use the
        // same length/4 heuristic ragService.js already uses elsewhere in this codebase.
        return Math.ceil((text?.length || 0) / 4);
    }

    classifyError(error) {
        const status = error?.status ?? error?.statusCode;
        return {
            isRateLimit: status === 429,
            isServerError: status >= 500 && status < 600,
            isAuthError: status === 401 || status === 403,
            isPayloadTooLarge: status === 413
        };
    }
}
