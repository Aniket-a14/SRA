import crypto from 'node:crypto';
import prisma from '../config/prisma.js';
import { log } from '../middleware/logger.js';
import { OUTBOX_EVENT_TYPES, buildWorkerEnvelope } from '../contracts/events.js';
import { getActiveTraceContext, formatTraceparent, withSpan } from '../telemetry/otel.js';
import { incrementCounter } from '../utils/telemetry.js';

export const OUTBOX_LEASE_MS = 30_000;
export const MAX_OUTBOX_ATTEMPTS = 5;
export const PUBLISHED_OUTBOX_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

const WORKER_INSTANCE_ID = `relay-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;

const BACKEND_URL = () => (process.env.BACKEND_URL || '').replace(/\/$/, '');

const endpointPathForEvent = (eventType) => {
    if (eventType === OUTBOX_EVENT_TYPES.GRAPH_EXTRACT) {
        return '/api/v1/worker/extract-graph';
    }
    if (eventType === OUTBOX_EVENT_TYPES.KNOWLEDGE_BACKFILL) {
        return '/api/v1/worker/backfill-knowledge';
    }
    return '/api/v1/worker/process';
};

/**
 * Compute capped exponential backoff with +/-20% jitter for failed outbox deliveries.
 */
export function computeOutboxBackoffMs(attempts) {
    const base = Math.min(60_000, 1000 * (2 ** Math.max(0, attempts - 1)));
    const jitter = base * (0.8 + Math.random() * 0.4);
    return Math.round(jitter);
}

/**
 * Record an outbox event inside the caller's Prisma transaction client (no external HTTP calls).
 */
export async function recordOutboxEvent(tx, { eventType, aggregateId, dispatchId, payload, traceContext = null }) {
    if (!tx?.outboxEvent?.create) return null;

    const active = traceContext || getActiveTraceContext();
    const traceparent = active ? formatTraceparent(active) : (payload?.traceparent || null);
    const tracestate = active?.tracestate || payload?.tracestate || null;

    const validatedPayload = buildWorkerEnvelope(eventType, {
        ...payload,
        ...(traceparent ? { traceparent } : {}),
        ...(tracestate ? { tracestate } : {})
    });

    return tx.outboxEvent.create({
        data: {
            id: crypto.randomUUID(),
            eventType,
            aggregateType: 'analysis',
            aggregateId,
            dispatchId,
            schemaVersion: validatedPayload.schemaVersion,
            payload: validatedPayload,
            traceparent,
            tracestate,
            status: 'PENDING'
        }
    });
}

async function claimOutboxBatchIds(limit = 20) {
    const now = new Date();
    const leaseUntil = new Date(now.getTime() + OUTBOX_LEASE_MS);

    if (typeof prisma.$queryRaw === 'function') {
        const rows = await prisma.$queryRaw`
            WITH candidate AS (
                SELECT id
                FROM outbox_events
                WHERE status IN ('PENDING', 'RETRY')
                  AND ("lockedUntil" IS NULL OR "lockedUntil" < ${now})
                  AND ("availableAt" <= ${now} OR ("lockedUntil" IS NOT NULL AND "lockedUntil" < ${now}))
                ORDER BY "createdAt" ASC
                LIMIT ${limit}
                FOR UPDATE SKIP LOCKED
            )
            UPDATE outbox_events o
            SET status = 'RETRY'::"OutboxStatus",
                "lockedBy" = ${WORKER_INSTANCE_ID},
                "lockedUntil" = ${leaseUntil},
                attempts = o.attempts + 1,
                "updatedAt" = ${now}
            FROM candidate
            WHERE o.id = candidate.id
            RETURNING o.id, o."eventType", o."aggregateId", o."dispatchId", o.payload, o.traceparent, o.tracestate, o.attempts, o."lockedBy"
        `;
        return Array.isArray(rows) ? rows : [];
    }

    if (!prisma.outboxEvent?.findMany) return [];
    const candidates = await prisma.outboxEvent.findMany({
        where: {
            status: { in: ['PENDING', 'RETRY'] },
            AND: [
                { OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },
                { OR: [{ availableAt: { lte: now } }, { lockedUntil: { lt: now } }] }
            ]
        },
        orderBy: { createdAt: 'asc' },
        take: limit
    });
    const claimed = [];
    for (const candidate of candidates) {
        const { count } = await prisma.outboxEvent.updateMany({
            where: {
                id: candidate.id,
                status: { in: ['PENDING', 'RETRY'] },
                OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }]
            },
            data: {
                status: 'RETRY',
                lockedBy: WORKER_INSTANCE_ID,
                lockedUntil: leaseUntil,
                attempts: { increment: 1 }
            }
        });
        if (count > 0) {
            claimed.push({
                ...candidate,
                lockedBy: WORKER_INSTANCE_ID,
                attempts: candidate.attempts + 1
            });
        }
    }
    return claimed;
}

async function updateOutboxEventIfLeaseHeld(event, data) {
    if (event.lockedBy && typeof prisma.outboxEvent?.updateMany === 'function') {
        const res = await prisma.outboxEvent.updateMany({ where: { id: event.id, lockedBy: event.lockedBy }, data });
        return (res?.count ?? 1) > 0;
    }
    if (typeof prisma.outboxEvent?.update === 'function') {
        await prisma.outboxEvent.update({ where: { id: event.id }, data });
        return true;
    }
    return false;
}

/**
 * Publish a single claimed outbox event to QStash and mark PUBLISHED or schedule RETRY/DEAD.
 */
export async function deliverClaimedOutboxEvent(event, qstashPublisher) {
    const baseUrl = BACKEND_URL();
    if (!baseUrl) throw new Error('BACKEND_URL is not defined');

    const destPath = endpointPathForEvent(event.eventType);
    const headers = {
        'Upstash-Deduplication-Id': event.dispatchId,
        ...(event.traceparent ? { traceparent: event.traceparent } : {}),
        ...(event.tracestate ? { tracestate: event.tracestate } : {})
    };

    const isBackgroundTask =
        event.eventType === OUTBOX_EVENT_TYPES.GRAPH_EXTRACT ||
        event.eventType === OUTBOX_EVENT_TYPES.KNOWLEDGE_BACKFILL;

    try {
        const result = await withSpan('outbox.publish', {
            parentTraceparent: event.traceparent || undefined,
            attributes: {
                'messaging.system': 'qstash',
                'messaging.operation': 'publish',
                'outbox.event_type': event.eventType
            }
        }, () => qstashPublisher({
            url: `${baseUrl}${destPath}`,
            failureCallback: isBackgroundTask ? undefined : `${baseUrl}/api/v1/worker/dlq`,
            body: event.payload,
            headers,
            retries: isBackgroundTask ? 2 : 3
        }));

        const updated = await updateOutboxEventIfLeaseHeld(event, {
            status: 'PUBLISHED',
            publishedAt: new Date(),
            lockedBy: null,
            lockedUntil: null,
            lastError: null
        });
        if (!updated) {
            log.warn({ msg: '[Outbox] Lease lost before marking PUBLISHED; skipping stale write', eventId: event.id, dispatchId: event.dispatchId });
            return { delivered: false, leaseLost: true };
        }
        incrementCounter('outbox_published_total', 1);
        return { delivered: true, messageId: result?.messageId };
    } catch (error) {
        const nextStatus = event.attempts >= MAX_OUTBOX_ATTEMPTS ? 'DEAD' : 'RETRY';
        const nextAvailable = new Date(Date.now() + computeOutboxBackoffMs(event.attempts));
        const updated = await updateOutboxEventIfLeaseHeld(event, {
            status: nextStatus,
            availableAt: nextAvailable,
            lockedBy: null,
            lockedUntil: null,
            lastError: String(error?.message || 'Unknown publish error').slice(0, 500)
        }).catch(() => false);
        if (!updated) {
            log.warn({ msg: '[Outbox] Lease lost before recording retry/DEAD; skipping stale write', eventId: event.id, dispatchId: event.dispatchId });
            return { delivered: false, leaseLost: true };
        }
        incrementCounter(nextStatus === 'DEAD' ? 'outbox_dead_total' : 'outbox_retry_total', 1);
        log.warn({
            msg: '[Outbox] QStash publish attempt failed',
            eventId: event.id,
            eventType: event.eventType,
            attempts: event.attempts,
            nextStatus,
            error: error?.message
        });
        return { delivered: false, nextStatus, error: error?.message };
    }
}

/**
 * Drain a batch of ready outbox events atomically using SKIP LOCKED leases.
 */
export async function drainOutboxEvents(qstashPublisher, limit = 20) {
    if (!prisma.outboxEvent) return { claimed: 0, published: 0, retried: 0, dead: 0 };
    const claimed = await claimOutboxBatchIds(limit);
    let published = 0;
    let retried = 0;
    let dead = 0;

    for (const event of claimed) {
        const res = await deliverClaimedOutboxEvent(event, qstashPublisher);
        if (res.leaseLost) continue;
        if (res.delivered) published++;
        else if (res.nextStatus === 'DEAD') dead++;
        else retried++;
    }

    return { claimed: claimed.length, published, retried, dead };
}

/**
 * Mark an outbox row directly when fast-path enqueue succeeded without waiting for the relay sweep.
 */
export async function markOutboxEventPublishedByDispatch(dispatchId) {
    if (!dispatchId || !prisma.outboxEvent?.updateMany) return 0;
    try {
        const { count } = await prisma.outboxEvent.updateMany({
            where: { dispatchId, status: { in: ['PENDING', 'RETRY'] } },
            data: {
                status: 'PUBLISHED',
                publishedAt: new Date(),
                lockedBy: null,
                lockedUntil: null,
                lastError: null
            }
        });
        return count;
    } catch {
        return 0;
    }
}

/**
 * Retire an outbox row cleanly when a non-authoritative fast-path failure marks the job FAILED.
 */
export async function markOutboxEventDeadByDispatch(dispatchId, lastError = 'Fast-path dispatch aborted') {
    if (!dispatchId || !prisma.outboxEvent?.updateMany) return 0;
    try {
        const { count } = await prisma.outboxEvent.updateMany({
            where: { dispatchId, status: { in: ['PENDING', 'RETRY'] } },
            data: {
                status: 'DEAD',
                lockedBy: null,
                lockedUntil: null,
                lastError: String(lastError).slice(0, 500)
            }
        });
        return count;
    } catch {
        return 0;
    }
}

/**
 * Prune aged PUBLISHED outbox records and drain any stragglers during reconciliation sweeps.
 */
export async function reconcileOutboxEvents(qstashPublisher) {
    if (!prisma.outboxEvent) return { drained: 0, published: 0, pruned: 0 };

    let drainSummary = { claimed: 0, published: 0, retried: 0, dead: 0 };
    if (typeof qstashPublisher === 'function' && BACKEND_URL() && process.env.MOCK_QSTASH !== 'true') {
        drainSummary = await drainOutboxEvents(qstashPublisher, 50);
    }

    let pruned = 0;
    if (prisma.outboxEvent.deleteMany) {
        const cutoff = new Date(Date.now() - PUBLISHED_OUTBOX_RETENTION_MS);
        const res = await prisma.outboxEvent.deleteMany({
            where: { status: 'PUBLISHED', publishedAt: { lt: cutoff } }
        });
        pruned = res?.count || 0;
    }

    return { ...drainSummary, pruned };
}
