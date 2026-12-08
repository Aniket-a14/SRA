import OpenAI from 'openai';
import { assertNotTruncated } from '../../utils/truncationError.js';
import { parseRateLimitHeaders } from '../../utils/rateLimitHeaders.js';
import { isTransientProviderError } from './errorClassifier.js';

/**
 * Shared Chat Completions adapter for OpenAI-compatible providers (OpenAI, xAI Grok, Groq).
 *
 * Centralizes `response_format: { type: 'json_object' }` enforcement (OpenAI/Groq reject
 * json_object calls with 400 unless "json" appears in `messages`), streaming completion
 * assembly, truncation guards, rate-limit header capture, and HTTP status classification.
 */
/** Convert Gemini SchemaType descriptor into standard OpenAI JSON Schema. */
function toStandardJsonSchema(schema) {
    if (!schema || typeof schema !== 'object') return {};
    const type = typeof schema.type === 'string' ? schema.type.toLowerCase() : undefined;
    const out = {};
    if (type) out.type = type;
    if (schema.description) out.description = schema.description;
    if (Array.isArray(schema.enum)) out.enum = schema.enum;
    if (type === 'array' && schema.items) {
        out.items = toStandardJsonSchema(schema.items);
    }
    if (type === 'object' && schema.properties) {
        out.properties = Object.fromEntries(
            Object.entries(schema.properties).map(([k, v]) => [k, toStandardJsonSchema(v)])
        );
        if (Array.isArray(schema.required)) out.required = schema.required;
    }
    return out;
}

export class OpenAICompatibleAdapter {
    /**
     * @param {object} config
     * @param {string} config.apiKey - user-supplied provider API key
     * @param {string} [config.baseURL] - custom OpenAI-compatible base URL (omit for OpenAI)
     * @param {string} config.providerLabel - human-readable label for truncation/error messages
     * @param {() => string} config.defaultModel - lazy resolver for fallback model name
     * @param {string} config.missingKeyMessage - error message when apiKey is empty
     * @param {boolean} [config.supportsJsonSchema] - whether provider accepts OpenAI `json_schema` response_format
     */
    constructor({ apiKey, baseURL, providerLabel, defaultModel, missingKeyMessage, supportsJsonSchema = false }) {
        if (!apiKey) {
            throw new Error(missingKeyMessage);
        }
        this.client = new OpenAI(baseURL ? { apiKey, baseURL } : { apiKey });
        this.isCustomBaseUrl = Boolean(baseURL);
        this.providerLabel = providerLabel;
        this.defaultModel = defaultModel;
        this.supportsJsonSchema = supportsJsonSchema;
        /**
         * Rate-limit figures from the last response, for modelQuotaService to record.
         * Exposed as a property rather than folded into the return value because every caller
         * expects `generateContent` to resolve to the completion text; a fresh adapter is
         * constructed per call (see providers/index.js getAdapter), so there is no request
         * interleaving to worry about.
         */
        this.lastRateLimit = null;
        this.lastUsage = null;
    }

    _buildMessages({ prompt, systemInstruction, jsonMode, attachments }) {
        // OpenAI and Groq reject `response_format: { type: 'json_object' }` with HTTP 400
        // unless the word "json" appears in the messages array. Injecting a short closing
        // instruction only when absent keeps prompts that already specify JSON untouched.
        const hasJsonMention = /\bjson\b/i.test(`${systemInstruction || ''}\n${prompt || ''}`);
        const userText = jsonMode && !hasJsonMention
            ? `${prompt}\n\nRespond with valid JSON.`
            : prompt;

        const userContent = Array.isArray(attachments) && attachments.length > 0
            ? [
                { type: 'text', text: userText },
                ...attachments.map((att) => ({
                    type: 'image_url',
                    image_url: { url: `data:${att.mimeType};base64,${att.base64}` }
                }))
            ]
            : userText;

        return [
            ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
            { role: 'user', content: userContent }
        ];
    }

    _buildResponseFormat(jsonMode, responseSchema) {
        if (!jsonMode) return undefined;
        if (this.supportsJsonSchema && responseSchema && typeof responseSchema === 'object') {
            return {
                type: 'json_schema',
                json_schema: {
                    name: 'sra_structured_output',
                    strict: false,
                    schema: toStandardJsonSchema(responseSchema)
                }
            };
        }
        return { type: 'json_object' };
    }

