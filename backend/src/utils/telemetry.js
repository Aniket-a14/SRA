import logger from '../config/logger.js';
import { getRedisClient } from '../config/redis.js';

/**
 * Latency, throughput & operational metrics collector.
 *
 * Maintains fast in-process ring buffers for synchronous unit snapshots while
 * also aggregating histogram bucket counts and counters in Redis (when configured)
 * so GET /api/v1/health/metrics returns cluster-wide quantiles across replicas
 * at zero additional cost.
 */

const metricsStore = {
    ttftSamples: [],
    totalLatencySamples: [],
    tokenRateSamples: [],
    pdfLatencySamples: []
};

const MAX_SAMPLES = 500;
const HISTOGRAM_BUCKETS = [50, 100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000];
const HIST_KEY_PREFIX = 'telemetry:v1:hist:';
const COUNTER_KEY = 'telemetry:v1:counters';
const METRIC_TTL_SECONDS = 86400; // 24h rolling window

function bucketLabelFor(value) {
    for (const bound of HISTOGRAM_BUCKETS) {
        if (value <= bound) return String(bound);
    }
    return '+Inf';
}

function recordRedisHistogram(metricName, value) {
    if (!Number.isFinite(value) || value < 0) return;
    try {
        const redis = getRedisClient();
        if (!redis || typeof redis.hincrby !== 'function') return;
        const key = `${HIST_KEY_PREFIX}${metricName}`;
        const bucket = bucketLabelFor(value);
        Promise.resolve(redis.hincrby(key, bucket, 1)).catch(() => {});
        Promise.resolve(redis.hincrby(key, 'count', 1)).catch(() => {});
        Promise.resolve(redis.hincrbyfloat?.(key, 'sum', value)).catch(() => {});
        Promise.resolve(redis.expire?.(key, METRIC_TTL_SECONDS)).catch(() => {});
    } catch {
        // Non-fatal: telemetry never breaks request execution.
    }
}

export function incrementCounter(name, delta = 1) {
    if (!name || !Number.isFinite(delta)) return;
    try {
        const redis = getRedisClient();
        if (!redis || typeof redis.hincrby !== 'function') return;
        Promise.resolve(redis.hincrby(COUNTER_KEY, name, Math.round(delta))).catch(() => {});
        Promise.resolve(redis.expire?.(COUNTER_KEY, METRIC_TTL_SECONDS)).catch(() => {});
    } catch {
        // Non-fatal telemetry guard.
    }
}

export function recordHistogramMetric(metricName, value) {
    if (!Number.isFinite(value) || value < 0) return;
    if (metricName === 'pdf_compile_ms') {
        metricsStore.pdfLatencySamples.push(value);
        if (metricsStore.pdfLatencySamples.length > MAX_SAMPLES) metricsStore.pdfLatencySamples.shift();
    }
    recordRedisHistogram(metricName, value);
}

export function recordStreamMetrics({ provider, modelName, ttftMs, totalMs, tokenCount }) {
    if (ttftMs !== null && ttftMs > 0) {
        metricsStore.ttftSamples.push(ttftMs);
        if (metricsStore.ttftSamples.length > MAX_SAMPLES) metricsStore.ttftSamples.shift();
        recordRedisHistogram('ttft_ms', ttftMs);
    }

    if (totalMs !== null && totalMs > 0) {
        metricsStore.totalLatencySamples.push(totalMs);
        if (metricsStore.totalLatencySamples.length > MAX_SAMPLES) metricsStore.totalLatencySamples.shift();
        recordRedisHistogram('total_latency_ms', totalMs);
    }

    if (tokenCount > 0 && totalMs > 0) {
        const tokensPerSec = tokenCount / (totalMs / 1000);
        metricsStore.tokenRateSamples.push(tokensPerSec);
        if (metricsStore.tokenRateSamples.length > MAX_SAMPLES) metricsStore.tokenRateSamples.shift();
        recordRedisHistogram('token_rate', tokensPerSec);
    }

    incrementCounter('llm_stream_calls_total', 1);

    logger.debug({
        msg: '[Stream Telemetry]',
        provider,
        modelName,
        ttftMs: Math.round(ttftMs || 0),
        totalMs: Math.round(totalMs || 0),
        tokens: tokenCount,
        tokPerSec: Math.round((tokenCount / (totalMs / 1000)) || 0)
    });
}

