import { withProviderDeadline, waitForProviderRetry } from '../utils/providerDeadline.js';
import logger from '../config/logger.js';
import { repairAndParseJSON } from '../utils/jsonRepair.js';
import { geminiSchemaToZod, summarizeZodIssues, formatCompactSchema } from '../utils/geminiSchemaToZod.js';
import { isExhaustedQuota, buildExhaustedQuotaError } from '../utils/quotaErrors.js';
import { parseQuotaFailure, isPerDayQuota, parseRetryAfterMs } from '../utils/rateLimitHeaders.js';
import { recordUsage, recordExhausted } from '../services/providers/modelQuotaService.js';
import { resolveOutputTokenLimits, clampOutputTokens, inferModelOutputCeiling } from '../utils/llmGenerationConfig.js';
import { getAdapter, DEFAULT_MODELS, normalizeProvider } from '../services/providers/index.js';
import { selectNextFallbackModel } from '../services/providers/modelFallbackService.js';
import { recordStreamMetrics } from '../utils/telemetry.js';
import { recordTokenUsage } from '../services/tokenUsageService.js';

// One MOCK_AI answer, defined once so the streamed replay and the returned object cannot drift.
const MOCK_JSON_RESPONSE = {
    projectTitle: "Mocked Project",
    scopeSummary: "This is a mocked scope summary for testing purposes.",
    features: [
        { name: "Mock Feature", description: "This is a mock description.", priority: "High" }
    ],
    userStories: [
        { role: "As a user", action: "I want to test", benefit: "the system works", acceptanceCriteria: ["Test 1", "Test 2"] }
    ],
    // Lead Developer / Architect specific fields
    systemArchitecture: { tier: "3-tier", components: ["Frontend", "Backend", "DB"] },
    introduction: { purpose: "Mocked purpose", scope: "Mocked scope" },
    overallDescription: {
        productPerspective: "Mocked perspective",
        productFunctions: ["Mocked core capability"]
    },
    systemFeatures: [
        {
            name: "Mock Feature",
            description: "This is a mocked feature specification.",
            functionalRequirements: ["FR-1: The system shall execute mocked operations within 200ms."]
        }
    ],
    nonFunctionalRequirements: {
        performance: ["Fast"],
        security: ["Secure"]
    },
    appendices: {
        analysisModels: {
            flowchartDiagram: {
                syntaxExplanation: "Mock workflow",
                code: "flowchart TD\n  A[Start] --> B[Complete]",
                caption: "Mock system workflow"
            },
            sequenceDiagram: {
                syntaxExplanation: "Mock interaction",
                code: "sequenceDiagram\n  User->>System: Request\n  System-->>User: Response",
                caption: "Mock user interaction"
            },
            entityRelationshipDiagram: {
                syntaxExplanation: "Mock data model",
                code: "erDiagram\n  USER ||--o{ PROJECT : owns",
                caption: "Mock data relationships"
            },
            dataFlowDiagram: {
                syntaxExplanation: "Multi-level Gane-Sarson DFD",
                caption: "Multi-Level Data Flow Diagram",
                levels: [
                    {
                        level: 0,
                        title: "Context Diagram (Level 0)",
                        nodes: [
                            { id: "EE1", type: "external_entity", label: "End User" },
                            { id: "P0", type: "process", label: "Mocked Project" }
                        ],
                        flows: [
                            { from: "EE1", to: "P0", label: "User Request" },
                            { from: "P0", to: "EE1", label: "System Response" }
                        ]
                    },
                    {
                        level: 1,
                        title: "System Process Decomposition (Level 1)",
                        nodes: [
                            { id: "EE1", type: "external_entity", label: "End User" },
                            { id: "P1", type: "process", label: "Process Request" },
                            { id: "D1", type: "data_store", label: "Primary DB" }
                        ],
                        flows: [
                            { from: "EE1", to: "P1", label: "User Request" },
                            { from: "P1", to: "D1", label: "Persist State" },
                            { from: "P1", to: "EE1", label: "System Response" }
                        ]
                    }
                ]
            }
        },
        tbdList: []
    },
    // Reviewer / Critic specific fields
    score: 85,
    status: "APPROVED",
    feedback: [],
    overallScore: 90,
    criticalIssues: [],
    suggestions: [],
    scores: {
        clarity: 90, completeness: 80, conciseness: 90, consistency: 80, correctness: 90, context: 80
    },
    // Eval Service (RAG) specific fields
    faithfulness: 90,
    contextPrecision: 80,
    answerRelevancy: 90,
    reasoning: "Mocked reasoning"
};

