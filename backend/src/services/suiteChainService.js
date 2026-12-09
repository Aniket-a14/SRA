import logger from '../config/logger.js';
import prisma from '../config/prisma.js';
import { resolveFormatSpec } from '../formats/index.js';
import { extractCanonicalRequirements } from '../contracts/requirements.js';
import { buildRequirementSheet } from '../contracts/sheet.js';
import { latestBySlot, refreshSuspectTraces, requirementFingerprints } from './suiteTraceService.js';

const STOP_WORDS = new Set([
    'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'shall', 'must', 'should',
    'will', 'when', 'where', 'have', 'has', 'been', 'being', 'each', 'every', 'system',
    'user', 'users', 'data', 'using', 'based', 'ensure', 'provide', 'support', 'ability'
]);

const DERIVED_FROM_RE = /\b(?:derived|traced|linked|satisfied)\s+from\s+([A-Z][A-Z0-9_-]*-\d+(?:\.\d+)?)\b/i;

function tokenizeDomain(text) {
    return String(text || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
}

/**
 * Compute a deterministic topological execution order across suite slots.
 */
export function topologicalSlotOrder(slots = []) {
    const byKey = new Map(slots.map((s) => [s.slotKey, s]));
    const inDegree = new Map();
    const children = new Map();
    for (const slot of slots) {
        inDegree.set(slot.slotKey, 0);
        children.set(slot.slotKey, []);
    }
    for (const slot of slots) {
        for (const up of slot.upstreamSlots || []) {
            if (!byKey.has(up)) continue;
            inDegree.set(slot.slotKey, (inDegree.get(slot.slotKey) || 0) + 1);
            children.get(up).push(slot.slotKey);
        }
    }
    const queue = slots.filter((s) => (inDegree.get(s.slotKey) || 0) === 0).map((s) => s.slotKey);
    const ordered = [];
    while (queue.length > 0) {
        const key = queue.shift();
        ordered.push(byKey.get(key));
        for (const nextKey of children.get(key) || []) {
            const deg = (inDegree.get(nextKey) || 0) - 1;
            inDegree.set(nextKey, deg);
            if (deg === 0) queue.push(nextKey);
        }
    }
    return ordered.length === slots.length ? ordered : slots;
}

/**
 * Load completed upstream suite documents and format their requirements into an AI context block.
 */
export async function loadUpstreamSuiteContext({ suiteId, slotKey, client = prisma } = {}) {
    if (!suiteId || !slotKey || typeof client.analysisSuite?.findUnique !== 'function') {
        return null;
    }

    const suite = await client.analysisSuite.findUnique({
        where: { id: suiteId },
        include: {
            analyses: {
                orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
                select: {
                    id: true,
                    title: true,
                    version: true,
                    status: true,
                    suiteSlotKey: true,
                    documentCategory: true,
                    resultJson: true,
                    createdAt: true
                }
            }
        }
    });
    if (!suite) return null;

    const snapshot = suite.blueprintSnapshot || suite.nodesJson || {};
    const slots = snapshot.slots || [];
    const slot = slots.find((s) => s.slotKey === slotKey);
    if (!slot || !Array.isArray(slot.upstreamSlots) || slot.upstreamSlots.length === 0) {
        return null;
    }

    const slotMetaByKey = new Map(slots.map((s) => [s.slotKey, s]));
    const docsBySlot = latestBySlot(
        (suite.analyses || []).filter((a) => a?.resultJson && ['COMPLETED', 'PARTIAL'].includes(a.status || 'COMPLETED'))
    );

    const upstreamRequirements = [];
    const upstreamDocsBySlot = new Map();
    const docSectionsText = [];

    for (const upKey of slot.upstreamSlots) {
        const upDoc = docsBySlot.get(upKey);
        if (!upDoc?.resultJson) continue;
        upstreamDocsBySlot.set(upKey, upDoc);

        const upSpec = resolveFormatSpec(upDoc.resultJson);
        const upReqs = extractCanonicalRequirements(upDoc.resultJson, upSpec);
        const upSlot = slotMetaByKey.get(upKey);
        const upLabel = upSlot?.label || upKey.toUpperCase();

        const reqLines = [];
        for (const r of upReqs) {
            upstreamRequirements.push({
                ...r,
                upstreamDocId: upDoc.id,
                upstreamSlotKey: upKey,
                upstreamSlotLabel: upLabel,
                upstreamFormatId: upSpec.id,
                upstreamTitle: upDoc.title
            });
            if (reqLines.length < 60) {
                const textSnippet = String(r.text || '').replace(/\s+/g, ' ').trim().slice(0, 220);
                reqLines.push(`  - ${r.reqId}: ${textSnippet} [priority: ${r.priority || 'Unspecified'}, verification: ${r.verificationMethod || 'TBD'}]`);
            }
        }

        docSectionsText.push(
            `- Upstream Slot "${upKey}" (${upLabel}, format: ${upSpec.id}, docTitle: "${upDoc.title || upLabel}"):\n`
            + (reqLines.length > 0 ? reqLines.join('\n') : '  - (No discrete requirement items extracted)')
        );
    }

    if (upstreamRequirements.length === 0 && docSectionsText.length === 0) {
        return null;
    }

    const promptContextBlock = [
        '[CONNECTED SUITE UPSTREAM SPECIFICATIONS]',
        `Suite Name: "${suite.name}"`,
        `Target Slot: "${slot.slotKey}" (${slot.label || slot.category}) | Relation: ${slot.traceRelation || 'DERIVES'}`,
        '',
        'Upstream Documents & Requirements (preserve exact upstream requirement IDs verbatim):',
        ...docSectionsText,
        '',
        'Mandatory Cross-Document Traceability Rules:',
        '1. Every downstream requirement, design element, or verification test MUST trace back to one or more upstream requirement IDs above.',
        '2. Record exact upstream IDs in each item\'s "sourceId" or "source" field (and mention "[Derived from <ID>]" in rationale where applicable).',
        '3. If the target specification includes a traceability-matrix section, populate each row with "sourceReqId" matching an exact upstream ID above and "targetReqId" matching your generated ID.',
        '4. Do not invent fake upstream requirement IDs that do not appear above.'
    ].join('\n').slice(0, 14000);

    return {
        suite,
        slot,
        upstreamDocsBySlot,
        upstreamRequirements,
        promptContextBlock
    };
}

/**
 * Inspect both normalized sheet rows and raw structured sections so explicit metadata such as
 * sourceId, upstreamReqId, and traceability-matrix mappings are extracted reliably.
 */
export function collectDownstreamReqReferences(resultJson, spec) {
    const { rows } = buildRequirementSheet(resultJson || {}, spec);
    const reqMap = new Map();

    for (const row of rows) {
        if (!row.reqId || reqMap.has(row.reqId)) continue;
        reqMap.set(row.reqId, {
            reqId: row.reqId,
            text: row.description || row.title || '',
            tokens: new Set(tokenizeDomain(`${row.title || ''} ${row.description || ''} ${row.rationale || ''}`)),
            explicitUpstreamIds: new Set()
        });
    }

    const addExplicitFromItem = (reqId, item) => {
        if (!item || typeof item !== 'object') return;
        const entry = reqMap.get(reqId);
        if (!entry) return;
        const rawUpIds = item.upstreamReqIds ?? item.customAttributes?.upstreamReqIds;
        const candidates = [
            item.sourceId,
            item.source,
            item.upstreamReqId,
            item.sourceReqId,
            item.customAttributes?.sourceId,
            item.customAttributes?.upstreamReqId,
            ...(Array.isArray(rawUpIds) ? rawUpIds : (rawUpIds ? [rawUpIds] : [])),
            ...(Array.isArray(item.sourceIds) ? item.sourceIds : [])
        ].filter(Boolean);

        for (const c of candidates) {
            for (const part of String(c).split(/[,;\s]+/)) {
                const cleaned = part.trim();
                if (/^[A-Z][A-Z0-9_-]*-\d+/i.test(cleaned)) {
                    entry.explicitUpstreamIds.add(cleaned.toUpperCase());
                }
            }
        }
        const proseText = `${item.description || ''} ${item.rationale || ''} ${item.notes || ''}`;
        const match = proseText.match(DERIVED_FROM_RE);
        if (match?.[1]) {
            entry.explicitUpstreamIds.add(match[1].toUpperCase());
        }
    };

    const matrixLinks = [];
    let prefixCounter = 0;
    for (const sec of spec?.sections || []) {
        const val = resultJson?.[sec.id];
        if (!val) continue;

        if (sec.kind === 'traceability-matrix' && Array.isArray(val)) {
            for (const row of val) {
                const src = String(row?.sourceReqId || row?.sourceId || '').trim();
                const tgt = String(row?.targetReqId || row?.reqId || '').trim();
                if (src && tgt && tgt.toUpperCase() !== 'TBD') {
                    matrixLinks.push({ sourceReqId: src, targetReqId: tgt });
                }
            }
            continue;
        }

        if (sec.kind === 'requirement-group' && Array.isArray(val)) {
            val.forEach((item) => {
                const id = item?.id || item?.reqId;
                if (id) addExplicitFromItem(id, item);
            });
        } else if (sec.kind === 'feature-list' && Array.isArray(val)) {
            val.forEach((feat) => {
                (feat?.functionalRequirements || []).forEach((item) => {
                    const id = item?.id || item?.reqId;
                    if (id) addExplicitFromItem(id, item);
                });
            });
        } else if (sec.kind === 'group' && typeof val === 'object') {
            for (const field of sec.fields || []) {
                if (field.kind === 'shell-list' && Array.isArray(val[field.id])) {
                    val[field.id].forEach((item) => {
                        const id = item?.id || item?.reqId;
                        if (id) addExplicitFromItem(id, item);
                    });
                }
            }
        } else if (sec.kind === 'table' && Array.isArray(val)) {
            const firstCol = sec.columns?.[0]?.id;
            val.forEach((row) => {
                prefixCounter += 1;
                const id = (firstCol && row?.[firstCol]) || row?.id || `${spec.idPrefix || 'REQ'}-${prefixCounter}`;
                addExplicitFromItem(id, row);
            });
        }
    }

    return {
        downstreamReqs: [...reqMap.values()].map((r) => ({
            ...r,
            explicitUpstreamIds: [...r.explicitUpstreamIds]
        })),
        matrixLinks
    };
}

/**
 * Derive CrossDocRequirementTrace rows between upstream suite documents and a newly generated
 * or attached downstream analysis.
 */
export function extractCrossDocTraceCandidates({
    suiteId,
    upstreamDocsBySlot,
    downstreamAnalysis,
    slot
}) {
    if (!suiteId || !downstreamAnalysis?.resultJson || !slot?.upstreamSlots?.length) {
        return [];
    }

    const downSpec = resolveFormatSpec(downstreamAnalysis.resultJson);
    const { downstreamReqs, matrixLinks } = collectDownstreamReqReferences(downstreamAnalysis.resultJson, downSpec);
    const downstreamIdsSet = new Set(downstreamReqs.map((r) => r.reqId));
    const relationType = slot.traceRelation || 'DERIVES';

    const dedup = new Map();
    const pushTrace = (upDocId, upReqId, downReqId, upFp) => {
        const key = `${upDocId}::${upReqId}::${downstreamAnalysis.id}::${downReqId}::${relationType}`;
        if (dedup.has(key)) return;
        dedup.set(key, {
            suiteId,
            upstreamAnalysisId: upDocId,
            upstreamReqId: upReqId,
            downstreamAnalysisId: downstreamAnalysis.id,
            downstreamReqId: downReqId,
            relationType,
            isSuspect: false,
            upstreamFingerprint: upFp || null
        });
    };

    for (const upKey of slot.upstreamSlots) {
        const upDoc = upstreamDocsBySlot.get(upKey);
        if (!upDoc?.resultJson || upDoc.id === downstreamAnalysis.id) continue;

        const upSpec = resolveFormatSpec(upDoc.resultJson);
        const upReqs = extractCanonicalRequirements(upDoc.resultJson, upSpec);
        if (upReqs.length === 0) continue;

        const fingerprints = requirementFingerprints(upDoc.resultJson);
        const upByUpper = new Map(upReqs.map((r) => [String(r.reqId).toUpperCase(), r]));
        const matchedUpIds = new Set();

        // Pass 1: Traceability matrix rows pointing to upstream req IDs
        for (const m of matrixLinks) {
            const up = upByUpper.get(m.sourceReqId.toUpperCase());
            if (!up) continue;
            const resolvedDown = downstreamIdsSet.has(m.targetReqId)
                ? m.targetReqId
                : downstreamIdsSet.has(up.reqId) ? up.reqId : m.targetReqId;
            if (!resolvedDown) continue;
            pushTrace(upDoc.id, up.reqId, resolvedDown, fingerprints.get(up.reqId));
            matchedUpIds.add(up.reqId);
        }

        // Pass 2: Explicit sourceId / upstreamReqId / prose "[Derived from X]" on downstream items
        for (const dReq of downstreamReqs) {
            for (const upIdUpper of dReq.explicitUpstreamIds) {
                const up = upByUpper.get(upIdUpper);
                if (!up) continue;
                pushTrace(upDoc.id, up.reqId, dReq.reqId, fingerprints.get(up.reqId));
                matchedUpIds.add(up.reqId);
            }
        }

        // Pass 3: Strong domain token overlap fallback for upstream reqs with 0 explicit links
        for (const up of upReqs) {
            if (matchedUpIds.has(up.reqId)) continue;
            const upTokens = new Set(tokenizeDomain(`${up.groupName || ''} ${up.text || ''}`));
            if (upTokens.size < 2) continue;

            let bestScore = 0;
            let bestDown = null;
            for (const dReq of downstreamReqs) {
                let shared = 0;
                for (const tok of upTokens) {
                    if (dReq.tokens.has(tok)) shared += 1;
                }
                if (shared < 2) continue;
                const score = shared / Math.min(upTokens.size, Math.max(2, dReq.tokens.size));
                if (score >= 0.3 && score > bestScore) {
                    bestScore = score;
                    bestDown = dReq;
                }
            }
            if (bestDown) {
                pushTrace(upDoc.id, up.reqId, bestDown.reqId, fingerprints.get(up.reqId));
                matchedUpIds.add(up.reqId);
            }
        }
    }

    return [...dedup.values()];
}

/**
 * Create both incoming (upstream -> slot) and outgoing (slot -> already generated downstream slots)
 * CrossDocRequirementTrace links when a slot document is generated or attached.
 */
export async function syncSlotTracesBidirectional({
    suite,
    slotKey,
    targetAnalysis,
    client = prisma
}) {
    if (!suite || !targetAnalysis?.resultJson) return 0;

    const snapshot = suite.blueprintSnapshot || suite.nodesJson || {};
    const slots = snapshot.slots || [];
    const slot = slots.find((s) => s.slotKey === slotKey);
    if (!slot) return 0;

    const allAnalyses = [
        targetAnalysis,
        ...(suite.analyses || suite.documents || []).filter((a) => a.id !== targetAnalysis.id)
    ].filter((a) => a?.resultJson && ['COMPLETED', 'PARTIAL'].includes(a.status || 'COMPLETED'));

    const docsBySlot = latestBySlot(allAnalyses);
    docsBySlot.set(slotKey, targetAnalysis);

    const allTraceCandidates = [];

    // Incoming: upstream slots -> targetAnalysis
    if (Array.isArray(slot.upstreamSlots) && slot.upstreamSlots.length > 0) {
        allTraceCandidates.push(
            ...extractCrossDocTraceCandidates({
                suiteId: suite.id,
                upstreamDocsBySlot: docsBySlot,
                downstreamAnalysis: targetAnalysis,
                slot
            })
        );
    }

    // Outgoing: targetAnalysis -> any already-completed downstream slot whose upstreamSlots includes slotKey
    for (const downSlot of slots) {
        if (!Array.isArray(downSlot.upstreamSlots) || !downSlot.upstreamSlots.includes(slotKey)) continue;
        const downDoc = docsBySlot.get(downSlot.slotKey);
        if (!downDoc?.resultJson || downDoc.id === targetAnalysis.id) continue;
        const upMap = new Map([[slotKey, targetAnalysis]]);
        allTraceCandidates.push(
            ...extractCrossDocTraceCandidates({
                suiteId: suite.id,
                upstreamDocsBySlot: upMap,
                downstreamAnalysis: downDoc,
                slot: downSlot
            })
        );
    }

    if (allTraceCandidates.length > 0 && typeof client.crossDocRequirementTrace?.createMany === 'function') {
        await client.crossDocRequirementTrace.createMany({
            data: allTraceCandidates,
            skipDuplicates: true
        });
    }

    return allTraceCandidates.length;
}

/**
 * Called by analysisService when an analysis tied to a suite slot finishes (`COMPLETED`).
 * 1. Persists slot assignment & CrossDocRequirementTrace links
 * 2. Refreshes suspect links cleanly
 * 3. Atomically unblocks & enqueues downstream DAG slots if an active chainRun is in progress
 */
export async function syncCompletedAnalysisWithSuite({
    analysis,
    client = prisma,
    enqueueSlotFn = null
}) {
    if (!analysis?.id) return null;
    const suiteId = analysis.suiteId || analysis.metadata?.promptSettings?.suiteId || null;
    const slotKey = analysis.suiteSlotKey || analysis.metadata?.promptSettings?.suiteSlotKey || null;
    if (!suiteId || !slotKey || typeof client.analysisSuite?.findUnique !== 'function') {
        return null;
    }

    // Ensure top-level columns stay linked even when queued with older promptSettings-only payloads
    if ((!analysis.suiteId || !analysis.suiteSlotKey) && typeof client.analysis?.update === 'function') {
        await client.analysis.update({
            where: { id: analysis.id },
            data: { suiteId, suiteSlotKey: slotKey }
        }).catch(() => {});
    }

    let waveToEnqueue = [];
    let chainUserId = analysis.userId;
    let chainBrief = '';
    let chainSettings = {};
    let loadedSuite = null;

    const runInTx = async (tx) => {
        if (typeof tx.$queryRaw === 'function') {
            await tx.$queryRaw`SELECT id FROM "analysis_suites" WHERE id = ${suiteId} FOR UPDATE`.catch(() => null);
        }
        const suite = await tx.analysisSuite.findUnique({
            where: { id: suiteId },
            include: {
                analyses: {
                    orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
                    select: {
                        id: true,
                        title: true,
                        version: true,
                        status: true,
                        suiteSlotKey: true,
                        documentCategory: true,
                        resultJson: true,
                        createdAt: true
                    }
                },
                traces: true
            }
        });
        if (!suite) return null;
        loadedSuite = suite;

        const snapshot = suite.blueprintSnapshot || suite.nodesJson || {};
        const slots = Array.isArray(snapshot.slots) ? snapshot.slots.map((s) => ({ ...s })) : [];
        const targetIdx = slots.findIndex((s) => s.slotKey === slotKey);
        if (targetIdx >= 0) {
            slots[targetIdx] = {
                ...slots[targetIdx],
                status: 'COMPLETED',
                analysisId: analysis.id,
                formatId: analysis.resultJson?.formatId || slots[targetIdx].formatId,
                error: undefined
            };
        }

        const docsBySlot = latestBySlot([
            analysis,
            ...(suite.analyses || []).filter((a) => a.id !== analysis.id && a?.resultJson && ['COMPLETED', 'PARTIAL'].includes(a.status || 'COMPLETED'))
        ]);
        const completedSlotKeys = new Set(
            slots.filter((s) => s.status === 'COMPLETED' || docsBySlot.has(s.slotKey)).map((s) => s.slotKey)
        );

        let nextChainRun = snapshot.chainRun ? { ...snapshot.chainRun } : null;
        if (nextChainRun && nextChainRun.status === 'RUNNING') {
            chainUserId = nextChainRun.userId || analysis.userId;
            chainBrief = nextChainRun.systemBrief || snapshot.systemBrief || suite.description || '';
            chainSettings = nextChainRun.settings || {};
            const targets = new Set(Array.isArray(nextChainRun.targetSlotKeys) ? nextChainRun.targetSlotKeys : []);

            for (let i = 0; i < slots.length; i++) {
                const candidate = slots[i];
                if (!targets.has(candidate.slotKey)) continue;
                if (candidate.status !== 'QUEUED') continue;
                const upstreams = Array.isArray(candidate.upstreamSlots) ? candidate.upstreamSlots : [];
                if (upstreams.every((upKey) => completedSlotKeys.has(upKey))) {
                    slots[i] = { ...candidate, status: 'IN_PROGRESS', error: undefined };
                    waveToEnqueue.push(slots[i]);
                }
            }

            const stillRunning = slots.some((s) => targets.has(s.slotKey) && (s.status === 'QUEUED' || s.status === 'IN_PROGRESS'));
            if (!stillRunning) {
                const anyFailed = slots.some((s) => targets.has(s.slotKey) && (s.status === 'FAILED' || s.status === 'BLOCKED'));
                nextChainRun = {
                    ...nextChainRun,
                    status: anyFailed ? 'PARTIAL' : 'COMPLETED',
                    completedAt: new Date().toISOString()
                };
            }
        }

        if (typeof tx.analysisSuite?.update === 'function') {
            await tx.analysisSuite.update({
                where: { id: suite.id },
                data: {
                    blueprintSnapshot: {
                        ...snapshot,
                        slots,
                        ...(nextChainRun ? { chainRun: nextChainRun } : {})
                    }
                }
            });
        }

        return suite;
    };

    if (typeof client.$transaction === 'function') {
        await client.$transaction(runInTx);
    } else {
        await runInTx(client);
    }

    if (!loadedSuite) return null;

    const createdTraces = await syncSlotTracesBidirectional({
        suite: loadedSuite,
        slotKey,
        targetAnalysis: analysis,
        client
    });

    if (typeof client.crossDocRequirementTrace?.updateMany === 'function') {
        await refreshSuspectTraces({
            ...loadedSuite,
            analyses: [analysis, ...(loadedSuite.analyses || []).filter((a) => a.id !== analysis.id)]
        }).catch((err) => logger.warn({ msg: '[SuiteChain] Non-fatal suspect refresh failed', suiteId, error: err.message }));
    }

    if (waveToEnqueue.length > 0) {
        const enqueueFn = enqueueSlotFn || (async ({ slot }) => {
            const { enqueueSuiteSlotAnalysis } = await import('./suiteService.js');
            return enqueueSuiteSlotAnalysis({
                userId: chainUserId,
                suite: loadedSuite,
                slot,
                systemBrief: chainBrief,
                settings: chainSettings,
                // Later waves belong to a run that was already accepted and counted.
                chargeAllowance: false
            });
        });

        for (const nextSlot of waveToEnqueue) {
            try {
                const job = await enqueueFn({
                    suite: loadedSuite,
                    slot: nextSlot,
                    userId: chainUserId,
                    systemBrief: chainBrief,
                    settings: chainSettings
                });
                if (job?.id && typeof client.analysisSuite?.update === 'function') {
                    const fresh = await client.analysisSuite.findUnique({ where: { id: suiteId }, select: { blueprintSnapshot: true } }).catch(() => null);
                    const freshSnap = fresh?.blueprintSnapshot || {};
                    if (Array.isArray(freshSnap.slots)) {
                        const updatedSlots = freshSnap.slots.map((s) =>
                            s.slotKey === nextSlot.slotKey ? { ...s, analysisId: job.id } : s
                        );
                        await client.analysisSuite.update({
                            where: { id: suiteId },
                            data: { blueprintSnapshot: { ...freshSnap, slots: updatedSlots } }
                        }).catch(() => {});
                    }
                }
            } catch (enqueueErr) {
                logger.error({ msg: '[SuiteChain] Failed to enqueue downstream wave slot', suiteId, slotKey: nextSlot.slotKey, error: enqueueErr.message });
                await syncFailedAnalysisWithSuite({
                    analysisId: nextSlot.analysisId || null,
                    suiteId,
                    slotKey: nextSlot.slotKey,
                    reason: enqueueErr.message || 'Failed to enqueue downstream suite document',
                    client
                }).catch(() => {});
            }
        }
    }

    return { suiteId, slotKey, createdTraces, enqueuedNextWave: waveToEnqueue.map((s) => s.slotKey) };
}

/**
 * Mark a failed suite slot and transition dependent QUEUED slots to BLOCKED so active chain runs
 * terminate cleanly instead of hanging in RUNNING forever.
 */
export async function syncFailedAnalysisWithSuite({
    analysisId = null,
    suiteId = null,
    slotKey = null,
    reason = 'Generation failed',
    client = prisma
}) {
    if (!suiteId || !slotKey || typeof client.analysisSuite?.findUnique !== 'function') {
        return null;
    }

    const updateTx = async (tx) => {
        if (typeof tx.$queryRaw === 'function') {
            await tx.$queryRaw`SELECT id FROM "analysis_suites" WHERE id = ${suiteId} FOR UPDATE`.catch(() => null);
        }
        const suite = await tx.analysisSuite.findUnique({
            where: { id: suiteId },
            select: { id: true, blueprintSnapshot: true }
        });
        if (!suite?.blueprintSnapshot?.slots) return null;

        const snapshot = suite.blueprintSnapshot;
        const slots = snapshot.slots.map((s) => ({ ...s }));
        const idx = slots.findIndex((s) => s.slotKey === slotKey);
        if (idx >= 0) {
            slots[idx] = {
                ...slots[idx],
                status: 'FAILED',
                ...(analysisId ? { analysisId } : {}),
                error: String(reason).slice(0, 500)
            };
        }

        // Propagate BLOCKED to QUEUED slots reachable from the failed slot
        const failedSet = new Set([slotKey]);
        let changed = true;
        while (changed) {
            changed = false;
            for (let i = 0; i < slots.length; i++) {
                if (slots[i].status !== 'QUEUED') continue;
                if ((slots[i].upstreamSlots || []).some((u) => failedSet.has(u))) {
                    slots[i] = {
                        ...slots[i],
                        status: 'BLOCKED',
                        error: `Blocked because upstream slot "${slotKey}" failed`
                    };
                    failedSet.add(slots[i].slotKey);
                    changed = true;
                }
            }
        }

        let nextChainRun = snapshot.chainRun ? { ...snapshot.chainRun } : null;
        if (nextChainRun && nextChainRun.status === 'RUNNING') {
            const targets = new Set(Array.isArray(nextChainRun.targetSlotKeys) ? nextChainRun.targetSlotKeys : []);
            const stillRunning = slots.some((s) => targets.has(s.slotKey) && (s.status === 'QUEUED' || s.status === 'IN_PROGRESS'));
            if (!stillRunning) {
                const anySucceeded = slots.some((s) => targets.has(s.slotKey) && s.status === 'COMPLETED');
                nextChainRun = {
                    ...nextChainRun,
                    status: anySucceeded ? 'PARTIAL' : 'FAILED',
                    completedAt: new Date().toISOString()
                };
            }
        }

        await tx.analysisSuite.update({
            where: { id: suiteId },
            data: {
                blueprintSnapshot: {
                    ...snapshot,
                    slots,
                    ...(nextChainRun ? { chainRun: nextChainRun } : {})
                }
            }
        });
        return { suiteId, slotKey };
    };

    if (typeof client.$transaction === 'function') {
        return client.$transaction(updateTx);
    }
    return updateTx(client);
}
