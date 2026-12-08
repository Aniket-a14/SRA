import crypto from 'node:crypto';
import * as Y from 'yjs';
import prisma from '../config/prisma.js';
import { getRedisClient } from '../config/redis.js';
import {
    base64ToUint8,
    COLLAB_LIMITS,
    hydrateYDocFromResultJson,
    uint8ToBase64,
    validateAndApplyUntrustedUpdate
} from '../contracts/collab.js';
import { assertAnalysisAccess, resolveAnalysisAccess } from '../utils/ownership.js';
import logger from '../config/logger.js';

export const collabRoomChannel = (analysisId) => `collab:room:${analysisId}`;
const presenceTabSetKey = (analysisId) => `collab:presence-tabs:${analysisId}`;
const presenceEntryKey = (analysisId, userId, tabId) => `collab:presence:${analysisId}:${userId}:${tabId}`;

const PEER_COLORS = Object.freeze([
    '#2563EB', '#059669', '#D97706', '#7C3AED', '#DC2626', '#0891B2', '#BE185D'
]);

const colorForUser = (userId) => {
    let hash = 0;
    const str = String(userId || '');
    for (let i = 0; i < str.length; i++) hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
    return PEER_COLORS[Math.abs(hash) % PEER_COLORS.length];
};

const initialsForName = (name, fallback = '?') => {
    const clean = String(name || '').trim();
    if (!clean) return fallback;
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

export async function publishRoomEvent(analysisId, event) {
    const redis = getRedisClient();
    if (!redis || !analysisId) return;
    try {
        await redis.publish(collabRoomChannel(analysisId), JSON.stringify(event));
    } catch (err) {
        logger.warn({ msg: 'Failed publishing collaboration event', analysisId, error: err.message });
    }
}

export async function listRoomPresence(analysisId) {
    const redis = getRedisClient();
    if (!redis) return [];

    try {
        const setKey = presenceTabSetKey(analysisId);
        const members = await redis.smembers(setKey);
        if (!Array.isArray(members) || members.length === 0) return [];

        const rawValues = await Promise.all(
            members.map((composite) => {
                const idx = composite.indexOf(':');
                if (idx === -1) return Promise.resolve(null);
                const uid = composite.slice(0, idx);
                const tid = composite.slice(idx + 1);
                return redis.get(presenceEntryKey(analysisId, uid, tid));
            })
        );

        const expiredMembers = [];
        const byUser = new Map();

        members.forEach((composite, idx) => {
            const raw = rawValues[idx];
            if (!raw) {
                expiredMembers.push(composite);
                return;
            }
            try {
                const entry = JSON.parse(raw);
                const existing = byUser.get(entry.userId);
                if (!existing || entry.updatedAt > existing.updatedAt) {
                    byUser.set(entry.userId, entry);
                }
            } catch {
                expiredMembers.push(composite);
            }
        });

        if (expiredMembers.length > 0) {
            await redis.srem(setKey, ...expiredMembers).catch(() => {});
        }

        return [...byUser.values()];
    } catch (err) {
        logger.warn({ msg: 'Could not read room presence', analysisId, error: err.message });
        return [];
    }
}

async function createInitialCollabRecordTx(tx, analysis, actorUserId) {
    const initialDoc = hydrateYDocFromResultJson(
        new Y.Doc(),
        analysis.resultJson || {},
        analysis.resultJson?.formatSpecSnapshot || analysis.resultJson?.formatId || null
    );
    const bytes = Y.encodeStateAsUpdate(initialDoc);
    const created = await tx.analysisCollabDoc.create({
        data: {
            analysisId: analysis.id,
            docEpoch: crypto.randomUUID(),
            yjsState: Buffer.from(bytes),
            contentRevision: 0,
            lastEditedById: actorUserId || analysis.userId
        }
    });
    return created;
}

export async function getCollabState(userId, analysisId) {
    const { analysis, role } = await assertAnalysisAccess(analysisId, userId, 'VIEWER');

    const collab = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Analysis" WHERE id = ${analysisId} FOR UPDATE`;
        const existing = await tx.analysisCollabDoc.findUnique({ where: { analysisId } });
        if (existing) return existing;
        return await createInitialCollabRecordTx(tx, analysis, userId);
    });

    const stateBytes = new Uint8Array(collab.yjsState);
    const stateDoc = new Y.Doc();
    Y.applyUpdate(stateDoc, stateBytes);
    const stateVectorBase64 = uint8ToBase64(Y.encodeStateVector(stateDoc));
    const presence = await listRoomPresence(analysisId);

    let baselineLookupFailed = false;
    const baselineRow = typeof prisma.analysisBaseline?.findUnique === 'function'
        ? await prisma.analysisBaseline.findUnique({ where: { analysisId }, select: { state: true } }).catch(() => {
            baselineLookupFailed = true;
            return null;
        })
        : null;
    const isBaselineApproved = baselineLookupFailed || baselineRow?.state === 'APPROVED';

    return {
        analysisId,
        projectId: analysis.projectId || null,
        role,
        status: analysis.status,
        formatId: analysis.resultJson?.formatId || null,
        isFinalized: Boolean(analysis.isFinalized),
        editable: analysis.status === 'COMPLETED' && !analysis.isFinalized && !isBaselineApproved,
        docEpoch: collab.docEpoch,
        contentRevision: collab.contentRevision,
        stateBase64: uint8ToBase64(stateBytes),
        stateVectorBase64,
        projectedResultJson: analysis.resultJson || {},
        presence
    };
}

