import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';

/**
 * Lightweight, zero-dependency OpenTelemetry-compatible W3C TraceContext & OTLP exporter.
 *
 * Uses Node AsyncLocalStorage rather than monkey-patching loaders so it runs safely inside
 * ESM Jest (`--experimental-vm-modules`), Vercel serverless lambdas, and Alpine containers
 * with zero bundle overhead. When `OTEL_EXPORTER_OTLP_ENDPOINT` is unset, it operates as a
 * zero-cost correlation layer feeding W3C `traceparent` headers and Pino `trace_id`/`span_id`.
 */

const traceStorage = new AsyncLocalStorage();

const TRACEPARENT_RE = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/;
const SCRUBBED_ATTRIBUTE_RE = /(prompt|inputtext|apikey|api_key|token|secret|password|authorization|cookie|sqlparams|bind)/i;

const pendingSpans = [];
let flushTimer = null;

const randomHex = (bytes) => crypto.randomBytes(bytes).toString('hex');

export function parseTraceparent(header) {
    if (typeof header !== 'string') return null;
    const match = header.trim().toLowerCase().match(TRACEPARENT_RE);
    if (!match) return null;
    const [, traceId, spanId, traceFlags] = match;
    if (/^0+$/.test(traceId) || /^0+$/.test(spanId)) return null;
    return { traceId, spanId, traceFlags };
}

export function formatTraceparent(ctx) {
    if (!ctx?.traceId || !ctx?.spanId) return null;
    return `00-${ctx.traceId}-${ctx.spanId}-${ctx.traceFlags || '01'}`;
}

export function getActiveTraceContext() {
    return traceStorage.getStore() || null;
}

export function sanitizeSpanAttributes(attrs = {}) {
    if (!attrs || typeof attrs !== 'object') return {};
    const safe = {};
    for (const [key, val] of Object.entries(attrs)) {
        if (val === undefined || val === null) continue;
        if (SCRUBBED_ATTRIBUTE_RE.test(key)) continue;
        if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
            safe[key] = val;
        }
    }
    return safe;
}

function toOtlpValue(val) {
    if (typeof val === 'boolean') return { boolValue: val };
    if (typeof val === 'number') {
        return Number.isInteger(val) ? { intValue: String(val) } : { doubleValue: val };
    }
    return { stringValue: String(val) };
}

function scheduleFlush() {
    const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    if (!endpoint || flushTimer || pendingSpans.length === 0) return;

    flushTimer = setTimeout(() => {
        flushTimer = null;
        flushSpans().catch(() => {});
    }, 1000);
    flushTimer.unref?.();
}

export async function flushSpans() {
    const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    if (!endpoint || pendingSpans.length === 0) return;

    const batch = pendingSpans.splice(0, 100);
    const serviceName = process.env.OTEL_SERVICE_NAME || process.env.SERVICE_ROLE
        ? `sra-${process.env.SERVICE_ROLE || 'backend'}`
        : 'sra-backend';

    const resourceSpans = [{
        resource: {
            attributes: [
                { key: 'service.name', value: { stringValue: serviceName } },
                { key: 'deployment.environment', value: { stringValue: process.env.NODE_ENV || 'development' } }
            ]
        },
        scopeSpans: [{
            scope: { name: 'sra.telemetry', version: '1.0.0' },
            spans: batch
        }]
    }];

    const url = `${endpoint.replace(/\/$/, '')}/v1/traces`;
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.OTEL_EXPORTER_OTLP_HEADERS) {
        for (const pair of process.env.OTEL_EXPORTER_OTLP_HEADERS.split(',')) {
            const eq = pair.indexOf('=');
            if (eq > 0) headers[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
        }
    }

    try {
        await fetch(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ resourceSpans }),
            signal: AbortSignal.timeout(3000)
        });
    } catch {
        // Best-effort telemetry export must never impact application availability.
    }
}