    _buildCompletionParams({ resolvedModel, messages, temperature, maxOutputTokens, jsonMode, responseSchema, stream = false }) {
        // OpenAI o-series (o1/o3/o4) and gpt-5+ models (including dotted variants like gpt-5.4-mini)
        // reject legacy `max_tokens` and non-default `temperature` values with HTTP 400; use `max_completion_tokens`.
        const isOpenAiReasoningModel = !this.isCustomBaseUrl && /^(?:o\d|gpt-[5-9])(?:[-.]|$)/i.test(String(resolvedModel || ''));
        return {
            model: resolvedModel,
            messages,
            ...(isOpenAiReasoningModel
                ? (maxOutputTokens ? { max_completion_tokens: maxOutputTokens } : {})
                : {
                    ...(temperature !== undefined ? { temperature } : {}),
                    ...(maxOutputTokens ? { max_tokens: maxOutputTokens } : {})
                }),
            response_format: this._buildResponseFormat(jsonMode, responseSchema),
            ...(stream ? { stream: true } : {})
        };
    }

    async generateContent({ prompt, systemInstruction, temperature, maxOutputTokens, jsonMode, responseSchema, modelName, signal, attachments }) {
        const resolvedModel = modelName || this.defaultModel();
        const { data: completion, response } = await this.client.chat.completions.create(
            this._buildCompletionParams({
                resolvedModel,
                messages: this._buildMessages({ prompt, systemInstruction, jsonMode, attachments }),
                temperature,
                maxOutputTokens,
                jsonMode,
                responseSchema
            }),
            signal ? { signal } : undefined
        ).withResponse();

        this.lastRateLimit = parseRateLimitHeaders(response?.headers);
        this.lastUsage = completion?.usage
            ? {
                inputTokens: completion.usage.prompt_tokens || 0,
                outputTokens: completion.usage.completion_tokens || 0,
                cachedTokens: completion.usage.prompt_tokens_details?.cached_tokens || 0,
                usageSource: 'PROVIDER'
            }
            : null;

        assertNotTruncated(completion.choices?.[0]?.finish_reason, {
            provider: this.providerLabel,
            modelName: resolvedModel,
            maxOutputTokens
        });

        return completion.choices?.[0]?.message?.content ?? '';
    }

    /** Token stream: plain text for chat replies, JSON for the live SRS drafting view. */
    async *generateContentStream({ prompt, systemInstruction, temperature, maxOutputTokens, jsonMode, responseSchema, modelName, signal }) {
        const resolvedModel = modelName || this.defaultModel();
        // withResponse() so a streamed call still records rate-limit headers for the quota service.
        this.lastRateLimit = null;
        const { data: stream, response } = await this.client.chat.completions.create(
            this._buildCompletionParams({
                resolvedModel,
                messages: this._buildMessages({ prompt, systemInstruction, jsonMode }),
                temperature,
                maxOutputTokens,
                jsonMode,
                responseSchema,
                stream: true
            }),
            signal ? { signal } : undefined
        ).withResponse();

        this.lastRateLimit = parseRateLimitHeaders(response?.headers);
        this.lastUsage = null;

        let finishReason = null;
        let streamedChars = 0;
        for await (const chunk of stream) {
            if (chunk?.usage) {
                this.lastUsage = {
                    inputTokens: chunk.usage.prompt_tokens || 0,
                    outputTokens: chunk.usage.completion_tokens || 0,
                    cachedTokens: chunk.usage.prompt_tokens_details?.cached_tokens || 0,
                    usageSource: 'PROVIDER'
                };
            }
            const choice = chunk.choices?.[0];
            if (choice?.finish_reason) finishReason = choice.finish_reason;
            const delta = choice?.delta?.content;
            if (delta) {
                streamedChars += delta.length;
                yield delta;
            }
        }
        if (!this.lastUsage && streamedChars > 0) {
            this.lastUsage = {
                inputTokens: Math.ceil((prompt?.length || 0) / 4),
                outputTokens: Math.ceil(streamedChars / 4),
                cachedTokens: 0,
                usageSource: 'ESTIMATED'
            };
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
            isServerError: (status >= 500 && status < 600) || isTransientProviderError(error),
            isAuthError: status === 401 || status === 403,
            isPayloadTooLarge: status === 413
        };
    }
}
