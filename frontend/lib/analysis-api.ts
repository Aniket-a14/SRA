import { DFDInput } from "@/components/DFDViewer";
import { StartAnalysisInput, UpdateAnalysisInput } from "@/types/analysis";
import { handleResponse } from "@/lib/api-response";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL;
type AuthFetch = (url: string, init?: RequestInit) => Promise<Response>;

export async function generateDFD(
    token: string,
    data: {
        projectName: string;
        description: string;
        srsContent?: string;
        maxLevel?: number;
        direction?: "LR" | "TB";
        focusProcess?: string;
        settings?: { modelProvider?: string; modelName?: string };
    },
    authFetch: AuthFetch = fetch
): Promise<DFDInput> {
    const safeProjectName = (data.projectName || "Specification").trim().slice(0, 200) || "Specification";
    const rawDesc = (data.description || data.srsContent || safeProjectName).trim();
    const safeDescription = (rawDesc || safeProjectName).slice(0, 10000);
    const res = await authFetch(`${BACKEND_URL}/analyze/generate-dfd`, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
            ...data,
            projectName: safeProjectName,
            description: safeDescription,
        })
    });
    await handleResponse(res);
    const json = await res.json();
    return (json.data && json.data.srs) ? json.data.srs : json.srs;
}

// -- New centralized methods --

export async function updateAnalysis(id: string, token: string, data: UpdateAnalysisInput, authFetch: AuthFetch = fetch) {
    const res = await authFetch(`${BACKEND_URL}/analyze/${id}`, {
        method: "PUT",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(data)
    });
    await handleResponse(res);
    return await res.json();
}

export async function runValidation(id: string, token: string, authFetch: AuthFetch = fetch) {
    const res = await authFetch(`${BACKEND_URL}/analyze/${id}/validate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
    });
    await handleResponse(res);
    return await res.json();
}

export async function autoFixIssue(id: string, token: string, issueId: string, authFetch: AuthFetch = fetch) {
    const res = await authFetch(`${BACKEND_URL}/analyze/${id}/auto-fix`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ issueId })
    });
    await handleResponse(res);
    return await res.json();
}

export async function startAnalysis(token: string, data: StartAnalysisInput, authFetch: AuthFetch = fetch) {
    const res = await authFetch(`${BACKEND_URL}/analyze`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(data)
    });
    await handleResponse(res);
    return await res.json();
}

export async function finalizeAnalysis(
    id: string,
    token: string,
    authFetch: AuthFetch = fetch,
    options?: { expectedContentRevision?: number }
) {
    const res = await authFetch(`${BACKEND_URL}/analyze/${id}/finalize`, {
        method: "POST",
        headers: {
            ...(options?.expectedContentRevision !== undefined ? { "Content-Type": "application/json" } : {}),
            Authorization: `Bearer ${token}`
        },
        ...(options?.expectedContentRevision !== undefined
            ? { body: JSON.stringify({ expectedContentRevision: options.expectedContentRevision }) }
            : {})
    });
    await handleResponse(res); // throws if not ok
    return true;
}

/**
 * Resume a FAILED analysis from its last checkpoint (re-runs the same analysis id).
 *
 * `model` switches provider/model for the remaining stages. The usual reason a run dies is
 * that the chosen model ran out of daily quota, and the checkpoint holds finished stage
 * output rather than anything model-specific — so the rest can be completed by another model
 * without redoing the work already paid for.
 */
export async function resumeAnalysis(
    id: string,
    token: string,
    model?: { modelProvider?: string; modelName?: string },
    authFetch?: (url: string, init?: RequestInit) => Promise<Response>
) {
    const fetcher = authFetch || fetch;
    const res = await fetcher(`${BACKEND_URL}/analyze/${id}/resume`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(model ?? {})
    });
    await handleResponse(res); // throws if not ok
    return true;
}

export interface BaselineStateResponse {
    analysisId: string;
    projectId: string | null;
    version: number;
    analysisUpdatedAt?: string | null;
    state: "DRAFT" | "IN_REVIEW" | "APPROVED" | "SUPERSEDED";
    baselineId: string | null;
    submittedById: string | null;
    reviewedById: string | null;
    approvedAt: string | null;
    notes: string | null;
    contentHash: string;
    hashMatchesCurrent: boolean;
    events: Array<{
        id: string;
        action: string;
        fromState: string | null;
        toState: string;
        notes: string | null;
        createdAt: string;
    }>;
    requirementLinks: Array<{
        id: string;
        reqId: string;
        filePath: string;
        status: string;
        lastCheckedAt: string;
    }>;
}

export interface ChangeImpactReport {
    analysisId: string;
    projectId: string | null;
    maxDepth: number;
    disclaimer: string;
    seedReqIds: string[];
    impactedEntities: Array<{
        nodeId: string;
        name: string;
        type: string;
        depth: number;
        path: string[];
        confidence: string;
    }>;
    impactedRequirements: Array<{
        reqId: string;
        groupName: string;
        sectionId: string;
        text: string;
        confidence: string;
    }>;
    impactedFiles: Array<{
        reqId: string;
        filePath: string;
        status: string;
        source: string;
    }>;
    impactedDiagrams: string[];
}

export async function fetchBaselineState(id: string, token: string, authFetch: AuthFetch = fetch): Promise<BaselineStateResponse> {
    const res = await authFetch(`${BACKEND_URL}/analyze/${id}/baseline`, {
        headers: { Authorization: `Bearer ${token}` }
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function submitBaselineForReview(id: string, token: string, notes?: string, authFetch: AuthFetch = fetch) {
    const res = await authFetch(`${BACKEND_URL}/analyze/${id}/baseline/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ notes: notes || undefined })
    });
    await handleResponse(res);
    return await res.json();
}

