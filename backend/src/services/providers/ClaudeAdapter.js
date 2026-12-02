import Anthropic from '@anthropic-ai/sdk';
import { getDefaultModel } from '../../config/models.js';
import { assertNotTruncated } from '../../utils/truncationError.js';
import { parseRateLimitHeaders } from '../../utils/rateLimitHeaders.js';
import { claudeRequestFields, assertNotRefused } from './claudeModelRules.js';
import { isTransientProviderError } from './errorClassifier.js';

/** No platform default — Claude is BYOK-only, so `modelName` must always come from the caller. */
const DEFAULT_MODEL = () => getDefaultModel('CLAUDE');

export class ClaudeAdapter {
    constructor(apiKey) {
        if (!apiKey) {
            throw new Error('Claude API key is required — add one in Settings before selecting Claude as the provider.');
        }
        this.client = new Anthropic({ apiKey });
        /** Rate-limit figures from the last response (anthropic-ratelimit-* headers). */
        this.lastRateLimit = null;
        this.lastUsage = null;
    }

    async generateContent({ prompt, systemInstruction, maxOutputTokens, jsonMode, modelName, signal, attachments }) {
        const model = modelName || DEFAULT_MODEL();
        const promptText = jsonMode
            ? `${prompt}\n\nRespond with valid JSON only — no markdown code fences, no commentary.`
            : prompt;
        const userContent = Array.isArray(attachments) && attachments.length > 0
            ? [
                ...attachments.map((att) => ({
                    type: 'image',
                    source: { type: 'base64', media_type: att.mimeType, data: att.base64 }
                })),
                { type: 'text', text: promptText }
            ]
            : promptText;
        const { data: message, response } = await this.client.messages.create({
            model,
            max_tokens: maxOutputTokens || 4096,
            // Thinking kept off (or as low as the model allows) so it does not compete with
            // the JSON payload for this fixed max_tokens budget. No temperature: API version
            // 2026-10-21 rejects sampling parameters on every model (claudeModelRules.js).
            ...claudeRequestFields(model),
            ...(systemInstruction && { system: systemInstruction }),
            messages: [
                {
                    role: 'user',
                    content: userContent
                }
            ]
        }, signal ? { signal } : undefined).withResponse();

        this.lastRateLimit = parseRateLimitHeaders(response?.headers);
        if (message?.usage) {
            const uncachedInput = Number(message.usage.input_tokens || 0);
            const cacheRead = Number(message.usage.cache_read_input_tokens || 0);
            const cacheWrite = Number(message.usage.cache_creation_input_tokens || 0);
            this.lastUsage = {
                // Normalize total input tokens (uncached + cache write + cache read) so cost
                // estimation treats cachedTokens cleanly as a subset of inputTokens.
                inputTokens: uncachedInput + cacheRead + cacheWrite,
                outputTokens: Number(message.usage.output_tokens || 0),
                cachedTokens: cacheRead,
                cacheWriteTokens: cacheWrite,
                usageSource: 'PROVIDER'
            };
        } else {
            this.lastUsage = null;
        }

        assertNotRefused(message, model);
        assertNotTruncated(message.stop_reason, {
            provider: 'Claude',
            modelName: modelName || DEFAULT_MODEL(),
            maxOutputTokens: maxOutputTokens || 4096
        });

        return message.content
            .filter(block => block.type === 'text')
            .map(block => block.text)
            .join('');
    }

    /** Token stream: plain text for chat replies, JSON for the live SRS drafting view. */
    async *generateContentStream({ prompt, systemInstruction, maxOutputTokens, jsonMode, modelName, signal }) {
        const model = modelName || DEFAULT_MODEL();
        const stream = this.client.messages.stream({
            model,
            max_tokens: maxOutputTokens || 4096,
            ...claudeRequestFields(model),
            ...(systemInstruction && { system: systemInstruction }),
            messages: [
                {
                    role: 'user',
                    content: jsonMode
                        ? `${prompt}\n\nRespond with valid JSON only — no markdown code fences, no commentary.`
                        : prompt
                }
            ]
        }, { signal });

        this.lastRateLimit = null;
        this.lastUsage = null;
        let streamUsage = null;

        for await (const event of stream) {
            if (event.type === 'message_start' && event.message?.usage) {
                streamUsage = { ...(event.message.usage || {}) };
            } else if (event.type === 'message_delta' && event.usage) {
                streamUsage = { ...(streamUsage || {}), ...event.usage };
            }
            if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
                yield event.delta.text;
            }
        }

        // Read after the loop — MessageStream.response is populated once connected.
        this.lastRateLimit = parseRateLimitHeaders(stream.response?.headers);
        if (streamUsage) {
            const uncachedInput = Number(streamUsage.input_tokens || 0);
            const cacheRead = Number(streamUsage.cache_read_input_tokens || 0);
            const cacheWrite = Number(streamUsage.cache_creation_input_tokens || 0);
            this.lastUsage = {
                inputTokens: uncachedInput + cacheRead + cacheWrite,
                outputTokens: Number(streamUsage.output_tokens || 0),
                cachedTokens: cacheRead,
                cacheWriteTokens: cacheWrite,
                usageSource: 'PROVIDER'
            };
        }

        // JSON only — see the note in GeminiAdapter.generateContentStream.
        if (jsonMode) {
            const finished = await stream.finalMessage();
            if (finished?.usage) {
                const uncachedInput = Number(finished.usage.input_tokens || 0);
                const cacheRead = Number(finished.usage.cache_read_input_tokens || 0);
                const cacheWrite = Number(finished.usage.cache_creation_input_tokens || 0);
                this.lastUsage = {
                    inputTokens: uncachedInput + cacheRead + cacheWrite,
                    outputTokens: Number(finished.usage.output_tokens || 0),
                    cachedTokens: cacheRead,
                    cacheWriteTokens: cacheWrite,
                    usageSource: 'PROVIDER'
                };
            }
            assertNotRefused(finished, model);
            assertNotTruncated(finished?.stop_reason, {
                provider: 'Claude',
                modelName: modelName || DEFAULT_MODEL(),
                maxOutputTokens: maxOutputTokens || 4096
            });
        }
    }

    async countTokens(text, modelName) {
        const result = await this.client.messages.countTokens({
            model: modelName || DEFAULT_MODEL(),
            messages: [{ role: 'user', content: text }]
        });
        return result.input_tokens;
    }

    classifyError(error) {
        const status = error.status;
        return {
            isRateLimit: status === 429,
            isServerError: (status >= 500 && status < 600) || isTransientProviderError(error),
            isAuthError: status === 401 || status === 403
        };
    }
}
