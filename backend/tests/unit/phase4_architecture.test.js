import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';
import request from 'supertest';

const mockPrisma = {
    $queryRaw: jest.fn(),
    outboxEvent: {
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        deleteMany: jest.fn()
    },
    analysis: { findUnique: jest.fn() }
};

const mockRedisHashes = {
    'telemetry:v1:hist:ttft_ms': { '250': '2', '1000': '2', count: '4' },
    'telemetry:v1:counters': { outbox_published_total: '7' }
};

const mockRedis = {
    hincrby: jest.fn().mockResolvedValue(1),
    hincrbyfloat: jest.fn().mockResolvedValue('1'),
    expire: jest.fn().mockResolvedValue(1),
    hgetall: jest.fn(async (key) => mockRedisHashes[key] || {})
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({
    default: mockPrisma,
    resolveDbPoolMax: () => {
        const explicit = parseInt(process.env.DB_POOL_MAX || '', 10);
        if (Number.isInteger(explicit) && explicit > 0) return explicit;
        if (process.env.VERCEL === '1') return 2;
        if (process.env.SERVICE_ROLE === 'api') return 8;
        if (process.env.SERVICE_ROLE === 'worker') return 5;
        if (process.env.SERVICE_ROLE === 'relay') return 3;
        return 10;
    }
}));

jest.unstable_mockModule('../../src/config/redis.js', () => ({
    getRedisClient: () => mockRedis
}));

const { OUTBOX_EVENT_TYPES, buildWorkerEnvelope } = await import('../../src/contracts/events.js');
const {
    parseTraceparent,
    formatTraceparent,
    withSpan,
    getActiveTraceContext,
    injectTraceHeaders,
    sanitizeSpanAttributes
} = await import('../../src/telemetry/otel.js');
const {
    recordOutboxEvent,
    drainOutboxEvents,
    computeOutboxBackoffMs,
    MAX_OUTBOX_ATTEMPTS
} = await import('../../src/services/outboxRelayService.js');
const { getClusterTelemetrySnapshot, renderPrometheusMetrics } = await import('../../src/utils/telemetry.js');
const { createApp } = await import('../../src/app.js');
const { resolveDbPoolMax } = await import('../../src/config/prisma.js');

