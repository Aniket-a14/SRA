const BASE = () => (process.env.NEXT_PUBLIC_BACKEND_URL || '').replace(/\/$/, '');

export function apiUrl(path: string): string {
    const clean = path.startsWith('/') ? path : `/${path}`;
    return `${BASE()}${clean}`;
}

export async function readApiJson<T = Record<string, unknown>>(res: Response): Promise<T> {
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
        const msg = (payload && (payload.message || payload.error)) || `Request failed (${res.status})`;
        const err = new Error(msg) as Error & { statusCode?: number; code?: string; details?: unknown };
        err.statusCode = res.status;
        err.code = payload?.code;
        err.details = payload?.details;
        throw err;
    }
    return (payload?.data !== undefined ? payload.data : payload) as T;
}

export const ORG_ENDPOINTS = {
    list: () => apiUrl('/api/v1/organizations'),
    detail: (idOrSlug: string) => apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}`),
    acceptInvite: () => apiUrl('/api/v1/organizations/invites/accept'),
    invites: (idOrSlug: string) => apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/invites`),
    revokeInvite: (idOrSlug: string, inviteId: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/invites/${encodeURIComponent(inviteId)}`),
    member: (idOrSlug: string, memberId: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/members/${encodeURIComponent(memberId)}`),
    leave: (idOrSlug: string) => apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/leave`),
    transferOwnership: (idOrSlug: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/transfer-ownership`),
    attachableTeams: (idOrSlug: string) => apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/attachable-teams`),
    teams: (idOrSlug: string) => apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/teams`),
    attachTeam: (idOrSlug: string) => apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/teams/attach`),
    detachTeam: (idOrSlug: string, teamId: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/teams/${encodeURIComponent(teamId)}`),
    projects: (idOrSlug: string) => apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/projects`),
    documents: (idOrSlug: string, query = '') =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/documents${query}`),
    auditLogs: (idOrSlug: string, query = '') =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/audit-logs${query}`),
    keys: (idOrSlug: string) => apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/keys`),
    deleteKey: (idOrSlug: string, provider: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/keys/${encodeURIComponent(provider)}`),
    onboarding: (idOrSlug: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/onboarding`),
    onboardingFiles: (idOrSlug: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/onboarding/files`),
    testTei: (idOrSlug: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/servers/test-tei`),
    billingPreview: (idOrSlug: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/billing/preview`),
    billingCheckout: (idOrSlug: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/billing/checkout`),
    billingQuote: (idOrSlug: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/billing/quote`),
    billingPlanPreview: (idOrSlug: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/billing/plan/preview`),
    billingPlanChange: (idOrSlug: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/billing/plan`),
    billingPortal: (idOrSlug: string) =>
        apiUrl(`/api/v1/organizations/${encodeURIComponent(idOrSlug)}/billing/portal`),
};

export const TEMPLATE_ENDPOINTS = {
    list: (query = '') => apiUrl(`/api/v1/templates${query}`),
    detail: (idOrSlug: string) => apiUrl(`/api/v1/templates/${encodeURIComponent(idOrSlug)}`),
    blueprints: (query = '') => apiUrl(`/api/v1/templates/blueprints${query}`),
    compileUpload: () => apiUrl('/api/v1/templates/compile-upload'),
};

export const SUITE_ENDPOINTS = {
    list: (query = '') => apiUrl(`/api/v1/suites${query}`),
    create: () => apiUrl('/api/v1/suites'),
    generateChain: () => apiUrl('/api/v1/suites/generate-chain'),
    fromAnalysis: (analysisId: string) => apiUrl(`/api/v1/suites/from-analysis/${encodeURIComponent(analysisId)}`),
    detail: (id: string) => apiUrl(`/api/v1/suites/${encodeURIComponent(id)}`),
    generateAll: (id: string) => apiUrl(`/api/v1/suites/${encodeURIComponent(id)}/generate-all`),
    generateNode: (id: string, slotKey: string) =>
        apiUrl(`/api/v1/suites/${encodeURIComponent(id)}/nodes/${encodeURIComponent(slotKey)}/generate`),
    attachNode: (id: string, slotKey: string) =>
        apiUrl(`/api/v1/suites/${encodeURIComponent(id)}/nodes/${encodeURIComponent(slotKey)}/attach`),
    syncSuspects: (id: string, slotKey: string) =>
        apiUrl(`/api/v1/suites/${encodeURIComponent(id)}/nodes/${encodeURIComponent(slotKey)}/sync-suspects`),
    traces: (id: string) => apiUrl(`/api/v1/suites/${encodeURIComponent(id)}/traces`),
    createTrace: (id: string) => apiUrl(`/api/v1/suites/${encodeURIComponent(id)}/traces`),
    deleteTrace: (id: string, traceId: string) =>
        apiUrl(`/api/v1/suites/${encodeURIComponent(id)}/traces/${encodeURIComponent(traceId)}`),
    resolveSuspect: (id: string, traceId: string) =>
        apiUrl(`/api/v1/suites/${encodeURIComponent(id)}/traces/${encodeURIComponent(traceId)}/resolve`),
};
