"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Y from "yjs";
import {
    applyChangedResultSectionsToYDoc,
    base64ToUint8,
    COLLAB_LIMITS,
    hasMinimumRole,
    hydrateYDocFromResultJson,
    type ProjectRole,
    uint8ToBase64,
    yDocToResultJson,
} from "@/lib/contracts/collab";
import { resolveFormatId } from "@/lib/formats";
import { readSSEStream } from "@/lib/sse";
import type { Analysis, AnalysisResult } from "@/types/analysis";
import {
    type AuthFetch,
    type CollabPeer,
    CollabApiError,
    fetchCollabDelta,
    fetchCollabState,
    sendCollabPresence,
    syncCollabUpdate,
} from "./collab-api";
import {
    clearPendingCollabDraft,
    loadPendingCollabDraft,
    savePendingCollabDraft,
    type PendingCollabDraft,
} from "./pending-queue";

export const COLLAB_LOCAL_ORIGIN = "sra:local";
export const COLLAB_REMOTE_ORIGIN = "sra:remote";

export type CollabSyncStatus =
    | "connecting"
    | "live"
    | "syncing"
    | "offline"
    | "readonly"
    | "finalized";

export interface UseCollabDocumentOptions {
    analysisId: string | null | undefined;
    token: string | null | undefined;
    authFetch: AuthFetch;
    enabled: boolean;
    baseAnalysis: Analysis;
    onHeadChanged?: (newAnalysisId: string) => void;
    onFinalized?: () => void;
    onAccessRevoked?: () => void;
    onErrorMessage?: (message: string) => void;
}

export interface CollabCursorSelection {
    fieldPath: string;
    selectionStartRelBase64?: string | null;
    selectionEndRelBase64?: string | null;
}

export interface UseCollabDocumentResult {
    doc: Y.Doc | null;
    liveResult: AnalysisResult;
    role: ProjectRole;
    canEdit: boolean;
    isFinalized: boolean;
    syncStatus: CollabSyncStatus;
    peers: CollabPeer[];
    docEpoch: string | null;
    contentRevision: number;
    hasUnsyncedChanges: boolean;
    hasRecoveryDraft: boolean;
    canUndo: boolean;
    canRedo: boolean;
    undo: () => void;
    redo: () => void;
    flushNow: () => Promise<{ contentRevision: number }>;
    reapplyRecoveryDraft: () => void;
    discardRecoveryDraft: () => void;
    setActiveSection: (
        sectionId: string | null,
        editingLabel?: string | null,
        cursor?: CollabCursorSelection | null,
    ) => void;
    latestVersionId: string | null;
    commentsVersion: number;
}

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL;

