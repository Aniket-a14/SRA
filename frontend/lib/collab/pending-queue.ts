export interface PendingCollabDraft {
    analysisId: string;
    docEpoch: string;
    baseContentRevision: number;
    updateBase64: string;
    baselineResultJson?: Record<string, unknown>;
    recoveredResultJson?: Record<string, unknown>;
    savedAt: number;
}

const STORAGE_PREFIX = "sra:collab:pending:";

export function loadPendingCollabDraft(analysisId: string): PendingCollabDraft | null {
    if (typeof window === "undefined" || !analysisId) return null;
    try {
        const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${analysisId}`);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<PendingCollabDraft>;
        if (!parsed.updateBase64 || !parsed.docEpoch) return null;
        return {
            analysisId,
            docEpoch: String(parsed.docEpoch),
            baseContentRevision: Number(parsed.baseContentRevision ?? 0),
            updateBase64: String(parsed.updateBase64),
            baselineResultJson: parsed.baselineResultJson,
            recoveredResultJson: parsed.recoveredResultJson,
            savedAt: Number(parsed.savedAt ?? Date.now()),
        };
    } catch {
        return null;
    }
}

export function savePendingCollabDraft(draft: PendingCollabDraft): void {
    if (typeof window === "undefined" || !draft.analysisId || !draft.updateBase64) return;
    try {
        window.localStorage.setItem(`${STORAGE_PREFIX}${draft.analysisId}`, JSON.stringify(draft));
    } catch {
        // Ignore storage quota errors in restricted/incognito browsers
    }
}

export function clearPendingCollabDraft(analysisId: string): void {
    if (typeof window === "undefined" || !analysisId) return;
    try {
        window.localStorage.removeItem(`${STORAGE_PREFIX}${analysisId}`);
    } catch {
        // Ignore storage access errors
    }
}