function calculatePercentiles(samples) {
    if (samples.length === 0) return { p50: 0, p95: 0, p99: 0, count: 0 };
    const sorted = [...samples].sort((a, b) => a - b);
    const p50 = sorted[Math.floor(sorted.length * 0.5)];
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    const p99 = sorted[Math.floor(sorted.length * 0.99)];
    return { p50, p95, p99, count: samples.length };
}

function estimateHistogramQuantiles(rawHash) {
    if (!rawHash || typeof rawHash !== 'object') return null;
    const totalCount = Number(rawHash.count || 0);
    if (!totalCount) return null;

    const bucketCounts = HISTOGRAM_BUCKETS.map((b) => ({ bound: b, count: Number(rawHash[String(b)] || 0) }));
    const infCount = Number(rawHash['+Inf'] || 0);

    const quantile = (q) => {
        const target = Math.ceil(totalCount * q);
        let cumulative = 0;
        for (const { bound, count } of bucketCounts) {
            cumulative += count;
            if (cumulative >= target) return bound;
        }
        return infCount > 0 ? HISTOGRAM_BUCKETS[HISTOGRAM_BUCKETS.length - 1] : 0;
    };

    return {
        p50: quantile(0.5),
        p95: quantile(0.95),
        p99: quantile(0.99),
        count: totalCount,
        source: 'cluster_redis_histogram'
    };
}

export function getTelemetrySnapshot() {
    return {
        ttft: calculatePercentiles(metricsStore.ttftSamples),
        totalLatency: calculatePercentiles(metricsStore.totalLatencySamples),
        tokenRate: calculatePercentiles(metricsStore.tokenRateSamples),
        pdfCompileMs: calculatePercentiles(metricsStore.pdfLatencySamples)
    };
}

export async function getClusterTelemetrySnapshot() {
    const local = getTelemetrySnapshot();
    let redis;
    try {
        redis = getRedisClient();
    } catch {
        return local;
    }
    if (!redis || typeof redis.hgetall !== 'function') return local;

    try {
        const [ttftRaw, totalRaw, rateRaw, pdfRaw, counters] = await Promise.all([
            redis.hgetall(`${HIST_KEY_PREFIX}ttft_ms`),
            redis.hgetall(`${HIST_KEY_PREFIX}total_latency_ms`),
            redis.hgetall(`${HIST_KEY_PREFIX}token_rate`),
            redis.hgetall(`${HIST_KEY_PREFIX}pdf_compile_ms`),
            redis.hgetall(COUNTER_KEY)
        ]);
        return {
            ttft: estimateHistogramQuantiles(ttftRaw) || local.ttft,
            totalLatency: estimateHistogramQuantiles(totalRaw) || local.totalLatency,
            tokenRate: estimateHistogramQuantiles(rateRaw) || local.tokenRate,
            pdfCompileMs: estimateHistogramQuantiles(pdfRaw) || local.pdfCompileMs,
            counters: counters && typeof counters === 'object'
                ? Object.fromEntries(Object.entries(counters).map(([k, v]) => [k, Number(v) || 0]))
                : {}
        };
    } catch {
        return local;
    }
}

export async function renderPrometheusMetrics() {
    const snapshot = await getClusterTelemetrySnapshot();
    const lines = [];
    const gauges = [
        ['sra_llm_ttft_ms', snapshot.ttft],
        ['sra_llm_total_latency_ms', snapshot.totalLatency],
        ['sra_llm_token_rate', snapshot.tokenRate],
        ['sra_pdf_compile_ms', snapshot.pdfCompileMs]
    ];
    for (const [metric, data] of gauges) {
        if (!data) continue;
        lines.push(`# TYPE ${metric} summary`);
        lines.push(`${metric}{quantile="0.5"} ${Number(data.p50 || 0)}`);
        lines.push(`${metric}{quantile="0.95"} ${Number(data.p95 || 0)}`);
        lines.push(`${metric}{quantile="0.99"} ${Number(data.p99 || 0)}`);
        lines.push(`${metric}_count ${Number(data.count || 0)}`);
    }
    for (const [name, val] of Object.entries(snapshot.counters || {})) {
        const safeName = name.replace(/[^a-zA-Z0-9_:]/g, '_');
        lines.push(`# TYPE ${safeName} counter`);
        lines.push(`${safeName} ${Number(val || 0)}`);
    }
    return `${lines.join('\n')}\n`;
}
