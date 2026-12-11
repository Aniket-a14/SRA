import { ErrorCodes } from './errorCodes.js';

/**
 * Turns any error that might reach an HTTP response, SSE frame, or persisted
 * `Analysis.metadata` field into a message safe to show a user — informative
 * (names the provider when known) but never carrying raw SDK text, stack traces,
 * or structured provider error payloads (which can include doc links, internal
 * quota descriptors, or fragments of the request).
 *
 * Callers are still expected to log the raw `error` themselves; this function
 * only decides what crosses the trust boundary into user-visible text.
 *
 * @param {Error} error
 * @param {{ providerHint?: string, analysis?: boolean }} [context] - human-readable provider name
 *   (e.g. "Gemini") to use in the message when the caller has one in scope.
 * @returns {{ message: string, code: string, statusCode: number, retryable: boolean }}
 */
export function sanitizeError(error, context = {}) {
    const labels = { GEMINI: 'Gemini', GOOGLE: 'Gemini', OPENAI: 'OpenAI', CLAUDE: 'Claude', GROK: 'Grok', GROQ: 'Groq' };
    const providerHint = labels[context.providerHint?.toUpperCase()] || context.providerHint || 'The AI provider';

    const nextAction = context.analysis ? 'resume the analysis' : 'try again';

    if (!error) {
        return { message: 'An unexpected error occurred.', code: ErrorCodes.INTERNAL_ERROR, statusCode: 500, retryable: false };
    }

    // A daily/billing quota failure already carries a deliberately-crafted, safe
    // message (see quotaErrors.js) — never re-derive it.
    if (error.quotaExhausted === true) {
        return { message: error.message, code: ErrorCodes.AI_QUOTA_EXCEEDED, statusCode: 429, retryable: false };
    }

    // Our own errors marked `exposeToClient` (billing checkout 502/503) keep their code and
    // message even at 5xx: they never carry provider text, and API clients switch on the code.
    // Not http-errors' `expose`, which body-parser sets on every 4xx it throws.
    if (error.exposeToClient === true && typeof error.statusCode === 'number' && error.statusCode >= 400) {
        return {
            message: error.message,
            code: error.code || ErrorCodes.INTERNAL_ERROR,
            statusCode: error.statusCode,
            retryable: error.statusCode >= 500
        };
    }

    // Anything our own code threw with a statusCode < 500 is a deliberate,
    // client-actionable message (missing key, bad input, not found) — never raw
    // provider text at this point in the codebase.
    if (typeof error.statusCode === 'number' && error.statusCode < 500 && error.statusCode >= 400) {
        return {
            message: error.message,
            code: error.code || (error.statusCode === 401 ? ErrorCodes.UNAUTHORIZED
                : error.statusCode === 403 ? ErrorCodes.FORBIDDEN
                    : error.statusCode === 404 ? ErrorCodes.PROJECT_NOT_FOUND
                        : ErrorCodes.VALIDATION_FAILED),
            statusCode: error.statusCode,
            retryable: false
        };
    }

    const causes = [];
    for (let cause = error; cause && causes.length < 5; cause = cause.cause) causes.push(cause);
    const haystack = causes.map(cause =>
        [cause.message, cause.code, cause.error?.code, cause.error?.type,
            ...(Array.isArray(cause.errorDetails) ? cause.errorDetails.map(detail => detail?.reason) : [])].join(' ')
    ).join(' ');
    // SDK status/code is authoritative. Only look for textual clues without one.
    const recognized = new Set([401, 403, 404, 408, 413, 429, 500, 502, 503, 504, 529]);
    const codes = new Map([
        ['API_KEY_INVALID', 401], ['authentication_error', 401], ['invalid_api_key', 401],
        ['model_not_found', 404], ['RESOURCE_EXHAUSTED', 429], ['DEADLINE_EXCEEDED', 504],
        ['UNAVAILABLE', 503], ['overloaded_error', 503]
    ]);
    const status = causes.map(cause => {
        const httpStatus = Number(cause.status ?? cause.statusCode);
        if (recognized.has(httpStatus)) return httpStatus;
        const hints = [cause.code, cause.error?.code, cause.error?.type,
            ...(Array.isArray(cause.errorDetails) ? cause.errorDetails.map(detail => detail?.reason) : [])];
        return hints.map(code => codes.get(code)).find(Boolean);
    }).find(Boolean) ?? causes.map(cause => Number(cause.message?.match(/\[(\d{3})(?:\s|\])/)?.[1]))
        .find(code => recognized.has(code));
    const is = (statuses, matchesMessage) => status ? statuses.includes(status) : matchesMessage;
    const issue = (message, code, statusCode, retryable = false) => ({ message, code, statusCode, retryable });

    if (causes.some(cause => cause.truncated)) {
        return issue(`${providerHint} reached its output limit. Pick a different model and ${nextAction}.`, ErrorCodes.AI_VALIDATION_ERROR, 502);
    }
    if (/SAFETY|blocked due to|no candidates/i.test(haystack) && /GoogleGenerativeAI|response.text/i.test(haystack)
        || /Gemini (?:blocked the prompt|stopped without a usable response|returned no text)/i.test(haystack)) {
        return issue(`${providerHint} did not return a document section. Pick a different model and ${nextAction}.`, ErrorCodes.AI_VALIDATION_ERROR, 502);
    }
    if (/AI_STRUCTURED_OUTPUT_INVALID|failed to parse JSON output/i.test(haystack)) {
        return issue(`${providerHint} returned an invalid document section. Pick a different model and ${nextAction}.`, ErrorCodes.AI_VALIDATION_ERROR, 502);
    }
    if (is([408, 504], /AI Request Timeout|ETIMEDOUT|DEADLINE_EXCEEDED/i.test(haystack))) {
        return issue(`${providerHint} took too long to respond. Choose a faster model or ${nextAction}.`, ErrorCodes.GATEWAY_TIMEOUT, 504, true);
    }
    if (is([401, 403], /\b401\b|\b403\b|invalid[_ ]api[_ ]key|api[_ ]key[_ ](?:not[_ ]valid|invalid)|API_KEY_INVALID|authentication_error|unauthorized/i.test(haystack))) {
        return issue(`The ${providerHint} API key on this account was rejected. Update it in Settings, then ${nextAction}.`, ErrorCodes.UNAUTHORIZED, 401);
    }
    if (is([404], /model_not_found/i.test(haystack) ||
        (/\bmodel\b/i.test(haystack) && /not found|not supported for generateContent/i.test(haystack)))) {
        return issue(`The selected ${providerHint} model is unavailable for generation. Pick a different model and ${nextAction}.`, ErrorCodes.AI_PROCESSING_ERROR, 404);
    }
    if (is([413], /request too large|payload too large|tokens per minute|tpm/i.test(haystack) && /\b413\b|request too large|limit \d+/i.test(haystack))) {
        return issue(`The request exceeds ${providerHint}'s token-per-minute limit for this model. Choose a model with a higher limit or shorten the input, then ${nextAction}.`, ErrorCodes.AI_VALIDATION_ERROR, 413);
    }
    if (is([429], /\b429\b|quota|rate limit|RESOURCE_EXHAUSTED/i.test(haystack))) {
        return issue(`${providerHint} is rate-limiting requests. Wait briefly and ${nextAction}, or choose another model.`, ErrorCodes.RATE_LIMIT_EXCEEDED, 429, true);
    }
    if (is([500, 502, 503, 529], /fetch failed|ECONNREFUSED|ENOTFOUND|network|\b503\b|service unavailable|overloaded|\bUNAVAILABLE\b|high demand/i.test(haystack))) {
        return issue(`${providerHint} is temporarily unavailable. Wait briefly and ${nextAction}, or choose another model.`, ErrorCodes.SERVICE_UNAVAILABLE, 503, true);
    }

    return issue(context.analysis
        ? 'Analysis stopped unexpectedly. Resume the analysis to try again.'
        : 'An unexpected error occurred while generating this content. Please try again.', ErrorCodes.AI_PROCESSING_ERROR, 500);
}
