import { GoogleGenerativeAI } from '@google/generative-ai';
import { genAI } from '../../config/gemini.js';
import { getDefaultModel } from '../../config/models.js';
import { assertNotTruncated } from '../../utils/truncationError.js';
import { isTransientProviderError } from './errorClassifier.js';

/** Resolved from GEMINI_MODEL_NAME at call time — no model id is hardcoded here. */
const DEFAULT_MODEL = () => getDefaultModel('GEMINI');

export class GeminiAdapter {
    // Every Gemini call the platform makes on a user's behalf runs on that user's own
    // key (BYOK) — generation, validation, auto-fix, alignment, refinement, diagram
    // repair, graph extraction. The platform's GEMINI_API_KEY funds embeddings only,
    // because the pgvector columns are one shared embedding space that cannot be
    // per-user. The `genAI` fallback below is therefore reached only by the MOCK_AI
    // path, which never actually calls out.
    constructor(apiKey = null) {
        this.client = apiKey ? new GoogleGenerativeAI(apiKey) : genAI;
        /**
         * Always null for Gemini, and deliberately present anyway so every adapter has the
         * same surface. Gemini sends no rate-limit headers and offers no usage endpoint — its
         * 429 points at the AI Studio dashboard — so the only figure available is the one
         * modelQuotaService counts, which is why Gemini rows are recorded as COUNTED.
         */
        this.lastRateLimit = null;
        this.lastUsage = null;
    }

    async generateContent({ prompt, systemInstruction, temperature, maxOutputTokens, jsonMode, responseSchema, modelName, signal, attachments }) {
        const model = this.client.getGenerativeModel({
            model: modelName || DEFAULT_MODEL(),
            ...(systemInstruction && { systemInstruction }),
            generationConfig: {
                temperature,
                maxOutputTokens,
                responseMimeType: jsonMode ? 'application/json' : 'text/plain',
                ...(responseSchema && { responseSchema })
            }
        });
        const input = Array.isArray(attachments) && attachments.length > 0
            ? [
                prompt,
                ...attachments.map((att) => ({ inlineData: { mimeType: att.mimeType, data: att.base64 } }))
            ]
            : prompt;
        const result = await model.generateContent(input, { signal });
        const meta = result.response?.usageMetadata;
        this.lastUsage = meta
            ? {
                inputTokens: meta.promptTokenCount || 0,
                outputTokens: meta.candidatesTokenCount || 0,
                cachedTokens: meta.cachedContentTokenCount || 0,
                usageSource: 'PROVIDER'
            }
            : null;

        // `text()` happily returns the partial payload when generation stopped at the
        // token ceiling, which is how a cut-off SRS section used to reach the JSON
        // repair pipeline and get "fixed" into a valid but shorter document.
        assertNotTruncated(result.response?.candidates?.[0]?.finishReason, {
            provider: 'Gemini',
            modelName: modelName || DEFAULT_MODEL(),
            maxOutputTokens
        });

        return result.response.text();
    }

    /** Token stream: plain text for chat replies, JSON for the live SRS drafting view. */
    async *generateContentStream({ prompt, systemInstruction, temperature, maxOutputTokens, jsonMode, responseSchema, modelName, signal }) {
        const model = this.client.getGenerativeModel({
            model: modelName || DEFAULT_MODEL(),
            ...(systemInstruction && { systemInstruction }),
            generationConfig: {
                temperature,
                maxOutputTokens,
                responseMimeType: jsonMode ? 'application/json' : 'text/plain',
                ...(responseSchema && { responseSchema })
            }
        });
        this.lastUsage = null;
        const { stream, response } = await model.generateContentStream(prompt, { signal });
        // The SDK aggregates a second branch in parallel. If the stream throws
        // or is cancelled, that branch still needs a rejection handler.
        void response.catch(() => {});
        for await (const chunk of stream) {
            if (chunk?.usageMetadata) {
                const meta = chunk.usageMetadata;
                this.lastUsage = {
                    inputTokens: meta.promptTokenCount || 0,
                    outputTokens: meta.candidatesTokenCount || 0,
                    cachedTokens: meta.cachedContentTokenCount || 0,
                    usageSource: 'PROVIDER'
                };
            }
            const text = chunk.text();
            if (text) yield text;
        }

        const finished = await response.catch(() => null);
        if (finished?.usageMetadata) {
            const meta = finished.usageMetadata;
            this.lastUsage = {
                inputTokens: meta.promptTokenCount || 0,
                outputTokens: meta.candidatesTokenCount || 0,
                cachedTokens: meta.cachedContentTokenCount || 0,
                usageSource: 'PROVIDER'
            };
        }

        // JSON only: a truncated payload would be "repaired" into a valid but shorter document,
        // whereas a chat reply that runs long is just a long reply.
        if (jsonMode && finished) {
            assertNotTruncated(finished?.candidates?.[0]?.finishReason, {
                provider: 'Gemini',
                modelName: modelName || DEFAULT_MODEL(),
                maxOutputTokens
            });
        }
    }

    async countTokens(text, modelName, signal) {
        const model = this.client.getGenerativeModel({ model: modelName || DEFAULT_MODEL() });
        const { totalTokens } = await model.countTokens(text, { signal });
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
