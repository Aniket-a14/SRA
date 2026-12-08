/**
 * Suspect detection for cross-document trace links.
 *
 * A link records a fingerprint of the upstream requirement it was derived from. Whether it is
 * suspect is worked out when a suite is read, by comparing that fingerprint with the latest
 * upstream version. A document can change through the editor, live collaboration, chat,
 * refinement, import-merge or evolve; none of them has to remember to flag anything.
 */
import prisma from '../config/prisma.js';
import { resolveFormatSpec } from '../formats/index.js';
import { fnv1aHex } from '../contracts/requirements.js';
import { buildRequirementSheet } from '../contracts/sheet.js';

export const REMOVED_FINGERPRINT = 'removed';

/** The newest document in each slot. A regenerated or re-versioned slot has several rows. */
export function latestBySlot(analyses = []) {
    const stamp = (doc) => new Date(doc.createdAt || 0).getTime();
    const latest = new Map();
    for (const doc of analyses) {
        if (!doc?.suiteSlotKey) continue;
        const held = latest.get(doc.suiteSlotKey);
        if (!held || stamp(doc) > stamp(held) || (stamp(doc) === stamp(held) && (doc.version || 0) > (held.version || 0))) {
            latest.set(doc.suiteSlotKey, doc);
        }
    }
    return latest;
}

/** requirement or table-row ID -> hash of everything it says (not which section it sits in). */
export function requirementFingerprints(resultJson) {
    const { rows } = buildRequirementSheet(resultJson || {}, resolveFormatSpec(resultJson || {}));
    const fingerprints = new Map();
    for (const row of rows) {
        // Requirements are listed first; a table row repeating an ID must not stand in for one.
        if (fingerprints.has(row.reqId)) continue;
        const content = Object.entries(row)
            .filter(([key, value]) => key !== 'section' && value !== '' && value !== null && value !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : 1));
        fingerprints.set(row.reqId, fnv1aHex(JSON.stringify(content)));
    }
    return fingerprints;
}

/** upstream link -> fingerprint it has now, or null when the upstream slot cannot be read. */
function currentFingerprintResolver(analyses) {
    const byId = new Map(analyses.map((doc) => [doc.id, doc]));
    const latest = latestBySlot(analyses);
    const cache = new Map();
    return (trace) => {
        const origin = byId.get(trace.upstreamAnalysisId);
        const head = origin && (latest.get(origin.suiteSlotKey) || origin);
        if (!head?.resultJson) return null;
        if (!cache.has(head.id)) cache.set(head.id, requirementFingerprints(head.resultJson));
        return cache.get(head.id).get(trace.upstreamReqId) || REMOVED_FINGERPRINT;
    };
}

export function currentFingerprint(analyses, trace) {
    return currentFingerprintResolver(analyses)(trace);
}

/**
 * Mark links whose upstream moved, persist the change, and return the traces as they now stand.
 * Links are never cleared here: only a person can accept an upstream change.
 */
export async function refreshSuspectTraces(suite) {
    const traces = suite?.traces || [];
    const resolve = currentFingerprintResolver(suite?.analyses || suite?.documents || []);
    const byReason = new Map();

    const next = traces.map((trace) => {
        if (trace.isSuspect || !trace.upstreamFingerprint) return trace;
        const now = resolve(trace);
        if (now === null || now === trace.upstreamFingerprint) return trace;
        const suspectReason = now === REMOVED_FINGERPRINT
            ? 'The upstream requirement was removed'
            : 'The upstream requirement changed after this link was derived';
        if (!byReason.has(suspectReason)) byReason.set(suspectReason, []);
        byReason.get(suspectReason).push(trace.id);
        return { ...trace, isSuspect: true, suspectReason };
    });

    for (const [suspectReason, ids] of byReason) {
        await prisma.crossDocRequirementTrace.updateMany({
            where: { id: { in: ids } },
            data: { isSuspect: true, suspectReason }
        });
    }
    return next;
}