const MOCK_TEXT_RESPONSE = "This is a mocked text response.";

// Tracks live provider TPM windows in-process so sequential stages on low-TPM keys
// (e.g. Groq free tier 8,000 TPM) wait for the bucket reset instead of colliding with 413/429.
const recentTokenWindows = new Map();
export const _clearTokenWindowCache = () => recentTokenWindows.clear();

function assertExecutionLease(signal) {
    if (signal?.aborted) {
        throw Object.assign(new Error('Worker execution lease aborted'), { statusCode: 409, code: 'LEASE_ABORTED' });
    }
}

export class BaseAgent {
    /**
     * @param {string} name - agent display name, used only for logging
     * @param {object} [providerConfig]
     * @param {string} [providerConfig.provider] - GEMINI | OPENAI | CLAUDE | GROK | GROQ; defaults to GEMINI
     * @param {string} [providerConfig.modelName] - caller-selected model (or GEMINI_MODEL_NAME default for Gemini)
     * @param {string} [providerConfig.apiKey] - decrypted user/org BYOK key (required outside MOCK_AI)
     */
    constructor(name, providerConfig = {}) {
        this.name = name;
        const { provider, modelName, apiKey, inputTokenLimit, outputTokenLimit, userId, allowModelFallback, fallbackModels, onModelFallback } = providerConfig;
        // Whose key is being spent. Quota is tracked per user per model, so a run that
        // cannot say who it is for is simply not counted rather than counted against someone.
        this.userId = userId || null;
        this.analysisId = providerConfig.analysisId || null;
        this.projectId = providerConfig.projectId || null;
        this._providerContext = providerConfig && providerConfig._shared ? providerConfig : null;
        this._executionSignal = providerConfig?.signal || null;
        this.provider = normalizeProvider(provider);
        this._modelName = modelName || null;
        this._apiKey = apiKey;
        // Real ceilings for the selected model, captured during key discovery. Undefined
        // for older key records — every consumer falls back to the static budgets.
        this.inputTokenLimit = inputTokenLimit;
        this.outputTokenLimit = outputTokenLimit ?? inferModelOutputCeiling(this.provider, this._modelName);
        this.tokenLimits = resolveOutputTokenLimits(this.outputTokenLimit);
        // User-approved ordered fallback chain (see callLLM) — a call that keeps failing
        // against this provider switches to the next approved one instead of exhausting
        // its retry budget against a provider that predictably won't recover in time.
        this.allowModelFallback = allowModelFallback === true;
        this.fallbackModels = fallbackModels;
        this.onModelFallback = onModelFallback;
        this._adapter = null; // lazily constructed — see getAdapter() below, so a missing
        // non-Gemini key only throws when a real (non-mocked) LLM call is actually made
    }

    /** Sync active provider/model/key from the shared run context when a sibling agent failed over. */
    _syncFromProviderContext() {
        const ctx = this._providerContext;
        if (!ctx) return;
        if (ctx.signal && !this._executionSignal) {
            this._executionSignal = ctx.signal;
        }
        const nextProvider = normalizeProvider(ctx.provider);
        const nextModel = ctx.modelName || null;
        if (nextProvider !== this.provider || nextModel !== this._modelName || ctx.apiKey !== this._apiKey) {
            this.provider = nextProvider;
            this._modelName = nextModel;
            this._apiKey = ctx.apiKey;
            this.inputTokenLimit = ctx.inputTokenLimit;
            this.outputTokenLimit = ctx.outputTokenLimit ?? inferModelOutputCeiling(nextProvider, nextModel);
            this.tokenLimits = resolveOutputTokenLimits(this.outputTokenLimit);
            this._adapter = null;
        }
    }

