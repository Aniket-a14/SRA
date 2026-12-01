import { createRequire } from 'module';
import prisma from '../config/prisma.js';
import { assertProjectAccess } from '../utils/ownership.js';

const require = createRequire(import.meta.url);
const MODEL_RATES = require('../config/modelRates.json');

export const RATE_VERSION = MODEL_RATES.rateVersion || '2026-12';

/**
 * Look up conservative estimated cost from static checked-in rates.
 * Returns null if no usage count is available (`UNAVAILABLE`), or 0 for free/local models.
 */
export function estimateCallCostUsd({ provider, modelName, inputTokens = 0, outputTokens = 0, cachedTokens = 0, cacheWriteTokens = 0, usageSource = 'PROVIDER' }) {
    if (usageSource === 'UNAVAILABLE') return null;
    const upperProvider = String(provider || '').toUpperCase();
    const lowerModel = String(modelName || '').toLowerCase();

    const rule = MODEL_RATES.patterns.find((p) => {
        if (p.provider !== upperProvider) return false;
        return p.match === '*' || lowerModel.includes(p.match);
    });

    if (!rule) return null;
    const clampedCached = Math.max(0, Number(cachedTokens || 0));
    const clampedWrite = Math.max(0, Number(cacheWriteTokens || 0));
    const clampedInput = Math.max(0, Number(inputTokens || 0));
    const uncachedInput = Math.max(0, clampedInput - clampedCached - clampedWrite);
    const cachedDiscountInput = clampedCached * 0.25;
    const writePremiumInput = clampedWrite * 1.25;
    const inputCost = ((uncachedInput + cachedDiscountInput + writePremiumInput) / 1_000_000) * rule.inputPer1M;
    const outputCost = (Math.max(0, Number(outputTokens || 0)) / 1_000_000) * rule.outputPer1M;
    return Number((inputCost + outputCost).toFixed(6));
}

/**
 * Persist a normalized per-call token & cost event (never stores prompts or API keys).
 */
export async function recordTokenUsage({
    userId,
    projectId = null,
    analysisId = null,
    stage = null,
    provider,
    modelName,
    usage = null,
    latencyMs = null,
    status = 'SUCCESS',
    client = prisma
}) {
    if (!userId || typeof client?.tokenUsageEvent?.create !== 'function') return null;

    const inputTokens = Math.max(0, Math.round(Number(usage?.inputTokens || 0)));
    const outputTokens = Math.max(0, Math.round(Number(usage?.outputTokens || 0)));
    const cachedTokens = Math.max(0, Math.round(Number(usage?.cachedTokens || 0)));
    const usageSource = usage?.usageSource || ((inputTokens > 0 || outputTokens > 0) ? 'PROVIDER' : 'UNAVAILABLE');
    const estimatedCostUsd = status === 'CACHE_HIT'
        ? 0
        : estimateCallCostUsd({
            provider,
            modelName,
            inputTokens,
            outputTokens,
            cachedTokens,
            cacheWriteTokens: Number(usage?.cacheWriteTokens || 0),
            usageSource
        });

    try {
        return await client.tokenUsageEvent.create({
            data: {
                userId,
                projectId,
                analysisId,
                stage,
                provider: String(provider || 'UNKNOWN').toUpperCase(),
                modelName: String(modelName || 'unknown'),
                inputTokens,
                outputTokens,
                cachedTokens,
                estimatedCostUsd,
                rateVersion: RATE_VERSION,
                usageSource,
                latencyMs: latencyMs != null ? Math.max(0, Math.round(Number(latencyMs))) : null,
                status
            }
        });
    } catch {
        return null;
    }
}

/**
 * Aggregate token usage, estimated spend, cache hits, and quality metrics for observability.
 */
