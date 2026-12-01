// AUTO-GENERATED from @sra/contracts — run "pnpm run contracts:sync" to update.
export const EVENT_SCHEMA_VERSION = 1;

export const OUTBOX_EVENT_TYPES = Object.freeze({
    ANALYSIS_REQUESTED: 'analysis.requested',
    ANALYSIS_CONTINUATION: 'analysis.continuation',
    GRAPH_EXTRACT: 'graph.extract',
    KNOWLEDGE_BACKFILL: 'knowledge.backfill'
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_TRACEPARENT_RE = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/;

const isNonEmptyString = (val) => typeof val === 'string' && val.trim().length > 0;

/**
 * Validate a thin worker / outbox command envelope at publish and consume boundaries.
 * Secrets and raw inputText are intentionally excluded so large briefs stay in Postgres.
 */
export function validateWorkerEnvelope(eventType, envelope) {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
        throw Object.assign(new Error('Invalid worker envelope object'), { statusCode: 400 });
    }
    if (envelope.schemaVersion !== undefined && envelope.schemaVersion !== EVENT_SCHEMA_VERSION) {
        throw Object.assign(new Error(`Unsupported event schemaVersion: ${envelope.schemaVersion}`), { statusCode: 400 });
    }
    if (!isNonEmptyString(envelope.analysisId) || !isNonEmptyString(envelope.userId)) {
        throw Object.assign(new Error('Worker envelope requires analysisId and userId'), { statusCode: 400 });
    }
    if ('inputText' in envelope || 'apiKey' in envelope) {
        throw Object.assign(new Error('Worker envelope must remain thin and omit inputText or secrets'), { statusCode: 400 });
    }
    if (envelope.traceparent && !VALID_TRACEPARENT_RE.test(envelope.traceparent)) {
        throw Object.assign(new Error('Malformed W3C traceparent in worker envelope'), { statusCode: 400 });
    }
    if (eventType === OUTBOX_EVENT_TYPES.ANALYSIS_CONTINUATION && !isNonEmptyString(envelope.stage)) {
        throw Object.assign(new Error('Continuation envelope requires stage'), { statusCode: 400 });
    }
    if (eventType === OUTBOX_EVENT_TYPES.GRAPH_EXTRACT && !isNonEmptyString(envelope.projectId)) {
        throw Object.assign(new Error('Graph extract envelope requires projectId'), { statusCode: 400 });
    }
    if (envelope.dispatchId && typeof envelope.dispatchId !== 'string') {
        throw Object.assign(new Error('Invalid dispatchId in worker envelope'), { statusCode: 400 });
    }
    if (envelope.eventId && !UUID_RE.test(envelope.eventId)) {
        throw Object.assign(new Error('Invalid eventId UUID in worker envelope'), { statusCode: 400 });
    }
    return true;
}

/**
 * Build a versioned, validated thin worker command payload.
 */
export function buildWorkerEnvelope(eventType, fields) {
    const envelope = {
        schemaVersion: EVENT_SCHEMA_VERSION,
        eventType,
        ...fields
    };
    validateWorkerEnvelope(eventType, envelope);
    return envelope;
}