    /**
     * Resolved lazily for the same reason the adapter is: model ids live in the environment
     * (config/models.js), and several services construct agents at module scope. Resolving in
     * the constructor would make merely importing them fail when a variable is unset — even
     * under MOCK_AI, where no model is ever used.
     */
    get modelName() {
        return this._modelName || DEFAULT_MODELS[this.provider];
    }

    set modelName(value) {
        this._modelName = value;
    }

    getAdapter() {
        if (!this._adapter) {
            this._adapter = getAdapter(this.provider, this._apiKey);
        }
        return this._adapter;
    }

    async callLLM(prompt, temperature = 0.7, jsonMode = true, responseSchema = null, retries = 3, initialDelay = 5000, options = {}) {
        assertExecutionLease(this._executionSignal || this._providerContext?.signal);

        // Mock check first: reading this.modelName resolves the env-backed default, which
        // mock runs neither have nor need.
        if (process.env.MOCK_AI === 'true') {
            logger.warn(`[${this.name}] MOCK MODE ACTIVE. Returning dummy response.`);
            await new Promise(resolve => setTimeout(resolve, 100));

            // Replay the canned answer as a stream, so MOCK_AI runs can exercise the live view.
            if (options.onStream) {
                const mockPayload = jsonMode ? JSON.stringify(MOCK_JSON_RESPONSE) : MOCK_TEXT_RESPONSE;
                for (let i = 0; i < mockPayload.length; i += 24) {
                    await new Promise(resolve => setTimeout(resolve, 15));
                    options.onStream({ type: 'delta', text: mockPayload.slice(i, i + 24) });
                }
            }

            // Cloned: agents mutate what they get back, and a shared object would leak edits.
            if (jsonMode) return structuredClone(MOCK_JSON_RESPONSE);
            return MOCK_TEXT_RESPONSE;
        }

        this._syncFromProviderContext();
        logger.debug({ msg: `[${this.name}] Calling LLM`, model: this.modelName });

        let attempt = 0;
        let delay = initialDelay;
        // Seeded with the starting provider/model so a fallback never re-offers the one
        // that just failed — refetched fresh each loop iteration below, since a fallback
        // mid-call swaps this.provider/this.modelName/this._apiKey in place.
        const attempted = [{ provider: this.provider, modelName: this.modelName }];

        // Gemini's `responseSchema` constrains ONLY Gemini generation — OpenAI/Claude/Grok
        // never see it. Reusing the same schema here validates every provider's output the
        // same way, after jsonRepair.js's best-effort syntactic repair. One corrective retry
        // (not counted against `retries`/`attempt`, which is for network-level failures) asks
        // the model to fix a shape mismatch before this call gives up entirely.
        const zodSchema = jsonMode && responseSchema ? geminiSchemaToZod(responseSchema) : null;
        let zodRetried = false;
        let correctionSuffix = '';
        const hasDeclaredOutputFormat = /<output_format>/i.test(prompt);

        while (true) {
            this._syncFromProviderContext();
            const execSignal = this._executionSignal;
            assertExecutionLease(execSignal);
            // Set when the timeout wins the race below, so an abandoned stream stops consuming.
            let streamAbandoned = false;
            const adapter = this.getAdapter();
            const callStartedAt = new Date();
            // Snapshot provider/model for this attempt so a concurrent fallback on a shared
            // agent instance (e.g. parallel feature workers) cannot relabel this call's ledger row.
            const callProvider = this.provider;
            const callModelName = this.modelName;

            // Inject compact schema guidance dynamically per iteration so both initial non-Gemini
            // calls AND mid-call fallbacks from Gemini receive the output contract cleanly.
            const effectivePrompt = (jsonMode && responseSchema && callProvider !== 'GEMINI' && !hasDeclaredOutputFormat)
                ? `${prompt}\n\n<output_format>\nReturn VALID JSON ONLY (no markdown wrappers). Match this exact schema (fields without ? are required):\n${formatCompactSchema(responseSchema)}\n</output_format>${correctionSuffix}`
                : `${prompt}${correctionSuffix}`;
            const inputChars = effectivePrompt.length + (options.systemInstruction?.length || 0);

            const windowKey = `${this.userId || 'anon'}:${callProvider}:${callModelName}`;
            const tokenWindow = recentTokenWindows.get(windowKey);
            if (tokenWindow && tokenWindow.tokenResetsAt > Date.now() && tokenWindow.tokensRemaining !== null) {
                // JSON-heavy prompts tokenize ~3.2 chars/token; pad +800 for minor variance + output headroom.
                const estimatedInputTokens = Math.ceil(inputChars / 3.2);
                if (estimatedInputTokens + 800 > tokenWindow.tokensRemaining) {
                    const waitMs = Math.min(65000, Math.max(1000, tokenWindow.tokenResetsAt - Date.now() + 500));
                    logger.info({
                        msg: `[${this.name}] Pacing request for provider token window`,
                        provider: callProvider,
                        model: callModelName,
                        estimatedInputTokens,
                        tokensRemaining: tokenWindow.tokensRemaining,
                        waitMs
                    });
                    await waitForProviderRetry(waitMs);
                }
            }

            assertExecutionLease(execSignal);
            try {
                const request = {
                    prompt: effectivePrompt,
                    modelName: callModelName,
                    systemInstruction: options.systemInstruction,
                    temperature,
                    // Clamped to the model's real ceiling: a budget above it is rejected by
                    // the provider, and a caller-supplied default sized for a larger model
                    // would otherwise truncate here.
                    maxOutputTokens: clampOutputTokens(
                        options.maxOutputTokens || this.tokenLimits.mediumJson,
                        this.outputTokenLimit
                    ),
                    jsonMode,
                    responseSchema
                };

                // A mode of callLLM, not a separate method: the retry/backoff/quota handling
                // around it is unchanged, so a rate limit mid-draft is still survivable.
                const consumeStream = async () => {
                    let full = '';
                    for await (const chunk of adapter.generateContentStream(request)) {
                        if (streamAbandoned) break;
                        full += chunk;
                        options.onStream({ type: 'delta', text: chunk });
                    }
                    return full;
                };

                const text = await withProviderDeadline(signal => {
                    request.signal = execSignal && typeof AbortSignal?.any === 'function'
                        ? AbortSignal.any([signal, execSignal])
                        : (execSignal || signal);
                    return options.onStream ? consumeStream() : adapter.generateContent(request);
                });

                // Observation of the call, never part of it — see modelQuotaService.
                void recordUsage({
                    userId: this.userId,
                    provider: callProvider,
                    modelName: callModelName,
                    rateLimit: adapter.lastRateLimit,
                    callStartedAt
                });
                if (process.env.MOCK_AI !== 'true') {
                    const fallbackEstimate = !adapter.lastUsage && typeof text === 'string'
                        ? {
                            inputTokens: Math.ceil(inputChars / 4),
                            outputTokens: Math.ceil(text.length / 4),
                            cachedTokens: 0,
                            usageSource: 'ESTIMATED'
                        }
                        : adapter.lastUsage;
                    void recordTokenUsage({
                        userId: this.userId,
                        projectId: options.projectId || this.projectId || null,
                        analysisId: options.analysisId || this.analysisId || null,
                        stage: options.stage || this.name,
                        provider: callProvider,
                        modelName: callModelName,
                        usage: fallbackEstimate,
                        latencyMs: Date.now() - callStartedAt,
                        status: 'SUCCESS'
                    });
                }

                if (adapter.lastRateLimit?.tokensRemaining !== null && adapter.lastRateLimit?.tokensRemaining !== undefined) {
                    // Streaming HTTP headers arrive at stream start before completion/reasoning tokens accrue,
                    // so shift resetAt outward in proportion to streamed completion size.
                    const streamOutputTokens = options.onStream && typeof text === 'string' ? Math.ceil(text.length / 3.2) : 0;
                    const adjustedRemaining = Math.max(0, adapter.lastRateLimit.tokensRemaining - streamOutputTokens);
                    const baseResetAt = adapter.lastRateLimit.tokenResetsAt?.getTime?.()
                        || adapter.lastRateLimit.resetsAt?.getTime?.()
                        || (Date.now() + 60000);
                    const tokensPerMs = (adapter.lastRateLimit.tokensLimit || 8000) / 60000;
                    const extraResetMs = streamOutputTokens > 0 ? Math.ceil((streamOutputTokens * 1.4) / tokensPerMs) : 0;
                    const resetAt = Math.min(Date.now() + 65000, baseResetAt + extraResetMs);
                    // Wait slightly past nominal sliding-window expiry (+2s margin on low-TPM buckets) so tail tokens decay cleanly.
                    recentTokenWindows.set(windowKey, {
                        tokensRemaining: adjustedRemaining,
                        tokenResetsAt: adjustedRemaining < 2000 ? resetAt + 2000 : resetAt
                    });
                }

                if (jsonMode) {
                    const parsed = this.parseJSON(text);
                    if (!zodSchema) return parsed;

                    const validation = zodSchema.safeParse(parsed);
                    if (validation.success) return validation.data;

                    const issues = summarizeZodIssues(validation.error);
                    if (!zodRetried) {
                        zodRetried = true;
                        logger.warn({ msg: `[${this.name}] Structured output failed schema validation — retrying once with a correction`, issues });
                        correctionSuffix = `\n\n--- OUTPUT CORRECTION REQUIRED ---\nYour previous JSON response did not match the required shape. Problems found:\n${issues}\n\nReturn ONLY the corrected JSON object, matching the required schema exactly. Do not include any commentary.`;
                        options.onStream?.({ type: 'reset' });
                        continue; // immediate retry — not a network failure, no backoff
                    }

                    // Malformed output the model couldn't self-correct must not reach
                    // persistence or a downstream stage as if it were valid — that's how a
                    // half-shaped Analysis.resultJson corrupts a project silently.
                    logger.error({ msg: `[${this.name}] Structured output still invalid after correction retry`, issues });
                    const structuredError = new Error(`${this.name} produced output that does not match the required schema after a correction attempt:\n${issues}`);
                    structuredError.statusCode = 502;
                    structuredError.code = 'AI_STRUCTURED_OUTPUT_INVALID';
                    throw structuredError;
                }
                return text;

            } catch (error) {
                streamAbandoned = true;
                // Already final — thrown by the validation block above after its own
                // correction retry. Not a network/provider failure, so none of the
                // classify/retry/fallback logic below applies; rethrow as-is rather than
                // letting it fall into the generic wrapped-Error path at the bottom, which
                // would strip its statusCode/code.
                if (error.code === 'AI_STRUCTURED_OUTPUT_INVALID') throw error;
                assertExecutionLease(execSignal);
                if (error.invocationDeadline) {
                    options.onStream?.({ type: 'reset' });
                    throw error;
                }

                const isTimeout = error.message === "AI Request Timeout";
                const { isRateLimit, isServerError, isAuthError, isPayloadTooLarge } = isTimeout ? {} : adapter.classifyError(error);

                // A per-day cap reads as a rate limit but never clears inside one run, so
                // retrying only spends the time budget the pipeline still needs. Fail now
                // and let the caller surface something the user can act on.
                // Provider SDKs do not agree on the HTTP status for exhausted credits: most
                // use 429, while some billing/credit responses use 402 or 400. The quota
                // classifier already distinguishes spent allowances from windowed limits,
                // so do not require the adapter to label every provider's status as 429.
                if (isExhaustedQuota(error)) {
                    logger.error({
                        msg: `[${this.name}] Daily quota exhausted — not retrying`,
                        provider: this.provider,
                        model: this.modelName
                    });
                    const { limit, retryAfterMs } = parseQuotaFailure(error);
                    void recordExhausted({
                        userId: this.userId,
                        provider: this.provider,
                        modelName: this.modelName,
                        limit,
                        retryAfterMs,
                        perDay: isPerDayQuota(error),
                        message: error.message
                    });
                    throw buildExhaustedQuotaError(error, this.modelName);
                }

                // Windowed rate limits back off against the same provider first — a per-minute
                // window clears in seconds. Timeouts wait until fallback check below when enabled,
                // so a stalled model switches to the approved fallback rather than burning another
                // full attempt budget on the same endpoint.
                if (isRateLimit && attempt < retries) {
                    const retryAfterMs = parseRetryAfterMs(error);
                    const jitter = delay * 0.2 * (Math.random() * 2 - 1);
                    const finalDelay = retryAfterMs !== null
                        ? retryAfterMs
                        : Math.max(1000, delay + jitter);

                    logger.warn({
                        msg: `[${this.name}] LLM Retry`,
                        reason: 'Rate Limit',
                        provider: this.provider,
                        attempt: attempt + 1,
                        retries,
                        nextRetryIn: Math.round(finalDelay)
                    });

                    // Drop what the abandoned attempt drew; the retry's tokens must not append to it.
                    options.onStream?.({ type: 'reset' });

                    await waitForProviderRetry(finalDelay);
                    delay *= 2;
                    attempt++;
                    continue;
                }

                // Overload/5xx, an auth error, or a rate limit whose same-provider retry
                // budget is spent: prefer the user's next approved model over hammering
                // (or, for auth, uselessly repeating a call against) the same provider —
                // an overloaded provider is unlikely to recover in the next few seconds,
                // and a rejected key never will.
                if ((isServerError || isAuthError || isRateLimit || isPayloadTooLarge || isTimeout) && this.allowModelFallback) {
                    const candidate = await selectNextFallbackModel(
                        this.userId,
                        { allowModelFallback: true, fallbackModels: this.fallbackModels, modelProvider: this.provider, modelName: this.modelName },
                        attempted
                    ).catch((lookupErr) => {
                        logger.warn({ msg: `[${this.name}] Fallback lookup failed`, error: lookupErr.message });
                        return null;
                    });

                    if (candidate) {
                        logger.warn({
                            msg: `[${this.name}] Falling back to next approved provider`,
                            from: `${this.provider}:${this.modelName}`,
                            to: `${candidate.provider}:${candidate.modelName}`,
                            reason: isServerError ? 'server_error' : isAuthError ? 'auth_error' : isPayloadTooLarge ? 'payload_too_large' : isTimeout ? 'timeout' : 'rate_limit'
                        });
                        attempted.push({ provider: candidate.provider, modelName: candidate.modelName });
                        const nextCeiling = candidate.outputTokenLimit ?? inferModelOutputCeiling(candidate.provider, candidate.modelName);
                        this.provider = candidate.provider;
                        this.modelName = candidate.modelName;
                        this._apiKey = candidate.apiKey;
                        this.inputTokenLimit = candidate.inputTokenLimit;
                        this.outputTokenLimit = nextCeiling;
                        this.tokenLimits = resolveOutputTokenLimits(nextCeiling);
                        this._adapter = null; // rebuilt by getAdapter() at the top of the next iteration
                        if (this._providerContext) {
                            this._providerContext.provider = candidate.provider;
                            this._providerContext.modelName = candidate.modelName;
                            this._providerContext.apiKey = candidate.apiKey;
                            this._providerContext.inputTokenLimit = candidate.inputTokenLimit;
                            this._providerContext.outputTokenLimit = nextCeiling;
                        }
                        try {
                            this.onModelFallback?.({ provider: candidate.provider, modelName: candidate.modelName, agent: this.name });
                        } catch (notificationError) {
                            logger.warn({ msg: 'Could not report model fallback', error: notificationError.message });
                        }
                        options.onStream?.({ type: 'reset' });
                        attempt = 0;
                        delay = initialDelay;
                        continue;
                    }
                }

                // Last resort for a server error or timeout when no fallback is configured/available —
                // preserves today's same-provider retry behavior for single-key users.
                if ((isServerError || isTimeout) && attempt < retries) {
                    const jitter = delay * 0.2 * (Math.random() * 2 - 1);
                    const finalDelay = Math.max(1000, delay + jitter);

                    logger.warn({
                        msg: `[${this.name}] LLM Retry`,
                        reason: isTimeout ? 'Timeout' : 'Server Error',
                        provider: this.provider,
                        attempt: attempt + 1,
                        retries,
                        nextRetryIn: Math.round(finalDelay)
                    });

                    options.onStream?.({ type: 'reset' });

                    await waitForProviderRetry(finalDelay);
                    delay *= 2;
                    attempt++;
                    continue;
                }

                const isFetchFailed = error.message?.includes("fetch failed");
                logger.error({ msg: `[${this.name}] LLM Call Failed`, provider: this.provider, error: error.message });
                if (isFetchFailed) {
                    logger.fatal(`[${this.name}] FATAL: Unable to reach ${this.provider} servers. Check network/proxy.`);
                }
                throw new Error(`${this.name} failed to generate content: ${error.message}`, { cause: error });
            }
        }
    }

