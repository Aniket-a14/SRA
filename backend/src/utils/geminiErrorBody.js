/**
 * @google/genai's `ApiError` carries the raw response body as its `message`
 * (`{"error":{"code":429,"message":"...","status":"RESOURCE_EXHAUSTED","details":[...]}}`)
 * and exposes only `status`. The retired SDK put the human sentence in the message and the
 * `google.rpc` blocks (QuotaFailure, RetryInfo) on `errorDetails`, so every reader that
 * wanted the limit, the retry delay or a readable sentence has to go through the body now.
 *
 * @param {Error} error
 * @returns {{code?: number, message?: string, status?: string, details?: object[]}|null}
 *   the parsed `error` object, or null when the message is not a Google error body
 */
export function geminiErrorBody(error) {
    const raw = error?.message;
    if (typeof raw !== 'string' || raw.charCodeAt(0) !== 123 /* { */) return null;
    try {
        const body = JSON.parse(raw)?.error;
        return body && typeof body === 'object' ? body : null;
    } catch {
        return null;
    }
}
