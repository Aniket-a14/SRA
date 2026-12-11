import { apiUrl } from "@/lib/org-api";

export type PlatformAdminRole = "FULL_ADMIN" | "VIEWER";

export interface AttentionAlert {
    fingerprint: string;
    category: string;
    severity: "CRITICAL" | "WARNING" | "INFO";
    title: string;
    summary: string;
    actionTab: "attention" | "orgs" | "setup" | "vercel" | "github" | "database" | "admins";
    externalUrl?: string | null;
    acknowledged: boolean;
    acknowledgedUntil: string | null;
    acknowledgedNote: string | null;
}

export interface AttentionOverview {
    checkedAt: string;
    healthy: boolean;
    callerRole: PlatformAdminRole;
    counts: {
        critical: number;
        warning: number;
        acknowledged: number;
    };
    alerts: AttentionAlert[];
    integrations: {
        vercelConfigured: boolean;
        githubConfigured: boolean;
        databaseStatus: string;
        redisStatus: string;
    };
    quickMetrics: {
        users: number;
        organizations: number;
        activeSessions: number;
        stalledJobs: number;
        failedAnalyses24h: number;
        tokens24h: number;
    };
}

export interface VercelEnvMetadata {
    key: string;
    targets: string[];
    type: string;
    updatedAt: string | null;
    configuredInProd: boolean;
}

export interface VercelDeploymentSummary {
    id: string;
    name: string;
    url: string | null;
    state: string;
    target: string;
    gitBranch: string | null;
    gitCommitSha: string | null;
    gitCommitShort: string | null;
    gitCommitMessage: string | null;
    createdAt: string | null;
    readyAt: string | null;
    durationMs: number | null;
    inspectorUrl: string | null;
}

export interface VercelLogEntry {
    id: string;
    timestamp: string | null;
    level: "error" | "warning" | "info";
    type: string;
    statusCode: number | null;
    path: string | null;
    message: string;
}

export interface VercelTargetOverview {
    key: "frontend" | "backend" | "pdf";
    label: string;
    configured: boolean;
    envVar?: string;
    projectId?: string;
    deployments: VercelDeploymentSummary[];
    latestProduction: VercelDeploymentSummary | null;
    env: {
        vars: VercelEnvMetadata[];
        missingRequiredProdKeys: string[];
        previewOnlyKeys: string[];
    };
    logs: VercelLogEntry[];
    recentErrorCount: number;
    logsError?: string | null;
    fetchError?: string | null;
}

export interface VercelOverview {
    configured: boolean;
    targets: VercelTargetOverview[];
}

export interface GithubWorkflowRun {
    id: number;
    name: string;
    workflowFile: string;
    headBranch: string;
    headSha: string | null;
    shortSha: string | null;
    status: string;
    conclusion: string | null;
    event: string;
    isCriticalMain: boolean;
    createdAt: string | null;
    updatedAt: string | null;
    htmlUrl: string | null;
}

export interface GithubDeploymentItem {
    id: number;
    environment: string;
    ref: string;
    sha: string | null;
    shortSha: string | null;
    state: string;
    targetUrl: string | null;
    createdAt: string | null;
}

export interface GithubOverview {
    configured: boolean;
    repo: string;
    mainHead: {
        sha: string;
        shortSha: string;
        date: string | null;
        message: string;
    } | null;
    workflows: GithubWorkflowRun[];
    deployments: GithubDeploymentItem[];
    shaDrift: Array<{
        targetKey: string;
        label: string;
        deployedShortSha: string;
        mainShortSha: string;
    }>;
    fetchError?: string | null;
}