function recordCompletedSpan({ name, ctx, parentSpanId, kind = 1, startHrNs, endHrNs, attributes = {}, links = [], status = { code: 1 } }) {
    if (!process.env.OTEL_EXPORTER_OTLP_ENDPOINT) return;
    if (pendingSpans.length > 500) pendingSpans.shift();

    const safeAttrs = sanitizeSpanAttributes(attributes);
    pendingSpans.push({
        traceId: ctx.traceId,
        spanId: ctx.spanId,
        ...(parentSpanId ? { parentSpanId } : {}),
        name,
        kind,
        startTimeUnixNano: String(startHrNs),
        endTimeUnixNano: String(endHrNs),
        attributes: Object.entries(safeAttrs).map(([key, val]) => ({ key, value: toOtlpValue(val) })),
        ...(links.length > 0
            ? {
                links: links
                    .map((l) => (typeof l === 'string' ? parseTraceparent(l) : l))
                    .filter((l) => l?.traceId && l?.spanId)
                    .map((l) => ({ traceId: l.traceId, spanId: l.spanId }))
            }
            : {}),
        status
    });
    scheduleFlush();
}

const nowUnixNano = () => BigInt(Date.now()) * 1_000_000n;

/**
 * Execute `fn` inside a child (or extracted) span with W3C TraceContext propagation.
 */
export async function withSpan(name, options = {}, fn) {
    const callback = typeof options === 'function' ? options : fn;
    const opts = typeof options === 'function' ? {} : options;

    const inherited = opts.parentTraceparent
        ? parseTraceparent(opts.parentTraceparent)
        : (opts.parentContext || getActiveTraceContext());

    const ctx = {
        traceId: inherited?.traceId || randomHex(16),
        spanId: randomHex(8),
        traceFlags: inherited?.traceFlags || '01',
        tracestate: opts.tracestate ?? inherited?.tracestate ?? undefined
    };
    const parentSpanId = inherited?.spanId || undefined;
    const startNs = nowUnixNano();

    return traceStorage.run(ctx, async () => {
        try {
            const result = await callback(ctx);
            recordCompletedSpan({
                name,
                ctx,
                parentSpanId,
                kind: opts.kind || 1,
                startHrNs: startNs,
                endHrNs: nowUnixNano(),
                attributes: opts.attributes,
                links: opts.links || [],
                status: { code: 1 }
            });
            return result;
        } catch (err) {
            recordCompletedSpan({
                name,
                ctx,
                parentSpanId,
                kind: opts.kind || 1,
                startHrNs: startNs,
                endHrNs: nowUnixNano(),
                attributes: { ...opts.attributes, 'error.type': err?.code || err?.name || 'Error' },
                links: opts.links || [],
                status: { code: 2, message: err?.message }
            });
            throw err;
        }
    });
}

/**
 * Run synchronous middleware continuation inside an extracted/new W3C HTTP server span.
 */
export function runWithHttpTrace(req, res, next) {
    const incoming = parseTraceparent(req.get?.('traceparent') ?? req.headers?.traceparent);
    const tracestate = req.get?.('tracestate') ?? req.headers?.tracestate;
    const ctx = {
        traceId: incoming?.traceId || randomHex(16),
        spanId: randomHex(8),
        traceFlags: incoming?.traceFlags || '01',
        ...(typeof tracestate === 'string' && tracestate.length <= 512 ? { tracestate } : {})
    };
    const parentSpanId = incoming?.spanId;
    const startNs = nowUnixNano();

    const traceparent = formatTraceparent(ctx);
    if (traceparent) {
        req.traceContext = ctx;
        req.traceparent = traceparent;
        res.setHeader('traceparent', traceparent);
    }

    if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT && typeof res.on === 'function') {
        res.on('finish', () => {
            recordCompletedSpan({
                name: `${req.method || 'HTTP'} ${req.route?.path || req.path || '/'}`,
                ctx,
                parentSpanId,
                kind: 2, // SERVER
                startHrNs: startNs,
                endHrNs: nowUnixNano(),
                attributes: {
                    'http.request.method': req.method,
                    'url.path': req.path,
                    'http.response.status_code': res.statusCode
                },
                status: { code: res.statusCode >= 500 ? 2 : 1 }
            });
        });
    }

    return traceStorage.run(ctx, () => next());
}

/**
 * Inject active W3C traceparent/tracestate headers into an outbound HTTP header map.
 */
export function injectTraceHeaders(headers = {}) {
    const ctx = getActiveTraceContext();
    if (!ctx) return headers;
    const out = { ...headers };
    const traceparent = formatTraceparent(ctx);
    if (traceparent) out.traceparent = traceparent;
    if (ctx.tracestate) out.tracestate = ctx.tracestate;
    return out;
}
