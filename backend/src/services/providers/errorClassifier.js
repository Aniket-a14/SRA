const TRANSIENT_ERROR_CODES = new Set([
    'ECONNRESET',
    'ETIMEDOUT',
    'EAI_AGAIN',
    'ECONNREFUSED',
    'EPIPE',
    'ENOTFOUND',
    'ENETUNREACH',
    'UND_ERR_SOCKET',
    'UND_ERR_CONNECT_TIMEOUT',
    'UND_ERR_HEADERS_TIMEOUT',
    'UND_ERR_BODY_TIMEOUT',
    'UND_ERR_CLOSED'
]);

const TRANSIENT_MESSAGE_SNIPPETS = [
    'failed to parse stream',
    // @google/genai: a stream body that ends mid-frame, an unparseable frame, or an empty body,
    // and the Gemini adapter's own refusal of a JSON stream that never reported a finish reason.
    'incomplete json segment',
    'exception parsing stream chunk',
    'response body is empty',
    'stream ended without a finish reason',
    'error parsing json response',
    'error reading from the stream',
    'fetch failed',
    'socket hang up',
    'other side closed',
    'premature close'
];

/**
 * Identifies transient SSE stream interruptions and socket/transport drops thrown
 * without an HTTP status code by provider SDKs (for example `@google/genai`
 * throwing `Incomplete JSON segment` when an SSE body truncates mid-frame).
 *
 * Excludes intentional `AbortError` signals so caller timeouts and lease cancellations
 * follow their own deadline/lease path.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isTransientProviderError(error) {
    if (!error || typeof error !== 'object') return false;
    if (error.name === 'AbortError' || error.name === 'GoogleGenerativeAIAbortError') {
        return false;
    }

    const code = error.code || error.cause?.code;
    if (typeof code === 'string' && TRANSIENT_ERROR_CODES.has(code)) {
        return true;
    }

    const message = typeof error.message === 'string' ? error.message.toLowerCase() : '';
    if (!message) return false;
    if (message === 'terminated' || message.includes('stream terminated')) {
        return true;
    }

    return TRANSIENT_MESSAGE_SNIPPETS.some((snippet) => message.includes(snippet));
}