export interface DbOpsOverview {
    checkedAt: string;
    probes: {
        database: { status: string; latencyMs: number };
        redis: string;
        embeddings: string;
        queue: string;
    };
    inventory: {
        users: number;
        newUsers24h: number;
        activeSessions: number;
        lockedAccounts: number;
        organizations: number;
        teams: number;
        projects: number;
        analysesByStatus: Record<string, number>;
        failedAnalyses24h: number;
    };
    stalledJobs: Array<{
        ref: string | null;
        status: string;
        ageMinutes: number;
        recoverable: boolean;
        updatedAt: string;
    }>;
    tokenUsage24h: {
        totalTokens: number;
        byProvider: Array<{
            provider: string;
            requests: number;
            totalTokens: number;
            promptTokens: number;
            completionTokens: number;
        }>;
    };
    activeQuotaPressure: Array<{
        provider: string;
        modelName: string;
        exhaustionKind: string;
        affectedBuckets: number;
        earliestResetAt: string | null;
    }>;
    securityAnomalies1h: Array<{
        action: string;
        status: string;
        count: number;
    }>;
}

export interface PlatformAdminRecord {
    id: string;
    userId: string;
    email: string;
    role: PlatformAdminRole;
    isBootstrap: boolean;
    status: "ACTIVE" | "REVOKED";
    createdAt: string;
    revokedAt: string | null;
}

export interface PlatformAdminInviteRecord {
    id: string;
    email: string;
    role: PlatformAdminRole;
    expiresAt: string;
    createdAt: string;
}

export interface AdminsOverview {
    callerRole: PlatformAdminRole;
    admins: PlatformAdminRecord[];
    pendingInvites: PlatformAdminInviteRecord[];
    recentEvents: Array<{
        id: string;
        action: string;
        resource: string | null;
        status: string;
        metadata: Record<string, unknown> | null;
        createdAt: string;
    }>;
}

export interface AdminOrgRecord {
    id: string;
    orgRef: string;
    slug: string;
    createdAt: string;
    billing: {
        planTier: "TRIAL" | "TEAM" | "ORGANIZATION" | "ENTERPRISE";
        status: "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELED" | "MANUAL";
        billingCycle: string | null;
        seatLimit: number;
        dedicatedServerRegion?: "US" | "INDIA" | "EU" | "APAC" | null;
        currentPeriodEnd: string | null;
        trialEndsAt?: string | null;
        onboardingStatus: "NEEDS_SETUP" | "IN_PROGRESS" | "ACTIVE" | "SUSPENDED";
        opsNotes: string | null;
        opsContactEmail?: string | null;
        intakeSubmittedAt?: string | null;
        estimatedReadyAt?: string | null;
        activatedAt?: string | null;
        intake?: import("@/types/organization").OrgOnboardingIntakeSummary | null;
    };
    /** The newest open request for a quote on an order over the online limit, if any. */
    quoteRequest?: {
        cycle: "monthly" | "annual";
        people: number;
        serverRegion: "US" | "INDIA" | "EU" | "APAC" | null;
        totalCents: number;
        contactEmail: string;
        note: string | null;
        createdAt: string;
    } | null;
    readiness: {
        hasProviderKey: boolean;
        embeddingsMode: string;
        provisioningStatus: string;
        hasOpsManagedTei: boolean;
        hasPrivateTei: boolean;
        serverMarkedReady?: boolean;
        /** Ops recorded that our team started work on the dedicated server (setup fee no longer refundable). */
        serverWorkStarted?: boolean;
        membersCount: number;
        invitesCount: number;
        teamsCount: number;
        projectsCount: number;
    };
}

export interface AdminOrgsOverview {
    checkedAt: string;
    callerRole: PlatformAdminRole;
    summary: {
        total: number;
        needsSetup: number;
        inProgress?: number;
        paidActive: number;
        pastDue: number;
        noProviderKeys: number;
    };
    organizations: AdminOrgRecord[];
}

