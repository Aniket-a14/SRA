import { randomUUID } from 'node:crypto';
import { runWithHttpTrace } from '../telemetry/otel.js';

const VALID_REQUEST_ID = /^[\w.-]{1,128}$/;

/**
 * Middleware to attach a sanitized Request ID and W3C TraceContext span to each request.
 * Sets X-Request-Id and traceparent response headers and seeds AsyncLocalStorage context.
 */
export const requestIdMiddleware = (req, res, next) => {
    const supplied = req.get?.('X-Request-Id') ?? req.headers?.['x-request-id'];
    const requestId = (typeof supplied === 'string' && VALID_REQUEST_ID.test(supplied))
        ? supplied
        : randomUUID();
    req.id = requestId;
    res.setHeader('X-Request-Id', requestId);
    return runWithHttpTrace(req, res, next);
};