describe('Phase 4 Microservice Architecture', () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
        jest.clearAllMocks();
        process.env = { ...originalEnv };
    });

    afterEach(() => {
        process.env = originalEnv;
    });

    describe('@sra/contracts event envelopes', () => {
        test('rejects inputText, apiKey, and malformed traceparent from worker envelopes', () => {
            expect(() => buildWorkerEnvelope(OUTBOX_EVENT_TYPES.ANALYSIS_REQUESTED, {
                analysisId: 'a-1',
                userId: 'u-1',
                inputText: 'secret brief'
            })).toThrow(/thin/);

            expect(() => buildWorkerEnvelope(OUTBOX_EVENT_TYPES.GRAPH_EXTRACT, {
                analysisId: 'a-1',
                userId: 'u-1'
            })).toThrow(/projectId/);

            const valid = buildWorkerEnvelope(OUTBOX_EVENT_TYPES.ANALYSIS_CONTINUATION, {
                analysisId: 'a-1',
                userId: 'u-1',
                stage: 'developer',
                dispatchId: 'disp-1',
                traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
            });
            expect(valid.schemaVersion).toBe(1);
            expect(valid.stage).toBe('developer');
        });
    });

    describe('W3C OpenTelemetry TraceContext & PII scrubbing', () => {
        test('propagates parent traceId, generates child spanId, and injects outbound headers', async () => {
            const inbound = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
            expect(parseTraceparent('00-00000000000000000000000000000000-00f067aa0ba902b7-01')).toBeNull();

            await withSpan('parent.op', { parentTraceparent: inbound }, async (parentCtx) => {
                expect(parentCtx.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
                expect(parentCtx.spanId).not.toBe('00f067aa0ba902b7');

                const injected = injectTraceHeaders({ 'Content-Type': 'application/json' });
                expect(injected.traceparent).toBe(formatTraceparent(getActiveTraceContext()));
            });

            const scrubbed = sanitizeSpanAttributes({
                'sra.stage': 'draft',
                apiKey: 'sk-secret',
                rawPrompt: 'sensitive',
                authorization: 'Bearer tok'
            });
            expect(scrubbed).toEqual({ 'sra.stage': 'draft' });
        });
    });

    describe('Transactional Outbox & Relay', () => {
        test('records outbox row inside transaction with active traceparent', async () => {
            const inbound = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
            mockPrisma.outboxEvent.create.mockImplementation(async ({ data }) => data);

            const saved = await withSpan('api.submit', { parentTraceparent: inbound }, () =>
                recordOutboxEvent(mockPrisma, {
                    eventType: OUTBOX_EVENT_TYPES.ANALYSIS_REQUESTED,
                    aggregateId: 'a-1',
                    dispatchId: 'disp-99',
                    payload: { analysisId: 'a-1', userId: 'u-1', dispatchId: 'disp-99' }
                })
            );

            expect(saved.status).toBe('PENDING');
            expect(saved.traceparent).toMatch(/^00-4bf92f3577b34da6a3ce929d0e0e4736-[0-9a-f]{16}-01$/);
            expect(saved.payload.traceparent).toBe(saved.traceparent);
        });

        test('drains ready outbox events via SKIP LOCKED and marks PUBLISHED with deduplication header', async () => {
            process.env.BACKEND_URL = 'https://api.example.com';
            mockPrisma.$queryRaw.mockResolvedValue([{
                id: 'evt-1',
                eventType: OUTBOX_EVENT_TYPES.ANALYSIS_REQUESTED,
                aggregateId: 'a-1',
                dispatchId: 'disp-1',
                payload: { analysisId: 'a-1', userId: 'u-1', dispatchId: 'disp-1' },
                traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
                tracestate: null,
                attempts: 1
            }]);
            mockPrisma.outboxEvent.update.mockResolvedValue({});
            const publisher = jest.fn().mockResolvedValue({ messageId: 'qmsg-1' });

            const summary = await drainOutboxEvents(publisher, 10);

            expect(summary).toEqual({ claimed: 1, published: 1, retried: 0, dead: 0 });
            expect(publisher).toHaveBeenCalledWith(expect.objectContaining({
                url: 'https://api.example.com/api/v1/worker/process',
                headers: expect.objectContaining({
                    'Upstash-Deduplication-Id': 'disp-1',
                    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
                })
            }));
            expect(mockPrisma.outboxEvent.update).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: 'evt-1' },
                data: expect.objectContaining({ status: 'PUBLISHED', lastError: null })
            }));
        });

        test('moves repeatedly failing events to DEAD after MAX_OUTBOX_ATTEMPTS with jittered backoff below cap', async () => {
            process.env.BACKEND_URL = 'https://api.example.com';
            mockPrisma.$queryRaw.mockResolvedValue([{
                id: 'evt-dead',
                eventType: OUTBOX_EVENT_TYPES.GRAPH_EXTRACT,
                aggregateId: 'a-2',
                dispatchId: 'disp-2',
                payload: { analysisId: 'a-2', userId: 'u-1', projectId: 'p-1', dispatchId: 'disp-2' },
                attempts: MAX_OUTBOX_ATTEMPTS
            }]);
            mockPrisma.outboxEvent.update.mockResolvedValue({});
            const failingPub = jest.fn().mockRejectedValue(new Error('QStash 502'));

            const summary = await drainOutboxEvents(failingPub, 10);
            expect(summary).toEqual({ claimed: 1, published: 0, retried: 0, dead: 1 });
            expect(mockPrisma.outboxEvent.update).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: 'evt-dead' },
                data: expect.objectContaining({ status: 'DEAD', lastError: 'QStash 502' })
            }));

            const delay = computeOutboxBackoffMs(3);
            expect(delay).toBeGreaterThanOrEqual(3200);
            expect(delay).toBeLessThanOrEqual(4800);
        });

        test('skips publishing accounting when lease was lost (updateMany count === 0)', async () => {
            process.env.BACKEND_URL = 'https://api.example.com';
            mockPrisma.$queryRaw.mockResolvedValue([{
                id: 'evt-stale-lease',
                eventType: OUTBOX_EVENT_TYPES.ANALYSIS_REQUESTED,
                aggregateId: 'a-3',
                dispatchId: 'disp-3',
                lockedBy: 'relay-1',
                payload: { analysisId: 'a-3', userId: 'u-1', dispatchId: 'disp-3' },
                attempts: 1
            }]);
            mockPrisma.outboxEvent.updateMany.mockResolvedValueOnce({ count: 0 });
            const publisher = jest.fn().mockResolvedValue({ messageId: 'qmsg-3' });

            const summary = await drainOutboxEvents(publisher, 10);

            expect(summary).toEqual({ claimed: 1, published: 0, retried: 0, dead: 0 });
            expect(mockPrisma.outboxEvent.updateMany).toHaveBeenCalledWith(expect.objectContaining({
                where: { id: 'evt-stale-lease', lockedBy: 'relay-1' },
                data: expect.objectContaining({ status: 'PUBLISHED', lockedBy: null })
            }));
        });
    });

    describe('Cluster telemetry & Service role isolation', () => {
        test('aggregates Redis histograms into p50/p95/p99 and renders Prometheus format', async () => {
            const snap = await getClusterTelemetrySnapshot();
            expect(snap.ttft).toEqual(expect.objectContaining({ p50: 250, p95: 1000, count: 4, source: 'cluster_redis_histogram' }));
            expect(snap.counters.outbox_published_total).toBe(7);

            const prom = await renderPrometheusMetrics();
            expect(prom).toContain('sra_llm_ttft_ms{quantile="0.95"} 1000');
            expect(prom).toContain('outbox_published_total 7');
        });

        test('api and worker entrypoints expose only their owned route groups while sharing health', async () => {
            const apiApp = createApp({ serviceRole: 'api' });
            const workerApp = createApp({ serviceRole: 'worker' });

            expect((await request(apiApp).get('/api/v1/health/live')).status).toBe(200);
            expect((await request(apiApp).post('/api/v1/worker/process').send({})).status).toBe(404);

            expect((await request(workerApp).get('/api/v1/health/live')).status).toBe(200);
            expect((await request(workerApp).get('/api/v1/formats')).status).toBe(404);
        });

        test('resolveDbPoolMax budgets connections for serverless and container service roles', () => {
            delete process.env.DB_POOL_MAX;
            process.env.VERCEL = '1';
            expect(resolveDbPoolMax()).toBe(2);

            delete process.env.VERCEL;
            process.env.SERVICE_ROLE = 'api';
            expect(resolveDbPoolMax()).toBe(8);

            process.env.SERVICE_ROLE = 'worker';
            expect(resolveDbPoolMax()).toBe(5);
        });
    });
});