function generateTabId(): string {
    if (typeof window !== "undefined" && window.crypto?.randomUUID) {
        return `tab_${window.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    }
    return `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function generateRequestId(): string {
    if (typeof window !== "undefined" && window.crypto?.randomUUID) {
        return `req_${window.crypto.randomUUID()}`;
    }
    return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function useCollabDocument({
    analysisId,
    token,
    authFetch,
    enabled,
    baseAnalysis,
    onHeadChanged,
    onFinalized,
    onAccessRevoked,
    onErrorMessage,
}: UseCollabDocumentOptions): UseCollabDocumentResult {
    const formatId = resolveFormatId(baseAnalysis);
    const tabIdRef = useRef<string>(generateTabId());
    const docRef = useRef<Y.Doc | null>(null);
    const undoManagerRef = useRef<Y.UndoManager | null>(null);
    const baseResultRef = useRef<AnalysisResult>(baseAnalysis);
    const docEpochRef = useRef<string | null>(null);
    const contentRevisionRef = useRef<number>(0);
    const lastSyncedVectorRef = useRef<Uint8Array | null>(null);
    const activeSectionRef = useRef<{
        sectionId: string | null;
        editingLabel: string | null;
        fieldPath: string | null;
        selectionStartRelBase64: string | null;
        selectionEndRelBase64: string | null;
    }>({
        sectionId: null,
        editingLabel: null,
        fieldPath: null,
        selectionStartRelBase64: null,
        selectionEndRelBase64: null,
    });

    const dirtyRef = useRef(false);
    const cleanBaselineSnapshotRef = useRef<Record<string, unknown> | null>(null);
    const recoveryDraftRef = useRef<PendingCollabDraft | null>(null);
    const syncInFlightRef = useRef<Promise<{ contentRevision: number }> | null>(null);
    const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const sseConnectedRef = useRef(false);
    const mountedRef = useRef(true);

    const onHeadChangedRef = useRef(onHeadChanged);
    const onFinalizedRef = useRef(onFinalized);
    const onAccessRevokedRef = useRef(onAccessRevoked);
    const onErrorMessageRef = useRef(onErrorMessage);
    useEffect(() => {
        onHeadChangedRef.current = onHeadChanged;
        onFinalizedRef.current = onFinalized;
        onAccessRevokedRef.current = onAccessRevoked;
        onErrorMessageRef.current = onErrorMessage;
    }, [onHeadChanged, onFinalized, onAccessRevoked, onErrorMessage]);

    const [docState, setDocState] = useState<Y.Doc | null>(null);
    const [liveResult, setLiveResult] = useState<AnalysisResult>(baseAnalysis);
    const [role, setRole] = useState<ProjectRole>("OWNER");
    const [isFinalizedRemote, setIsFinalizedRemote] = useState<boolean>(!!baseAnalysis.isFinalized);
    const [syncStatus, setSyncStatus] = useState<CollabSyncStatus>(
        baseAnalysis.isFinalized ? "finalized" : "connecting",
    );
    const [peers, setPeers] = useState<CollabPeer[]>([]);
    const [docEpoch, setDocEpoch] = useState<string | null>(null);
    const [contentRevision, setContentRevision] = useState<number>(0);
    const [hasUnsyncedChanges, setHasUnsyncedChanges] = useState(false);
    const [hasRecoveryDraft, setHasRecoveryDraft] = useState(false);
    const [canUndo, setCanUndo] = useState(false);
    const [canRedo, setCanRedo] = useState(false);
    const [latestVersionId, setLatestVersionId] = useState<string | null>(null);
    const [commentsVersion, setCommentsVersion] = useState(0);
    const [streamAttempt, setStreamAttempt] = useState(0);

    useEffect(() => {
        baseResultRef.current = baseAnalysis;
    }, [baseAnalysis]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const isFinalized = Boolean(baseAnalysis.isFinalized || isFinalizedRemote);
    const canEdit = Boolean(enabled && !isFinalized && hasMinimumRole(role, "EDITOR"));

    const refreshProjection = useCallback(() => {
        const doc = docRef.current;
        if (!doc || !mountedRef.current) return;
        const projected = yDocToResultJson(
            doc,
            baseResultRef.current as unknown as Record<string, unknown>,
            formatId,
        ) as unknown as AnalysisResult;
        setLiveResult(projected);
    }, [formatId]);

    const updateUndoFlags = useCallback(() => {
        const um = undoManagerRef.current;
        if (!um || !mountedRef.current) return;
        setCanUndo(um.undoStack.length > 0);
        setCanRedo(um.redoStack.length > 0);
    }, []);

    const persistDirtySnapshot = useCallback(
        (doc: Y.Doc, epoch: string, baseRev: number) => {
            if (!analysisId) return null;
            const baseVec = lastSyncedVectorRef.current || undefined;
            const diffBytes = baseVec ? Y.encodeStateAsUpdate(doc, baseVec) : Y.encodeStateAsUpdate(doc);
            if (diffBytes.byteLength === 0) return null;
            const recoveredResultJson = yDocToResultJson(
                doc,
                baseResultRef.current as unknown as Record<string, unknown>,
                formatId,
            );
            const draft: PendingCollabDraft = {
                analysisId,
                docEpoch: epoch,
                baseContentRevision: baseRev,
                updateBase64: uint8ToBase64(diffBytes),
                baselineResultJson: cleanBaselineSnapshotRef.current
                    ?? (baseResultRef.current as unknown as Record<string, unknown>),
                recoveredResultJson,
                savedAt: Date.now(),
            };
            savePendingCollabDraft(draft);
            return draft;
        },
        [analysisId, formatId],
    );

    const applyServerBaseline = useCallback(
        (payload: {
            role: ProjectRole;
            isFinalized: boolean;
            docEpoch: string;
            contentRevision: number;
            stateBase64: string;
            stateVectorBase64: string;
            peers: CollabPeer[];
        }) => {
            if (!mountedRef.current) return;
            const prevDoc = docRef.current;
            const prevEpoch = docEpochRef.current;
            const shouldResetDoc = !prevDoc || (prevEpoch !== null && prevEpoch !== payload.docEpoch);

            // Preserve any unacknowledged local edits before tearing down a previous epoch's Y.Doc.
            let stashedCrossEpochDraft: PendingCollabDraft | null = null;
            if (shouldResetDoc && prevDoc && prevEpoch && dirtyRef.current) {
                stashedCrossEpochDraft = persistDirtySnapshot(prevDoc, prevEpoch, contentRevisionRef.current);
            }

            let doc = prevDoc;
            if (shouldResetDoc || !doc) {
                undoManagerRef.current?.destroy();
                prevDoc?.destroy();
                doc = new Y.Doc();
                if (payload.stateBase64) {
                    Y.applyUpdate(doc, base64ToUint8(payload.stateBase64), COLLAB_REMOTE_ORIGIN);
                } else {
                    hydrateYDocFromResultJson(
                        doc,
                        baseResultRef.current as unknown as Record<string, unknown>,
                        formatId,
                        COLLAB_REMOTE_ORIGIN,
                    );
                }
                docRef.current = doc;
                const srsMap = doc.getMap("srs");
                const metaMap = doc.getMap("meta");
                const um = new Y.UndoManager([srsMap, metaMap], {
                    trackedOrigins: new Set([COLLAB_LOCAL_ORIGIN]),
                });
                um.on("stack-item-added", updateUndoFlags);
                um.on("stack-item-popped", updateUndoFlags);
                undoManagerRef.current = um;
                setDocState(doc);
            } else if (payload.stateBase64) {
                Y.applyUpdate(doc, base64ToUint8(payload.stateBase64), COLLAB_REMOTE_ORIGIN);
            }

            docEpochRef.current = payload.docEpoch;
            contentRevisionRef.current = payload.contentRevision;
            lastSyncedVectorRef.current = payload.stateVectorBase64
                ? base64ToUint8(payload.stateVectorBase64)
                : Y.encodeStateVector(doc);

            const storedDraft = stashedCrossEpochDraft
                || (analysisId ? loadPendingCollabDraft(analysisId) : null);
            let restoredDirty = false;
            if (storedDraft) {
                if (storedDraft.docEpoch === payload.docEpoch && !payload.isFinalized && hasMinimumRole(payload.role, "EDITOR")) {
                    try {
                        Y.applyUpdate(doc, base64ToUint8(storedDraft.updateBase64), COLLAB_LOCAL_ORIGIN);
                        restoredDirty = true;
                        recoveryDraftRef.current = null;
                        setHasRecoveryDraft(false);
                    } catch {
                        recoveryDraftRef.current = storedDraft;
                        setHasRecoveryDraft(true);
                    }
                } else if (storedDraft.docEpoch !== payload.docEpoch && !payload.isFinalized && hasMinimumRole(payload.role, "EDITOR")) {
                    recoveryDraftRef.current = storedDraft;
                    setHasRecoveryDraft(true);
                    restoredDirty = true;
                } else {
                    recoveryDraftRef.current = null;
                    setHasRecoveryDraft(false);
                    if (analysisId) clearPendingCollabDraft(analysisId);
                }
            } else {
                recoveryDraftRef.current = null;
                setHasRecoveryDraft(false);
            }

            dirtyRef.current = restoredDirty;

            setRole(payload.role);
            setIsFinalizedRemote(payload.isFinalized);
            setDocEpoch(payload.docEpoch);
            setContentRevision(payload.contentRevision);
            setHasUnsyncedChanges(restoredDirty);
            setPeers(Array.isArray(payload.peers) ? payload.peers : []);

            if (payload.isFinalized) {
                setSyncStatus("finalized");
            } else if (!hasMinimumRole(payload.role, "EDITOR")) {
                setSyncStatus("readonly");
            } else if (restoredDirty) {
                setSyncStatus("syncing");
            } else {
                setSyncStatus("live");
            }

            refreshProjection();
            if (!restoredDirty) {
                cleanBaselineSnapshotRef.current = yDocToResultJson(
                    doc,
                    baseResultRef.current as unknown as Record<string, unknown>,
                    formatId,
                );
            }
            updateUndoFlags();
        },
        [analysisId, formatId, persistDirtySnapshot, refreshProjection, updateUndoFlags],
    );

    const loadState = useCallback(async () => {
        if (!analysisId || !token || !enabled) return;
        const state = await fetchCollabState(analysisId, token, authFetch);
        applyServerBaseline(state);
    }, [analysisId, token, enabled, authFetch, applyServerBaseline]);

    const syncRemoteDelta = useCallback(async () => {
        if (!analysisId || !token || !enabled || !docRef.current) return;
        try {
            const localVector = Y.encodeStateVector(docRef.current);
            const delta = await fetchCollabDelta(
                analysisId,
                uint8ToBase64(localVector),
                token,
                authFetch,
            );
            if (!mountedRef.current || !docRef.current) return;
            if (docEpochRef.current && delta.docEpoch !== docEpochRef.current) {
                await loadState();
                return;
            }
            if (delta.updateBase64) {
                Y.applyUpdate(docRef.current, base64ToUint8(delta.updateBase64), COLLAB_REMOTE_ORIGIN);
            }
            contentRevisionRef.current = delta.contentRevision;
            setContentRevision(delta.contentRevision);
            if (!dirtyRef.current && delta.serverStateVectorBase64) {
                lastSyncedVectorRef.current = base64ToUint8(delta.serverStateVectorBase64);
            }
            refreshProjection();
        } catch (err) {
            if (err instanceof CollabApiError && err.status === 404 && err.isApiError) {
                onAccessRevokedRef.current?.();
            }
        }
    }, [analysisId, token, enabled, authFetch, loadState, refreshProjection]);

    const flushNow = useCallback(async (): Promise<{ contentRevision: number }> => {
        if (flushTimerRef.current) {
            clearTimeout(flushTimerRef.current);
            flushTimerRef.current = null;
        }
        if (syncInFlightRef.current) {
            await syncInFlightRef.current.catch(() => {});
        }
        const doc = docRef.current;
        const epoch = docEpochRef.current;
        if (!analysisId || !token || !enabled || !doc || !epoch || !dirtyRef.current) {
            return { contentRevision: contentRevisionRef.current };
        }
        if (!hasMinimumRole(role, "EDITOR") || isFinalized) {
            return { contentRevision: contentRevisionRef.current };
        }

        const runSync = async (): Promise<{ contentRevision: number }> => {
            setSyncStatus("syncing");
            const clientVector = Y.encodeStateVector(doc);
            const baseVector = lastSyncedVectorRef.current || undefined;
            const updateBytes = baseVector
                ? Y.encodeStateAsUpdate(doc, baseVector)
                : Y.encodeStateAsUpdate(doc);

            if (updateBytes.byteLength === 0) {
                dirtyRef.current = false;
                clearPendingCollabDraft(analysisId);
                if (mountedRef.current) {
                    setHasUnsyncedChanges(false);
                    setSyncStatus("live");
                }
                return { contentRevision: contentRevisionRef.current };
            }

            savePendingCollabDraft({
                analysisId,
                docEpoch: epoch,
                baseContentRevision: contentRevisionRef.current,
                updateBase64: uint8ToBase64(updateBytes),
                savedAt: Date.now(),
            });

            try {
                dirtyRef.current = false;
                const res = await syncCollabUpdate(
                    analysisId,
                    {
                        docEpoch: epoch,
                        clientRequestId: generateRequestId(),
                        updateBase64: uint8ToBase64(updateBytes),
                        stateVectorBase64: uint8ToBase64(clientVector),
                    },
                    token,
                    authFetch,
                );
                if (!mountedRef.current) {
                    clearPendingCollabDraft(analysisId);
                    return { contentRevision: res.contentRevision };
                }

                if (res.missingUpdateBase64) {
                    Y.applyUpdate(doc, base64ToUint8(res.missingUpdateBase64), COLLAB_REMOTE_ORIGIN);
                    refreshProjection();
                }
                lastSyncedVectorRef.current = base64ToUint8(res.serverStateVectorBase64);
                contentRevisionRef.current = res.contentRevision;
                setContentRevision(res.contentRevision);
                if (!dirtyRef.current) {
                    clearPendingCollabDraft(analysisId);
                    cleanBaselineSnapshotRef.current = yDocToResultJson(
                        doc,
                        baseResultRef.current as unknown as Record<string, unknown>,
                        formatId,
                    );
                    setHasUnsyncedChanges(false);
                    setSyncStatus("live");
                } else {
                    persistDirtySnapshot(doc, epoch, res.contentRevision);
                }
                return { contentRevision: res.contentRevision };
            } catch (err) {
                if (err instanceof CollabApiError) {
                    if (err.code === "EPOCH_MISMATCH") {
                        dirtyRef.current = true;
                        await loadState();
                        onErrorMessageRef.current?.("Document baseline was refreshed. Your unacknowledged edits were preserved for recovery.");
                        return { contentRevision: contentRevisionRef.current };
                    }
                    if (err.code === "ANALYSIS_FINALIZED" || err.status === 409) {
                        setIsFinalizedRemote(true);
                        setSyncStatus("finalized");
                        onFinalizedRef.current?.();
                        return { contentRevision: contentRevisionRef.current };
                    }
                    if (err.status === 403) {
                        setRole("VIEWER");
                        setSyncStatus("readonly");
                        onErrorMessageRef.current?.(err.message);
                        return { contentRevision: contentRevisionRef.current };
                    }
                }
                dirtyRef.current = true;
                persistDirtySnapshot(doc, epoch, contentRevisionRef.current);
                if (mountedRef.current) {
                    setHasUnsyncedChanges(true);
                    setSyncStatus("offline");
                }
                return { contentRevision: contentRevisionRef.current };
            }
        };

        const promise = runSync().finally(() => {
            syncInFlightRef.current = null;
        });
        syncInFlightRef.current = promise;
        return promise;
    }, [analysisId, token, enabled, role, isFinalized, formatId, authFetch, loadState, persistDirtySnapshot, refreshProjection]);

    // Flush restored matching-epoch draft automatically after hydration
    useEffect(() => {
        if (!docState || !enabled || !canEdit) return;
        if (dirtyRef.current && !recoveryDraftRef.current) {
            void flushNow();
        }
    }, [docState, enabled, canEdit, flushNow]);

    // Retry pending writes when browser connectivity returns or periodic offline backoff fires
    useEffect(() => {
        if (!enabled || !canEdit || !analysisId || !token) return;
        const onOnline = () => {
            if (dirtyRef.current && !recoveryDraftRef.current) {
                void flushNow();
            }
            void syncRemoteDelta();
        };
        const retryTimer = setInterval(() => {
            if (dirtyRef.current && !recoveryDraftRef.current && !syncInFlightRef.current) {
                void flushNow();
            }
        }, 5_000);
        window.addEventListener("online", onOnline);
        return () => {
            clearInterval(retryTimer);
            window.removeEventListener("online", onOnline);
        };
    }, [enabled, canEdit, analysisId, token, flushNow, syncRemoteDelta]);

    const reapplyRecoveryDraft = useCallback(() => {
        const draft = recoveryDraftRef.current;
        const doc = docRef.current;
        if (!draft || !doc || !canEdit) return;
        try {
            if (draft.recoveredResultJson) {
                applyChangedResultSectionsToYDoc(
                    doc,
                    draft.baselineResultJson || {},
                    draft.recoveredResultJson,
                    formatId,
                    COLLAB_LOCAL_ORIGIN,
                );
            } else {
                const temp = new Y.Doc();
                Y.applyUpdate(temp, base64ToUint8(draft.updateBase64));
                const recoveredProjection = yDocToResultJson(
                    temp,
                    baseResultRef.current as unknown as Record<string, unknown>,
                    formatId,
                );
                temp.destroy();
                applyChangedResultSectionsToYDoc(
                    doc,
                    baseResultRef.current as unknown as Record<string, unknown>,
                    recoveredProjection,
                    formatId,
                    COLLAB_LOCAL_ORIGIN,
                );
            }
            recoveryDraftRef.current = null;
            setHasRecoveryDraft(false);
            dirtyRef.current = true;
            setHasUnsyncedChanges(true);
            refreshProjection();
            void flushNow();
        } catch {
            onErrorMessageRef.current?.("Could not merge buffered offline edits onto the updated baseline.");
        }
    }, [canEdit, formatId, refreshProjection, flushNow]);

    const discardRecoveryDraft = useCallback(() => {
        recoveryDraftRef.current = null;
        setHasRecoveryDraft(false);
        dirtyRef.current = false;
        setHasUnsyncedChanges(false);
        if (analysisId) clearPendingCollabDraft(analysisId);
    }, [analysisId]);

    // Wire local Yjs observer -> React projection + debounced sync flush
    useEffect(() => {
        const doc = docState;
        if (!doc) return;
        const onUpdate = (_update: Uint8Array, origin: unknown) => {
            if (origin === COLLAB_LOCAL_ORIGIN || origin === undoManagerRef.current) {
                dirtyRef.current = true;
                setHasUnsyncedChanges(true);
                if (docEpochRef.current) {
                    persistDirtySnapshot(doc, docEpochRef.current, contentRevisionRef.current);
                }
                refreshProjection();
                updateUndoFlags();
                if (flushTimerRef.current) clearTimeout(flushTimerRef.current);
                flushTimerRef.current = setTimeout(() => {
                    void flushNow();
                }, 300);
            }
        };
        doc.on("update", onUpdate);
        return () => {
            doc.off("update", onUpdate);
        };
    }, [docState, persistDirtySnapshot, refreshProjection, updateUndoFlags, flushNow]);

    // Initial state hydration
    useEffect(() => {
        if (!enabled || !analysisId || !token) return;
        let cancelled = false;
        (async () => {
            try {
                await loadState();
            } catch (err) {
                if (cancelled || !mountedRef.current) return;
                if (err instanceof CollabApiError && err.status === 404 && err.isApiError) {
                    onAccessRevokedRef.current?.();
                } else {
                    setSyncStatus("offline");
                }
            }
        })();
        return () => {
            cancelled = true;
            if (flushTimerRef.current) {
                clearTimeout(flushTimerRef.current);
                flushTimerRef.current = null;
            }
            undoManagerRef.current?.destroy();
            undoManagerRef.current = null;
            docRef.current?.destroy();
            docRef.current = null;
            docEpochRef.current = null;
            sseConnectedRef.current = false;
            setDocState(null);
        };
    }, [enabled, analysisId, token, loadState]);

    // Authenticated SSE stream for revision hints, presence, epoch resets, and revocations
    useEffect(() => {
        if (!enabled || !analysisId || !token) return;
        const controller = new AbortController();
        let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
        let retries = 0;

        const scheduleReconnect = (delayOverride?: number) => {
            if (controller.signal.aborted) return;
            const delay = delayOverride ?? Math.min(1500 * 2 ** retries, 20_000);
            retries += 1;
            reconnectTimer = setTimeout(() => setStreamAttempt((n) => n + 1), delay);
        };

        (async () => {
            try {
                const res = await authFetch(`${BACKEND_URL}/collab/${analysisId}/stream`, {
                    headers: { Authorization: `Bearer ${token}` },
                    signal: controller.signal,
                });
                if (!res.ok) {
                    sseConnectedRef.current = false;
                    if (res.status === 404 || res.status === 403) {
                        if (res.status === 404) {
                            const errBody = await res.json().catch(() => null);
                            if (errBody) onAccessRevokedRef.current?.();
                        }
                        return;
                    }
                    scheduleReconnect();
                    return;
                }

                sseConnectedRef.current = true;
                retries = 0;

                await readSSEStream(
                    res,
                    (raw) => {
                        const evt = raw as {
                            type?: string;
                            docEpoch?: string;
                            contentRevision?: number;
                            peers?: CollabPeer[];
                            newAnalysisId?: string;
                            role?: ProjectRole;
                            userId?: string;
                        };
                        switch (evt.type) {
                            case "connected":
                                if (Array.isArray(evt.peers)) setPeers(evt.peers);
                                if (
                                    typeof evt.contentRevision === "number" &&
                                    evt.contentRevision > contentRevisionRef.current
                                ) {
                                    void syncRemoteDelta();
                                }
                                break;
                            case "presence":
                                if (Array.isArray(evt.peers)) setPeers(evt.peers);
                                break;
                            case "revision_hint":
                                if (evt.docEpoch && docEpochRef.current && evt.docEpoch !== docEpochRef.current) {
                                    void loadState();
                                } else if (
                                    typeof evt.contentRevision === "number" &&
                                    evt.contentRevision > contentRevisionRef.current
                                ) {
                                    void syncRemoteDelta();
                                }
                                break;
                            case "epoch_reset":
                                void loadState();
                                setCommentsVersion((v) => v + 1);
                                break;
                            case "comments_changed":
                                setCommentsVersion((v) => v + 1);
                                break;
                            case "head_changed":
                                if (evt.newAnalysisId) {
                                    setLatestVersionId(evt.newAnalysisId);
                                    onHeadChangedRef.current?.(evt.newAnalysisId);
                                }
                                break;
                            case "finalized":
                                setIsFinalizedRemote(true);
                                setSyncStatus("finalized");
                                onFinalizedRef.current?.();
                                break;
                            case "role_changed":
                                void loadState();
                                break;
                            case "access_revoked":
                                sseConnectedRef.current = false;
                                onAccessRevokedRef.current?.();
                                break;
                            case "stream_rotate":
                                sseConnectedRef.current = false;
                                scheduleReconnect(250);
                                break;
                            default:
                                break;
                        }
                    },
                    controller.signal,
                );

                sseConnectedRef.current = false;
                scheduleReconnect();
            } catch {
                sseConnectedRef.current = false;
                if (!controller.signal.aborted) scheduleReconnect();
            }
        })();

        return () => {
            sseConnectedRef.current = false;
            controller.abort();
            if (reconnectTimer) clearTimeout(reconnectTimer);
        };
    }, [enabled, analysisId, token, authFetch, streamAttempt, syncRemoteDelta, loadState]);

    // Visibility-aware presence heartbeat (45s visible; paused hidden) + fallback delta poll (20s)
    const publishPresence = useCallback(
        (statusOverride?: "viewing" | "editing" | "away") => {
            if (!enabled || !analysisId || !token) return;
            const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
            const status = statusOverride
                || (hidden
                    ? "away"
                    : activeSectionRef.current.sectionId && canEdit
                        ? "editing"
                        : "viewing");
            void sendCollabPresence(
                analysisId,
                {
                    tabId: tabIdRef.current,
                    activeSectionId: activeSectionRef.current.sectionId,
                    editingLabel: activeSectionRef.current.editingLabel,
                    fieldPath: activeSectionRef.current.fieldPath,
                    selectionStartRelBase64: activeSectionRef.current.selectionStartRelBase64,
                    selectionEndRelBase64: activeSectionRef.current.selectionEndRelBase64,
                    status,
                },
                token,
                authFetch,
            )
                .then((res) => {
                    if (mountedRef.current && Array.isArray(res.peers)) setPeers(res.peers);
                })
                .catch(() => {});
        },
        [enabled, analysisId, token, canEdit, authFetch],
    );

    useEffect(() => {
        if (!enabled || !analysisId || !token) return;
        publishPresence();

        const presenceInterval = setInterval(() => {
            if (typeof document === "undefined" || document.visibilityState === "visible") {
                publishPresence();
            }
        }, Math.min(45_000, COLLAB_LIMITS.PRESENCE_TTL_SEC * 600));

        const fallbackPoll = setInterval(() => {
            if (
                !sseConnectedRef.current &&
                (typeof document === "undefined" || document.visibilityState === "visible")
            ) {
                void syncRemoteDelta();
            }
        }, 20_000);

        const onVisibility = () => {
            if (document.visibilityState === "visible") {
                publishPresence();
                void syncRemoteDelta();
            } else {
                publishPresence("away");
                if (dirtyRef.current) void flushNow();
            }
        };

        document.addEventListener("visibilitychange", onVisibility);
        return () => {
            clearInterval(presenceInterval);
            clearInterval(fallbackPoll);
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, [enabled, analysisId, token, publishPresence, syncRemoteDelta, flushNow]);

    const setActiveSection = useCallback(
        (
            sectionId: string | null,
            editingLabel: string | null = null,
            cursor: CollabCursorSelection | null = null,
        ) => {
            const nextFieldPath = cursor?.fieldPath ?? null;
            const nextStart = cursor?.selectionStartRelBase64 ?? null;
            const nextEnd = cursor?.selectionEndRelBase64 ?? null;
            const changed =
                activeSectionRef.current.sectionId !== sectionId ||
                activeSectionRef.current.editingLabel !== editingLabel ||
                activeSectionRef.current.fieldPath !== nextFieldPath ||
                activeSectionRef.current.selectionStartRelBase64 !== nextStart ||
                activeSectionRef.current.selectionEndRelBase64 !== nextEnd;
            activeSectionRef.current = {
                sectionId,
                editingLabel,
                fieldPath: nextFieldPath,
                selectionStartRelBase64: nextStart,
                selectionEndRelBase64: nextEnd,
            };
            if (changed) {
                publishPresence(sectionId && canEdit ? "editing" : "viewing");
            }
        },
        [publishPresence, canEdit],
    );

    const undo = useCallback(() => {
        if (!canEdit) return;
        undoManagerRef.current?.undo();
        updateUndoFlags();
    }, [canEdit, updateUndoFlags]);

    const redo = useCallback(() => {
        if (!canEdit) return;
        undoManagerRef.current?.redo();
        updateUndoFlags();
    }, [canEdit, updateUndoFlags]);

    return useMemo(
        () => ({
            doc: docState,
            liveResult,
            role,
            canEdit,
            isFinalized,
            syncStatus,
            peers,
            docEpoch,
            contentRevision,
            hasUnsyncedChanges,
            hasRecoveryDraft,
            canUndo,
            canRedo,
            undo,
            redo,
            flushNow,
            reapplyRecoveryDraft,
            discardRecoveryDraft,
            setActiveSection,
            latestVersionId,
            commentsVersion,
        }),
        [
            docState,
            liveResult,
            role,
            canEdit,
            isFinalized,
            syncStatus,
            peers,
            docEpoch,
            contentRevision,
            hasUnsyncedChanges,
            hasRecoveryDraft,
            canUndo,
            canRedo,
            undo,
            redo,
            flushNow,
            reapplyRecoveryDraft,
            discardRecoveryDraft,
            setActiveSection,
            latestVersionId,
            commentsVersion,
        ],
    );
}