export const ADMIN_ENDPOINTS = {
    attention: (includeAck = false, forceRefresh = false) => {
        const qs = new URLSearchParams();
        if (includeAck) qs.set("includeAck", "true");
        if (forceRefresh) qs.set("refresh", "true");
        const suffix = qs.toString();
        return apiUrl(`/api/v1/admin/attention${suffix ? `?${suffix}` : ""}`);
    },
    ackAlert: () => apiUrl("/api/v1/admin/attention/ack"),
    vercelOverview: (level: "error" | "error_warning" | "all" = "error_warning", forceRefresh = false) =>
        apiUrl(`/api/v1/admin/vercel/overview?level=${encodeURIComponent(level)}${forceRefresh ? "&refresh=true" : ""}`),
    vercelLogs: (target: string, level: string, deploymentId?: string | null) =>
        apiUrl(
            `/api/v1/admin/vercel/logs?target=${encodeURIComponent(target)}&level=${encodeURIComponent(level)}${
                deploymentId ? `&deploymentId=${encodeURIComponent(deploymentId)}` : ""
            }`
        ),
    vercelRedeploy: () => apiUrl("/api/v1/admin/vercel/redeploy"),
    githubOverview: (forceRefresh = false) =>
        apiUrl(`/api/v1/admin/github/overview${forceRefresh ? "?refresh=true" : ""}`),
    githubRerun: (runId: number) => apiUrl(`/api/v1/admin/github/workflows/${encodeURIComponent(String(runId))}/rerun`),
    dbOverview: () => apiUrl("/api/v1/admin/db/overview"),
    recoverStalled: () => apiUrl("/api/v1/admin/db/recover-stalled"),
    orgs: () => apiUrl("/api/v1/admin/orgs"),
    orgBilling: (orgId: string) => apiUrl(`/api/v1/admin/orgs/${encodeURIComponent(orgId)}/billing`),
    userPlan: () => apiUrl("/api/v1/admin/users/plan"),
    orgTei: (orgId: string) => apiUrl(`/api/v1/admin/orgs/${encodeURIComponent(orgId)}/tei`),
    orgSetupInvite: (orgId: string) => apiUrl(`/api/v1/admin/orgs/${encodeURIComponent(orgId)}/setup-invite`),
    refundCheck: () => apiUrl(`/api/v1/admin/billing/refund-check`),
    orgSetupFeeLink: (orgId: string) => apiUrl(`/api/v1/admin/orgs/${encodeURIComponent(orgId)}/setup-fee-link`),
    admins: () => apiUrl("/api/v1/admin/admins"),
    invites: () => apiUrl("/api/v1/admin/admins/invites"),
    acceptInvite: () => apiUrl("/api/v1/admin/invites/accept"),
    revokeInvite: (inviteId: string) => apiUrl(`/api/v1/admin/admins/invites/${encodeURIComponent(inviteId)}`),
    adminRecord: (adminId: string) => apiUrl(`/api/v1/admin/admins/${encodeURIComponent(adminId)}`),
};

/** What happened to the confirmation email ops asked for when setting a plan up by hand. */
export interface SetupConfirmation {
    sent: boolean;
    reason?: "not_configured" | "provider_error" | "no_recipient" | "test";
}

const CONFIRMATION_REASONS: Record<string, string> = {
    not_configured: "email sending is not set up on the server",
    provider_error: "the email service did not accept it",
    no_recipient: "the address was not valid",
};

/** A sentence for ops when the confirmation was asked for and did not go out; null when it did or was not asked for. */
export function confirmationNote(confirmation: SetupConfirmation | undefined): string | null {
    if (!confirmation || confirmation.sent) return null;
    const why = (confirmation.reason && CONFIRMATION_REASONS[confirmation.reason]) || "it could not be sent";
    return `The plan is set up, but the confirmation email was not sent: ${why}. Tell the customer yourself.`;
}

export function joinNotes(...notes: Array<string | null | undefined>): string | null {
    const kept = notes.filter((n): n is string => Boolean(n));
    return kept.length ? kept.join(" ") : null;
}

/** What the refund check answers. Never carries the customer's email. */
export interface RefundCheckResult {
    kind: "plan" | "setup";
    eligible: boolean;
    reason: string;
    /** Plan only: when the 14-day window ends, and how many days are left. */
    deadline?: string | null;
    daysLeft?: number | null;
    firstPaymentAt?: string;
    /** Setup fee only. */
    workStarted?: boolean;
}
