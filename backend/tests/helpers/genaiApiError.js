import { ApiError } from '@google/genai';

/**
 * Builds the error @google/genai actually throws for a failed call: an `ApiError` whose
 * `message` is the raw JSON response body and whose only other field is a numeric `status`.
 * The retired SDK put the sentence in the message and the google.rpc blocks on `errorDetails`,
 * so fixtures written for it prove nothing about errors from this one.
 *
 * Wording copied from a live free-tier 429 (2026-07-26).
 */
export function genaiError(status, error = {}) {
    return new ApiError({ status, message: JSON.stringify({ error: { code: status, ...error } }) });
}

const QUOTA_SENTENCE =
    'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: ' +
    'https://ai.google.dev/gemini-api/docs/rate-limits. To monitor your current usage, head to: https://ai.dev/rate-limit. ' +
    '* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-3.5-flash ' +
    'Please retry in 54.090605005s.';

export const dailyQuota429 = () => genaiError(429, {
    status: 'RESOURCE_EXHAUSTED',
    message: QUOTA_SENTENCE,
    details: [
        { '@type': 'type.googleapis.com/google.rpc.Help', links: [{ description: 'Learn more', url: 'https://ai.google.dev/gemini-api/docs/rate-limits' }] },
        {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [{
                quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                quotaDimensions: { model: 'gemini-3.5-flash', location: 'global' },
                quotaValue: '20'
            }]
        },
        { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '54s' }
    ]
});

export const perMinuteQuota429 = () => genaiError(429, {
    status: 'RESOURCE_EXHAUSTED',
    message: 'Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_requests, limit: 15, model: gemini-3.5-flash Please retry in 12s.',
    details: [
        { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier', quotaValue: '15' }] },
        { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '12s' }
    ]
});