export async function getTokenUsageSummary({ userId, projectId = null, days = 30, client = prisma }) {
    if (projectId) {
        await assertProjectAccess(projectId, userId, 'VIEWER');
    }

    const clampedDays = Math.max(1, Math.min(365, Number(days) || 30));
    const since = new Date(Date.now() - clampedDays * 24 * 60 * 60 * 1000);
    const where = {
        ...(projectId ? { projectId } : { userId }),
        createdAt: { gte: since }
    };

    const byProvider = {};
    const byModel = {};
    let totalCalls = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCachedTokens = 0;
    let totalEstimatedCostUsd = 0;
    let cacheHitsInWindow = 0;

    if (typeof client?.tokenUsageEvent?.groupBy === 'function') {
        const grouped = await client.tokenUsageEvent.groupBy({
            by: ['provider', 'modelName'],
            where: { ...where, status: { not: 'CACHE_HIT' } },
            _count: { _all: true },
            _sum: {
                inputTokens: true,
                outputTokens: true,
                cachedTokens: true,
                estimatedCostUsd: true
            }
        });
        for (const row of grouped) {
            const calls = row._count?._all || 0;
            const inTok = row._sum?.inputTokens || 0;
            const outTok = row._sum?.outputTokens || 0;
            const cacheTok = row._sum?.cachedTokens || 0;
            const cost = Number((row._sum?.estimatedCostUsd || 0).toFixed(6));
            totalCalls += calls;
            totalInputTokens += inTok;
            totalOutputTokens += outTok;
            totalCachedTokens += cacheTok;
            totalEstimatedCostUsd += cost;

            if (!byProvider[row.provider]) {
                byProvider[row.provider] = { calls: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };
            }
            byProvider[row.provider].calls += calls;
            byProvider[row.provider].inputTokens += inTok;
            byProvider[row.provider].outputTokens += outTok;
            byProvider[row.provider].estimatedCostUsd = Number((byProvider[row.provider].estimatedCostUsd + cost).toFixed(6));

            byModel[`${row.provider}:${row.modelName}`] = {
                provider: row.provider,
                modelName: row.modelName,
                calls,
                inputTokens: inTok,
                outputTokens: outTok,
                estimatedCostUsd: cost
            };
        }
        cacheHitsInWindow = typeof client.tokenUsageEvent?.count === 'function'
            ? await client.tokenUsageEvent.count({ where: { ...where, status: 'CACHE_HIT' } })
            : 0;
    } else if (typeof client?.tokenUsageEvent?.findMany === 'function') {
        const events = await client.tokenUsageEvent.findMany({
            where,
            orderBy: { createdAt: 'desc' }
        });
        for (const ev of events) {
            if (ev.status === 'CACHE_HIT') {
                cacheHitsInWindow += 1;
                continue;
            }
            totalCalls += 1;
            totalInputTokens += ev.inputTokens || 0;
            totalOutputTokens += ev.outputTokens || 0;
            totalCachedTokens += ev.cachedTokens || 0;
            if (typeof ev.estimatedCostUsd === 'number') totalEstimatedCostUsd += ev.estimatedCostUsd;

            if (!byProvider[ev.provider]) {
                byProvider[ev.provider] = { calls: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };
            }
            byProvider[ev.provider].calls += 1;
            byProvider[ev.provider].inputTokens += ev.inputTokens || 0;
            byProvider[ev.provider].outputTokens += ev.outputTokens || 0;
            byProvider[ev.provider].estimatedCostUsd = Number((byProvider[ev.provider].estimatedCostUsd + (ev.estimatedCostUsd || 0)).toFixed(6));

            const mk = `${ev.provider}:${ev.modelName}`;
            if (!byModel[mk]) {
                byModel[mk] = { provider: ev.provider, modelName: ev.modelName, calls: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };
            }
            byModel[mk].calls += 1;
            byModel[mk].inputTokens += ev.inputTokens || 0;
            byModel[mk].outputTokens += ev.outputTokens || 0;
            byModel[mk].estimatedCostUsd = Number((byModel[mk].estimatedCostUsd + (ev.estimatedCostUsd || 0)).toFixed(6));
        }
    }

    const semanticCacheHits = typeof client?.semanticPipelineCache?.aggregate === 'function'
        ? await client.semanticPipelineCache.aggregate({
            where: {
                ...(projectId ? { projectId } : { userId }),
                lastHitAt: { gte: since }
            },
            _sum: { hitCount: true }
        }).then((r) => r?._sum?.hitCount || 0).catch(() => 0)
        : 0;

    return {
        days: clampedDays,
        rateVersion: RATE_VERSION,
        costDisclaimer: 'Costs are conservative estimates using static checked-in rate snapshots; verify billing in your provider console.',
        totals: {
            calls: totalCalls,
            inputTokens: totalInputTokens,
            outputTokens: totalOutputTokens,
            cachedTokens: totalCachedTokens,
            estimatedCostUsd: Number(totalEstimatedCostUsd.toFixed(6)),
            cacheHits: cacheHitsInWindow,
            activeSemanticCacheLifetimeHits: semanticCacheHits
        },
        byProvider,
        byModel: Object.values(byModel).sort((a, b) => b.calls - a.calls)
    };
}
