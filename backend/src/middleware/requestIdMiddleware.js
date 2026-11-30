import { randomUUID } from 'node:crypto';

const VALID_REQUEST_ID = /^[\w.-]{1,128}$/;

/**
 * Middleware to attach a sanitized Request ID / trace correlation ID to each request.
 * The ID is added to req.id and sent back in the X-Request-Id response header.
 */
export const requestIdMiddleware = (req, res, next) => {
    const supplied = req.get?.('X-Request-Id') ?? req.headers?.['x-request-id'];
    const requestId = (typeof supplied === 'string' && VALID_REQUEST_ID.test(supplied))
        ? supplied
        : randomUUID();
    req.id = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
};