export async function reviewBaselineDecision(
    id: string,
    token: string,
    decision: "APPROVE" | "REQUEST_CHANGES" | "REOPEN",
    notes?: string,
    authFetch: AuthFetch = fetch,
    expectedContentHash?: string
) {
    const res = await authFetch(`${BACKEND_URL}/analyze/${id}/baseline/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
            decision,
            notes: notes || undefined,
            ...(expectedContentHash ? { expectedContentHash } : {})
        })
    });
    await handleResponse(res);
    return await res.json();
}

export async function fetchChangeImpact(
    id: string,
    token: string,
    reqIds: string[] = [],
    maxDepth = 3,
    authFetch: AuthFetch = fetch
): Promise<ChangeImpactReport> {
    const res = await authFetch(`${BACKEND_URL}/analyze/${id}/impact`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ reqIds, maxDepth })
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export async function fetchAnalysisContracts(id: string, token: string, type = "all", authFetch: AuthFetch = fetch) {
    const res = await authFetch(`${BACKEND_URL}/analyze/${id}/contracts?type=${encodeURIComponent(type)}`, {
        headers: { Authorization: `Bearer ${token}` }
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}

export interface IngestedBriefArtifact {
    artifactId: string | null;
    filename: string;
    mimeType: string;
    byteSize: number;
    sha256: string;
    extractionStatus: "PENDING" | "EXTRACTED" | "PARTIAL" | "FAILED";
    extractedText: string;
    promptReadyText: string;
    warnings: string[];
}

export async function ingestBriefFile(
    token: string,
    payload: {
        filename: string;
        mimeType?: string;
        base64Data?: string;
        textData?: string;
        projectId?: string | null;
        modelProvider?: string | null;
        modelName?: string | null;
    },
    authFetch: AuthFetch = fetch
): Promise<IngestedBriefArtifact> {
    const res = await authFetch(`${BACKEND_URL}/analyze/ingest`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload)
    });
    await handleResponse(res);
    const json = await res.json();
    return json.data || json;
}