    /**
     * Plain-text token stream — used by ChatAgent.chatStream for the conversational
     * reply half of a chat turn. Deliberately no retry/backoff here (unlike callLLM):
     * once tokens have started reaching the client, transparently retrying the whole
     * call isn't meaningful — a mid-stream failure just ends the stream with an error.
     */
    async *streamText(prompt, options = {}) {
        if (options.signal?.aborted) return;

        // Mock check before touching this.modelName — see callLLM.
        if (process.env.MOCK_AI === 'true') {
            const mockReply = options.mockText || 'This is a mocked streaming reply.';
            for (const word of mockReply.split(' ')) {
                if (options.signal?.aborted) break;
                await new Promise(resolve => setTimeout(resolve, 10));
                yield `${word} `;
            }
            return;
        }

        logger.debug({ msg: `[${this.name}] Streaming LLM`, model: this.modelName });

        const adapter = this.getAdapter();
        const startTime = Date.now();
        let ttftMs = null;
        let tokenCount = 0;

        try {
            for await (const chunk of adapter.generateContentStream({
                prompt,
                modelName: this.modelName,
                systemInstruction: options.systemInstruction,
                temperature: options.temperature,
                signal: options.signal,
                maxOutputTokens: clampOutputTokens(options.maxOutputTokens || this.tokenLimits.mediumJson, this.outputTokenLimit)
            })) {
                if (ttftMs === null) {
                    ttftMs = Date.now() - startTime;
                }
                tokenCount += Math.max(1, Math.ceil(chunk.length / 4));
                if (options.signal?.aborted) break;
                yield chunk;
            }

            const totalMs = Date.now() - startTime;
            recordStreamMetrics({
                provider: this.provider,
                modelName: this.modelName,
                ttftMs,
                totalMs,
                tokenCount
            });
        } catch (error) {
            logger.error({ msg: `[${this.name}] Streaming LLM Call Failed`, provider: this.provider, error: error.message });
            throw new Error(`${this.name} failed to stream content: ${error.message}`, { cause: error });
        }
    }

    async countTokens(text) {
        // MOCK_AI never talks to a provider. Without this the Gemini adapter fell back to the
        // platform client and sent a real countTokens request from the "mocked" test suite,
        // with whatever key backend/.env held. Same length/4 estimate the OpenAI adapter uses.
        if (process.env.MOCK_AI === 'true') {
            return Math.ceil((text?.length || 0) / 4);
        }
        try {
            return await withProviderDeadline(signal => this.getAdapter().countTokens(text, this.modelName, signal), 15000);
        } catch (error) {
            if (error.invocationDeadline) throw error;
            logger.error({ msg: `[${this.name}] countTokens failed`, error: error.message });
            return 0; // Fallback
        }
    }

    /**
     * Recover JSON from model output. The pipeline itself lives in utils/jsonRepair.js so
     * aiService.analyzeText runs the exact same stages — they used to diverge, and output
     * this method recovered from would hard-fail there.
     */
    parseJSON(text) {
        try {
            return repairAndParseJSON(text, { label: this.name });
        } catch (error) {
            throw new Error(`${this.name} failed to parse JSON output. ${error.message}`, { cause: error });
        }
    }
}