export async function getCollabDelta(userId, analysisId, { docEpoch, stateVectorBase64 } = {}) {
    const { analysis, role } = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
    let collab = await prisma.analysisCollabDoc.findUnique({ where: { analysisId } });
    if (!collab) {
        collab = await prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM "Analysis" WHERE id = ${analysisId} FOR UPDATE`;
            const found = await tx.analysisCollabDoc.findUnique({ where: { analysisId } });
            return found || await createInitialCollabRecordTx(tx, analysis, userId);
        });
    }

    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(collab.yjsState));
    let deltaBaselineFailed = false;
    const baselineRow = typeof prisma.analysisBaseline?.findUnique === 'function'
        ? await prisma.analysisBaseline.findUnique({ where: { analysisId }, select: { state: true } }).catch(() => {
            deltaBaselineFailed = true;
            return null;
        })
        : null;
    const editable = analysis.status === 'COMPLETED' && !analysis.isFinalized && !deltaBaselineFailed && baselineRow?.state !== 'APPROVED';

    if (!stateVectorBase64 || (docEpoch && docEpoch !== collab.docEpoch)) {
        const stateBase64 = uint8ToBase64(new Uint8Array(collab.yjsState));
        return {
            fullSync: true,
            role,
            isFinalized: Boolean(analysis.isFinalized),
            editable,
            docEpoch: collab.docEpoch,
            contentRevision: collab.contentRevision,
            stateBase64,
            updateBase64: stateBase64,
            serverStateVectorBase64: uint8ToBase64(Y.encodeStateVector(doc))
        };
    }

    const clientVector = base64ToUint8(stateVectorBase64);
    const diff = Y.encodeStateAsUpdate(doc, clientVector);
    const deltaBase64 = uint8ToBase64(diff);
    return {
        fullSync: false,
        role,
        isFinalized: Boolean(analysis.isFinalized),
        editable,
        docEpoch: collab.docEpoch,
        contentRevision: collab.contentRevision,
        deltaBase64,
        updateBase64: deltaBase64,
        serverStateVectorBase64: uint8ToBase64(Y.encodeStateVector(doc))
    };
}

export async function applyCollabSync(userId, analysisId, { docEpoch, clientRequestId, updateBase64, stateVectorBase64 }) {
    const incomingBytes = base64ToUint8(updateBase64);
    if (incomingBytes.byteLength > COLLAB_LIMITS.MAX_UPDATE_BYTES) {
        const err = new Error('Collaborative update exceeds 256 KB limit');
        err.statusCode = 413;
        throw err;
    }

    const txResult = await prisma.$transaction(async (tx) => {
        const lockedRows = await tx.$queryRaw`
            SELECT id, "userId", "projectId", status, "isFinalized", "resultJson"
            FROM "Analysis"
            WHERE id = ${analysisId}
            FOR UPDATE
        `;
        const locked = lockedRows?.[0];
        if (!locked) {
            const err = new Error('Analysis not found');
            err.statusCode = 404;
            throw err;
        }

        const access = await resolveAnalysisAccess(analysisId, userId, tx);
        if (!access) {
            const err = new Error('Analysis not found');
            err.statusCode = 404;
            throw err;
        }
        if (access.role === 'VIEWER') {
            const err = new Error('Viewers cannot edit this document');
            err.statusCode = 403;
            err.code = 'FORBIDDEN';
            throw err;
        }
        if (locked.isFinalized) {
            const err = new Error('Analysis is finalized and read-only');
            err.statusCode = 409;
            err.code = 'ANALYSIS_FINALIZED';
            throw err;
        }
        if (typeof tx.analysisBaseline?.findUnique === 'function') {
            const baseline = await tx.analysisBaseline.findUnique({
                where: { analysisId },
                select: { state: true }
            });
            if (baseline?.state === 'APPROVED') {
                const err = new Error('Approved baselines are immutable and read-only');
                err.statusCode = 409;
                err.code = 'BASELINE_APPROVED';
                throw err;
            }
        }
        if (locked.status !== 'COMPLETED') {
            const err = new Error('Collaborative editing is available only after generation completes');
            err.statusCode = 409;
            err.code = 'NOT_COLLABORATIVE';
            throw err;
        }

        let collab = await tx.analysisCollabDoc.findUnique({ where: { analysisId } });
        if (!collab) {
            collab = await createInitialCollabRecordTx(tx, locked, userId);
        }

        if (collab.docEpoch !== docEpoch) {
            const err = new Error('Document epoch changed. Resynchronizing...');
            err.statusCode = 409;
            err.code = 'EPOCH_MISMATCH';
            err.details = { docEpoch: collab.docEpoch, contentRevision: collab.contentRevision };
            throw err;
        }

        const existingReceipt = typeof tx?.collabSyncReceipt?.findUnique === 'function'
            ? await tx.collabSyncReceipt.findUnique({
                where: {
                    collabDocId_clientRequestId: {
                        collabDocId: collab.id,
                        clientRequestId
                    }
                }
            })
            : null;

        if (existingReceipt || collab.lastSyncedReqId === clientRequestId) {
            const currentDoc = new Y.Doc();
            Y.applyUpdate(currentDoc, new Uint8Array(collab.yjsState));
            const serverVector = Y.encodeStateVector(currentDoc);
            const missingUpdateBase64 = stateVectorBase64
                ? uint8ToBase64(Y.encodeStateAsUpdate(currentDoc, base64ToUint8(stateVectorBase64)))
                : null;
            return {
                duplicate: true,
                docEpoch: existingReceipt?.docEpoch || collab.docEpoch,
                contentRevision: existingReceipt?.contentRevision ?? collab.contentRevision,
                serverStateVectorBase64: uint8ToBase64(serverVector),
                missingUpdateBase64
            };
        }

        const { doc: mergedDoc, stateBytes, stateVector, projectedResultJson } = validateAndApplyUntrustedUpdate(
            new Uint8Array(collab.yjsState),
            incomingBytes,
            locked.resultJson || {},
            locked.resultJson?.formatSpecSnapshot || locked.resultJson?.formatId || null
        );

        const nextRevision = collab.contentRevision + 1;
        await tx.analysisCollabDoc.update({
            where: { id: collab.id },
            data: {
                yjsState: Buffer.from(stateBytes),
                contentRevision: nextRevision,
                lastSyncedReqId: clientRequestId,
                lastEditedById: userId
            }
        });

        if (typeof tx?.collabSyncReceipt?.create === 'function') {
            await tx.collabSyncReceipt.create({
                data: {
                    collabDocId: collab.id,
                    docEpoch: collab.docEpoch,
                    clientRequestId,
                    contentRevision: nextRevision
                }
            });
        }

        await tx.analysis.update({
            where: { id: analysisId },
            data: {
                resultJson: projectedResultJson,
                stateVersion: { increment: 1 }
            }
        });

        const missingUpdateBase64 = stateVectorBase64
            ? uint8ToBase64(Y.encodeStateAsUpdate(mergedDoc, base64ToUint8(stateVectorBase64)))
            : null;

        return {
            duplicate: false,
            docEpoch: collab.docEpoch,
            contentRevision: nextRevision,
            serverStateVectorBase64: uint8ToBase64(stateVector),
            missingUpdateBase64
        };
    });

    if (!txResult.duplicate) {
        await publishRoomEvent(analysisId, {
            type: 'revision_hint',
            docEpoch: txResult.docEpoch,
            contentRevision: txResult.contentRevision,
            actorId: userId
        });
    }

    return txResult;
}

export async function updateTabPresence(
    userId,
    analysisId,
    {
        tabId,
        activeSectionId = null,
        editingLabel = null,
        fieldPath = null,
        selectionStartRelBase64 = null,
        selectionEndRelBase64 = null,
        status = 'viewing'
    }
) {
    const { role } = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
    const redis = getRedisClient();
    if (!redis) return { peers: [] };

    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, name: true }
    });

    const isViewer = role === 'VIEWER';
    const payload = {
        userId,
        name: user?.name || 'Collaborator',
        initials: initialsForName(user?.name, 'C'),
        color: colorForUser(userId),
        role,
        tabId,
        activeSectionId: activeSectionId || null,
        editingLabel: editingLabel || null,
        fieldPath: isViewer ? null : (fieldPath || null),
        selectionStartRelBase64: isViewer ? null : (selectionStartRelBase64 || null),
        selectionEndRelBase64: isViewer ? null : (selectionEndRelBase64 || null),
        status: isViewer ? 'viewing' : status,
        updatedAt: Date.now()
    };

    const setKey = presenceTabSetKey(analysisId);
    const entryKey = presenceEntryKey(analysisId, userId, tabId);
    await redis.set(entryKey, JSON.stringify(payload), 'EX', COLLAB_LIMITS.PRESENCE_TTL_SEC);
    await redis.sadd(setKey, `${userId}:${tabId}`);
    await redis.expire(setKey, COLLAB_LIMITS.PRESENCE_TTL_SEC * 4);

    const peers = await listRoomPresence(analysisId);
    await publishRoomEvent(analysisId, {
        type: 'presence',
        peers
    });

    return { peers };
}

/**
 * Re-hydrate the collaborative CRDT snapshot and rotate docEpoch after a full-document
 * REST update so active browser clients detect EPOCH_MISMATCH and fetch the new baseline.
 */
export async function resetCollabEpochTx(tx, analysisId, resultJson, actorUserId) {
    if (typeof tx?.analysisCollabDoc?.findUnique !== 'function') return null;
    const existing = await tx.analysisCollabDoc.findUnique({
        where: { analysisId },
        select: { id: true, contentRevision: true }
    });
    const hydrated = hydrateYDocFromResultJson(
        new Y.Doc(),
        resultJson || {},
        resultJson?.formatSpecSnapshot || resultJson?.formatId || null
    );
    const nextEpoch = crypto.randomUUID();
    const stateBuffer = Buffer.from(Y.encodeStateAsUpdate(hydrated));
    if (typeof tx?.analysisComment?.updateMany === 'function') {
        await tx.analysisComment.updateMany({
            where: {
                analysisId,
                status: 'OPEN',
                anchorStartRel: { not: null },
                anchorEpoch: { not: nextEpoch }
            },
            data: { status: 'ORPHANED' }
        });
    }
    if (!existing) {
        return await tx.analysisCollabDoc.create({
            data: {
                analysisId,
                docEpoch: nextEpoch,
                yjsState: stateBuffer,
                contentRevision: 1,
                lastEditedById: actorUserId || null
            }
        });
    }
    return await tx.analysisCollabDoc.update({
        where: { id: existing.id },
        data: {
            docEpoch: nextEpoch,
            yjsState: stateBuffer,
            contentRevision: existing.contentRevision + 1,
            lastSyncedReqId: null,
            lastEditedById: actorUserId || null
        }
    });
}
