import type { ProjectRole } from "@/lib/contracts/collab";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL;
export type AuthFetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface CollabPeer {
    userId: string;
    name: string;
    initials: string;
    color: string;
    role: ProjectRole;
    tabId: string;
    activeSectionId?: string | null;
    editingLabel?: string | null;
    fieldPath?: string | null;
    selectionStartRelBase64?: string | null;
    selectionEndRelBase64?: string | null;
    status: "viewing" | "editing" | "away";
    updatedAt: number;
}

export interface CollabStatePayload {
    analysisId: string;
    role: ProjectRole;
    isFinalized: boolean;
    status: string;
    formatId: string | null;
    docEpoch: string;
    contentRevision: number;
    stateBase64: string;
    stateVectorBase64: string;
    peers: CollabPeer[];
}

export interface CollabDeltaPayload {
    docEpoch: string;
    contentRevision: number;
    updateBase64: string;
    serverStateVectorBase64: string;
}

export interface CollabSyncPayload {
    duplicate: boolean;
    docEpoch: string;
    contentRevision: number;
    serverStateVectorBase64: string;
    missingUpdateBase64: string | null;
}

export class CollabApiError extends Error {
    status: number;
    code?: string;
    details?: unknown;
    isApiError: boolean;

    constructor(message: string, status: number, code?: string, details?: unknown, isApiError = false) {
        super(message);
        this.name = "CollabApiError";
        this.status = status;
        this.code = code;
        this.details = details;
        this.isApiError = isApiError;
    }
}

async function parseCollabJson<T>(res: Response, fallbackMessage: string): Promise<T> {
    const body = await res.json().catch(() => null);
    if (!res.ok) {
        const msg = body?.error?.message || body?.message || fallbackMessage;
        const code = body?.error?.code || body?.code;
        const details = body?.error?.details || body?.details;
        throw new CollabApiError(msg, res.status, code, details, Boolean(body));
    }
    return (body?.data ?? body) as T;
}

export async function fetchCollabState(
    analysisId: string,
    token: string,
    authFetch: AuthFetch = fetch,
): Promise<CollabStatePayload> {
    const res = await authFetch(`${BACKEND_URL}/collab/${analysisId}/state`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
    });
    return parseCollabJson<CollabStatePayload>(res, "Failed to load collaborative state");
}

export async function fetchCollabDelta(
    analysisId: string,
    stateVectorBase64: string,
    token: string,
    authFetch: AuthFetch = fetch,
): Promise<CollabDeltaPayload> {
    const qs = new URLSearchParams({ stateVectorBase64 });
    const res = await authFetch(`${BACKEND_URL}/collab/${analysisId}/delta?${qs.toString()}`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
    });
    const payload = await parseCollabJson<CollabDeltaPayload & { deltaBase64?: string; stateBase64?: string }>(
        res,
        "Failed to fetch collaborative updates",
    );
    return {
        ...payload,
        updateBase64: payload.updateBase64 ?? payload.deltaBase64 ?? payload.stateBase64 ?? "",
    };
}

export async function syncCollabUpdate(
    analysisId: string,
    payload: {
        docEpoch: string;
        clientRequestId: string;
        updateBase64: string;
        stateVectorBase64?: string;
    },
    token: string,
    authFetch: AuthFetch = fetch,
): Promise<CollabSyncPayload> {
    const res = await authFetch(`${BACKEND_URL}/collab/${analysisId}/sync`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
    });
    return parseCollabJson<CollabSyncPayload>(res, "Failed to save collaborative update");
}

export async function sendCollabPresence(
    analysisId: string,
    payload: {
        tabId: string;
        activeSectionId?: string | null;
        editingLabel?: string | null;
        fieldPath?: string | null;
        selectionStartRelBase64?: string | null;
        selectionEndRelBase64?: string | null;
        status?: "viewing" | "editing" | "away";
    },
    token: string,
    authFetch: AuthFetch = fetch,
): Promise<{ peers: CollabPeer[] }> {
    const res = await authFetch(`${BACKEND_URL}/collab/${analysisId}/presence`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
    });
    return parseCollabJson<{ peers: CollabPeer[] }>(res, "Failed to update presence");
}
