import { GoogleGenAI } from '@google/genai';
import { getDefaultModel } from '../../config/models.js';
import { assertNotTruncated } from '../../utils/truncationError.js';
import { isTransientProviderError } from './errorClassifier.js';

/** Resolved from GEMINI_MODEL_NAME at call time — no model id is hardcoded here. */
const DEFAULT_MODEL = () => getDefaultModel('GEMINI');

const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com';

/**
 * Finish reasons that mean the model declined or was filtered. The retired SDK's `text()`
 * threw on a blocked prompt and on some of these; @google/genai's `.text` quietly returns
 * undefined, which would have reached the JSON repair step as an empty document.
 */
const BLOCKED_FINISH_REASONS = new Set(['SAFETY', 'RECITATION', 'LANGUAGE', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY']);

function assertNotBlocked(response) {
    const blockReason = response?.promptFeedback?.blockReason;
    // BLOCK_REASON_UNSPECIFIED is the proto default, not a block.
    if (blockReason && blockReason !== 'BLOCK_REASON_UNSPECIFIED') throw new Error(`Gemini blocked the prompt (${blockReason}).`);
    const finishReason = response?.candidates?.[0]?.finishReason;
    if (BLOCKED_FINISH_REASONS.has(finishReason)) throw new Error(`Gemini stopped without a usable response (${finishReason}).`);
}

/** Anything else that leaves no text (no candidates, no parts, OTHER, a stray tool call). */
function assertHasText(response) {
    const text = response.text;
    if (text) return text;
    const finishReason = response?.candidates?.[0]?.finishReason;
    throw new Error(`Gemini returned no text${finishReason ? ` (finishReason ${finishReason})` : ' (no candidates)'}.`);
}

function usageFrom(meta) {
    return meta
        ? {
            inputTokens: meta.promptTokenCount || 0,
            outputTokens: meta.candidatesTokenCount || 0,
            cachedTokens: meta.cachedContentTokenCount || 0,
            usageSource: 'PROVIDER'
        }
        : null;
}

/**
 * One client per key. Everything the SDK would otherwise read from the environment is
 * pinned: left alone it honours GOOGLE_GENAI_USE_VERTEXAI (switches every call to Vertex) and
 * GOOGLE_GEMINI_BASE_URL (would send a user's own key to whatever host that names). A missing
 * key is an error rather than a silent fallback to GOOGLE_API_KEY or Google application-default
 * credentials, which on a GCP host would bill the runtime's service account.
 */
export const createGeminiClient = (apiKey) => {
    if (!apiKey) throw new Error('Gemini BYOK API key is required — platform Gemini keys are disabled.');
    return new GoogleGenAI({
        apiKey,
        vertexai: false,
        httpOptions: { baseUrl: GEMINI_API_BASE_URL },
    });
};

export class GeminiAdapter {
    // Every Gemini call the platform makes runs on the caller's own BYOK key (there is no
    // platform GEMINI_API_KEY). When MOCK_AI === 'true', tests/CI may instantiate the
    // adapter without a key since mock responses bypass the SDK.
    constructor(apiKey = null) {
        if (!apiKey && process.env.MOCK_AI !== 'true') {
            throw new Error('Gemini BYOK API key is required — platform Gemini keys are disabled.');
        }
        this.client = apiKey ? createGeminiClient(apiKey) : {};
        /**
         * Always null for Gemini, and deliberately present anyway so every adapter has the
         * same surface. Gemini sends no rate-limit headers and offers no usage endpoint — its
         * 429 points at the AI Studio dashboard — so the only figure available is the one
         * modelQuotaService counts, which is why Gemini rows are recorded as COUNTED.
         */
        this.lastRateLimit = null;
        this.lastUsage = null;
    }

    #request({ prompt, systemInstruction, temperature, maxOutputTokens, jsonMode, responseSchema, modelName, signal, attachments }) {
        const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
        return {
            model: modelName || DEFAULT_MODEL(),
            contents: hasAttachments
                ? [{
                    role: 'user',
                    parts: [
                        { text: prompt },
                        ...attachments.map((att) => ({ inlineData: { mimeType: att.mimeType, data: att.base64 } }))
                    ]
                }]
                : prompt,
            config: {
                ...(systemInstruction && { systemInstruction }),
                temperature,
                maxOutputTokens,
                responseMimeType: jsonMode ? 'application/json' : 'text/plain',
                ...(responseSchema && { responseSchema }),
                ...(signal && { abortSignal: signal })
            }
        };
    }

    async generateContent(options) {
        const request = this.#request(options);
        const response = await this.client.models.generateContent(request);
        this.lastUsage = usageFrom(response.usageMetadata);
        assertNotBlocked(response);

        // `.text` happily returns the partial payload when generation stopped at the
        // token ceiling, which is how a cut-off SRS section used to reach the JSON
        // repair pipeline and get "fixed" into a valid but shorter document.
        assertNotTruncated(response.candidates?.[0]?.finishReason, {
            provider: 'Gemini',
            modelName: request.model,
            maxOutputTokens: options.maxOutputTokens
        });

        return assertHasText(response);
    }

    /** Token stream: plain text for chat replies, JSON for the live SRS drafting view. */
    async *generateContentStream(options) {
        const request = this.#request({ ...options, attachments: undefined });
        this.lastUsage = null;
        const stream = await this.client.models.generateContentStream(request);
        let finishReason;
        for await (const chunk of stream) {
            const usage = usageFrom(chunk?.usageMetadata);
            if (usage) this.lastUsage = usage;
            assertNotBlocked(chunk);
            finishReason = chunk.candidates?.[0]?.finishReason ?? finishReason;
            const text = chunk.text;
            if (text) yield text;
        }

        // JSON only: a truncated payload would be "repaired" into a valid but shorter document,
        // whereas a chat reply that runs long is just a long reply. A stream that ends cleanly
        // on a frame boundary without ever reporting a finish reason was cut off by the
        // connection, so it counts as truncated too.
        if (options.jsonMode) {
            if (!finishReason) {
                throw new Error('Gemini stream ended without a finish reason; the JSON may be incomplete.');
            }
            assertNotTruncated(finishReason, {
                provider: 'Gemini',
                modelName: request.model,
                maxOutputTokens: options.maxOutputTokens
            });
        }
    }

    async countTokens(text, modelName, signal) {
        const { totalTokens } = await this.client.models.countTokens({
            model: modelName || DEFAULT_MODEL(),
            contents: text,
            ...(signal && { config: { abortSignal: signal } })
        });
        return totalTokens;
    }

    classifyError(error) {
        const status = error.status || error.errorCode || (error.message?.match(/\[(\d{3})(?:\s|\])/) || [])[1];
        return {
            isRateLimit: status == 429 || error.message?.includes('429') || error.message?.includes('Quota exceeded'),
            isServerError: (status >= 500 && status < 600) || isTransientProviderError(error),
            isAuthError: status == 401 || status == 403 || error.message?.includes('API key')
        };
    }
}
