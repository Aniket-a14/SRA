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
    const labels = { GEMINI: 'Gemini', GOOGLE: 'Gemini', OPENAI: 'OpenAI', CLAUDE: 'Claude', GROK: 'Grok' };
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
    const hasStatus = (...statuses) => causes.some(cause =>
        statuses.includes(Number(cause.status)) || statuses.includes(Number(cause.statusCode)) ||
        statuses.includes(Number(cause.message?.match(/\[(\d{3})(?:\s|\])/)?.[1])));
    const issue = (message, code, statusCode, retryable = false) => ({ message, code, statusCode, retryable });

    if (causes.some(cause => cause.truncated)) {
        return issue(`${providerHint} reached its output limit. Pick a different model and ${nextAction}.`, ErrorCodes.AI_VALIDATION_ERROR, 502);
    }
    if (/SAFETY|blocked due to|no candidates/i.test(haystack) && /GoogleGenerativeAI|response.text/i.test(haystack)) {
        return issue(`${providerHint} did not return a document section. Pick a different model and ${nextAction}.`, ErrorCodes.AI_VALIDATION_ERROR, 502);
    }
    if (/AI_STRUCTURED_OUTPUT_INVALID|failed to parse JSON output/i.test(haystack)) {
        return issue(`${providerHint} returned an invalid document section. Pick a different model and ${nextAction}.`, ErrorCodes.AI_VALIDATION_ERROR, 502);
    }
    if (/AI Request Timeout|ETIMEDOUT|DEADLINE_EXCEEDED/i.test(haystack) || hasStatus(408, 504)) {
        return issue(`${providerHint} took too long to respond. Choose a faster model or ${nextAction}.`, ErrorCodes.GATEWAY_TIMEOUT, 504, true);
    }
    if (/\b401\b|\b403\b|invalid[_ ]api[_ ]key|API_KEY_INVALID|authentication_error|unauthorized/i.test(haystack) || hasStatus(401, 403)) {
        return issue(`The ${providerHint} API key on this account was rejected. Update it in Settings, then ${nextAction}.`, ErrorCodes.UNAUTHORIZED, 401);
    }
    if (hasStatus(404) || /model_not_found|model.+(?:not found|not supported for generateContent)/i.test(haystack)) {
        return issue(`The selected ${providerHint} model is unavailable for generation. Pick a different model and ${nextAction}.`, ErrorCodes.AI_PROCESSING_ERROR, 404);
    }
    if (/\b429\b|quota|rate limit|RESOURCE_EXHAUSTED/i.test(haystack) || hasStatus(429)) {
        return issue(`${providerHint} is rate-limiting requests. Wait briefly and ${nextAction}, or choose another model.`, ErrorCodes.RATE_LIMIT_EXCEEDED, 429, true);
    }
    if (/fetch failed|ECONNREFUSED|ENOTFOUND|network|\b503\b|service unavailable|overloaded|\bUNAVAILABLE\b|high demand/i.test(haystack) || hasStatus(500, 502, 503, 529)) {
        return issue(`${providerHint} is temporarily unavailable. Wait briefly and ${nextAction}, or choose another model.`, ErrorCodes.SERVICE_UNAVAILABLE, 503, true);
    }

    return issue(context.analysis
        ? 'Analysis stopped unexpectedly. Resume the analysis to try again.'
        : 'An unexpected error occurred while generating this content. Please try again.', ErrorCodes.AI_PROCESSING_ERROR, 500);
}
