/**
 * True for the QStash worker routes, under any of their mount points
 * (/worker, /api/worker, /api/v1/worker). app.js uses it to keep the raw body for
 * signature checks, and the global API limiter uses it to leave worker traffic to
 * the worker's own limiter (see rateLimiters.js).
 */
export const isWorkerPath = (url = '') => /^\/(api\/(v1\/)?)?worker(\/|\?|$)/.test(url);
