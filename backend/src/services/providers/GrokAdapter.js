import OpenAI from 'openai';
import { getDefaultModel } from '../../config/models.js';
import { assertNotTruncated } from '../../utils/truncationError.js';
import { parseRateLimitHeaders } from '../../utils/rateLimitHeaders.js';

/** No platform default — Grok is BYOK-only, so `modelName` must always come from the caller. */
const DEFAULT_MODEL = () => getDefaultModel('GROK');
const XAI_BASE_URL = 'https://api.x.ai/v1';

// xAI exposes an OpenAI-compatible Chat Completions endpoint, so this reuses
// the already-installed `openai` SDK pointed at their base URL instead of
// pulling in a separate xAI client dependency.
export class GrokAdapter {
    constructor(apiKey) {
        if (!apiKey) {
            throw new Error('Grok API key is required — add one in Settings before selecting Grok as the provider.');
        }
        this.client = new OpenAI({ apiKey, baseURL: XAI_BASE_URL });
        /** Rate-limit figures from the last response; null when xAI sends none. */
        this.lastRateLimit = null;
    }

    async generateContent({ prompt, systemInstruction, temperature, maxOutputTokens, jsonMode, modelName, signal }) {
        const { data: completion, response } = await this.client.chat.completions.create({
            model: modelName || DEFAULT_MODEL(),
            messages: [
                ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
                { role: 'user', content: prompt }
            ],
            temperature,
            max_tokens: maxOutputTokens,
            response_format: jsonMode ? { type: 'json_object' } : undefined
        }, signal ? { signal } : undefined).withResponse();

        this.lastRateLimit = parseRateLimitHeaders(response?.headers);

        assertNotTruncated(completion.choices[0]?.finish_reason, {
            provider: 'Grok',
            modelName: modelName || DEFAULT_MODEL(),
            maxOutputTokens
        });

        return completion.choices[0].message.content;
    }

    /** Token stream: plain text for chat replies, JSON for the live SRS drafting view. */
    async *generateContentStream({ prompt, systemInstruction, temperature, maxOutputTokens, jsonMode, modelName, signal }) {
        // See the note in OpenAIAdapter.generateContentStream.
        this.lastRateLimit = null;
        const { data: stream, response } = await this.client.chat.completions.create({
            model: modelName || DEFAULT_MODEL(),
            messages: [
                ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
                { role: 'user', content: prompt }
            ],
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
                provider: 'Grok',
                modelName: modelName || DEFAULT_MODEL(),
                maxOutputTokens
            });
        }
    }

    async countTokens(text) {
        return Math.ceil((text?.length || 0) / 4);
    }

    classifyError(error) {
        const status = error.status;
        return {
            isRateLimit: status === 429,
            isServerError: status >= 500 && status < 600,
            isAuthError: status === 401 || status === 403
        };
    }
}
