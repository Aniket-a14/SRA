"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/org/ui";
import { AdminPortalShell, type AdminTabKey } from "@/components/admin/admin-portal-shell";
import { AttentionPanel } from "@/components/admin/attention-panel";
import { OrgsPanel, type OrgBillingUpdateInput } from "@/components/admin/orgs-panel";
import { CustomerSetupPanel, type OrgSetupInput, type TeamSetupInput } from "@/components/admin/customer-setup-panel";
import { VercelPanel } from "@/components/admin/vercel-panel";
import { GithubPanel } from "@/components/admin/github-panel";
import { DatabasePanel } from "@/components/admin/database-panel";
import { AdminsPanel } from "@/components/admin/admins-panel";
import { AccountRefundCheck } from "@/components/admin/account-refund-check";
import {
    ADMIN_ENDPOINTS,
    confirmationNote,
    joinNotes,
    type SetupConfirmation,
    type AdminOrgsOverview,
    type AdminsOverview,
    type AttentionOverview,
    type DbOpsOverview,
    type GithubOverview,
    type PlatformAdminRole,
    type RefundCheckResult,
    type VercelOverview,
} from "@/lib/admin-api";
import { readApiJson } from "@/lib/org-api";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";

const VALID_TABS: AdminTabKey[] = ["attention", "orgs", "setup", "vercel", "github", "database", "admins"];

const ADMIN_SWR_CONFIG = {
    keepPreviousData: true,
    dedupingInterval: 10_000,
    revalidateOnFocus: false,
    shouldRetryOnError: false,
};

function SuperAdminPortalInner() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { user, token, isLoading: authLoading } = useAuth();
    const authFetch = useAuthFetch();

    const rawTab = searchParams.get("tab") as AdminTabKey | null;
    const activeTab: AdminTabKey = rawTab && VALID_TABS.includes(rawTab) ? rawTab : "attention";

    const [includeAck, setIncludeAck] = useState(false);
    const [vercelLogLevel, setVercelLogLevel] = useState<"error" | "error_warning" | "all">("error_warning");
    const [forbidden, setForbidden] = useState(false);
    const [manualRefreshing, setManualRefreshing] = useState(false);

    const setTab = useCallback(
        (tab: AdminTabKey) => {
            router.replace(tab === "attention" ? "/admin" : `/admin?tab=${tab}`);
        },
        [router]
    );

    const handleFetchError = useCallback(
        (err: unknown) => {
            const status = (err as { statusCode?: number })?.statusCode;
            if (status === 403) {
                setForbidden(true);
                toast.error("Super Admin access required", { id: "super-admin-forbidden" });
                router.replace("/projects");
                return;
            }
            toast.error(err instanceof Error ? err.message : "Failed to load Super Admin data");
        },
        [router]
    );

    const adminFetcher = useCallback(
        async <T,>([url]: readonly [string, string]): Promise<T> => {
            const res = await authFetch(url);
            return readApiJson<T>(res);
        },
        [authFetch]
    );

    const ready = !authLoading && Boolean(token) && (!user?.capabilities || Boolean(user.capabilities.isSuperAdmin));

    const attentionQuery = useSWR<AttentionOverview>(
        ready && activeTab === "attention" ? [ADMIN_ENDPOINTS.attention(includeAck), token!] : null,
        (key: readonly [string, string]) => adminFetcher<AttentionOverview>(key),
        { ...ADMIN_SWR_CONFIG, onError: handleFetchError }
    );
    const orgsQuery = useSWR<AdminOrgsOverview>(
        ready && (activeTab === "orgs" || activeTab === "setup") ? [ADMIN_ENDPOINTS.orgs(), token!] : null,
        (key: readonly [string, string]) => adminFetcher<AdminOrgsOverview>(key),
        { ...ADMIN_SWR_CONFIG, onError: handleFetchError }
    );
    const vercelQuery = useSWR<VercelOverview>(
        ready && activeTab === "vercel" ? [ADMIN_ENDPOINTS.vercelOverview(vercelLogLevel), token!] : null,
        (key: readonly [string, string]) => adminFetcher<VercelOverview>(key),
        { ...ADMIN_SWR_CONFIG, onError: handleFetchError }
    );
    const githubQuery = useSWR<GithubOverview>(
        ready && activeTab === "github" ? [ADMIN_ENDPOINTS.githubOverview(), token!] : null,
        (key: readonly [string, string]) => adminFetcher<GithubOverview>(key),
        { ...ADMIN_SWR_CONFIG, onError: handleFetchError }
    );
    const dbQuery = useSWR<DbOpsOverview>(
        ready && activeTab === "database" ? [ADMIN_ENDPOINTS.dbOverview(), token!] : null,
        (key: readonly [string, string]) => adminFetcher<DbOpsOverview>(key),
        { ...ADMIN_SWR_CONFIG, onError: handleFetchError }
    );
    const adminsQuery = useSWR<AdminsOverview>(
        ready && activeTab === "admins" ? [ADMIN_ENDPOINTS.admins(), token!] : null,
        (key: readonly [string, string]) => adminFetcher<AdminsOverview>(key),
        { ...ADMIN_SWR_CONFIG, onError: handleFetchError }
    );

    useEffect(() => {
        if (authLoading) return;
        if (!token) {
            router.replace("/auth/login?next=/admin");
            return;
        }
        if (user?.capabilities && !user.capabilities.isSuperAdmin) {
            toast.error("Super Admin access required", { id: "super-admin-forbidden" });
            router.replace("/projects");
        }
    }, [authLoading, token, user?.capabilities, router]);

    const activeQueryMap = {
        attention: attentionQuery,
        orgs: orgsQuery,
        setup: orgsQuery,
        vercel: vercelQuery,
        github: githubQuery,
        database: dbQuery,
        admins: adminsQuery,
    } as const;

    const currentQuery = activeQueryMap[activeTab];
    const loadingTab = manualRefreshing || (currentQuery.isLoading && !currentQuery.data);

    const refreshCurrentTab = useCallback(
        async (bypassUpstreamCache = false) => {
            if (!token) return;
            setManualRefreshing(true);
            try {
                if (bypassUpstreamCache) {
                    if (activeTab === "attention") {
                        const res = await authFetch(ADMIN_ENDPOINTS.attention(includeAck, true));
                        const fresh = await readApiJson<AttentionOverview>(res);
                        await attentionQuery.mutate(fresh, { revalidate: false });
                        return;
                    }
                    if (activeTab === "vercel") {
                        const res = await authFetch(ADMIN_ENDPOINTS.vercelOverview(vercelLogLevel, true));
                        const fresh = await readApiJson<VercelOverview>(res);
                        await vercelQuery.mutate(fresh, { revalidate: false });
                        return;
                    }
                    if (activeTab === "github") {
                        const res = await authFetch(ADMIN_ENDPOINTS.githubOverview(true));
                        const fresh = await readApiJson<GithubOverview>(res);
                        await githubQuery.mutate(fresh, { revalidate: false });
                        return;
                    }
                }
                await currentQuery.mutate();
            } catch (err) {
                handleFetchError(err);
            } finally {
                setManualRefreshing(false);
            }
        },
        [token, activeTab, includeAck, vercelLogLevel, authFetch, attentionQuery, vercelQuery, githubQuery, currentQuery, handleFetchError]
    );

    if (authLoading || (!token && !forbidden)) {
        return <Loading label="Verifying Super Admin session" />;
    }

    if (forbidden) {
        return <Loading label="Redirecting to workspace" />;
    }

    const attention = attentionQuery.data || null;
    const orgs = orgsQuery.data || null;
    const vercel = vercelQuery.data || null;
    const github = githubQuery.data || null;
    const dbOps = dbQuery.data || null;
    const admins = adminsQuery.data || null;

    const callerRole: PlatformAdminRole =
        attention?.callerRole || orgs?.callerRole || admins?.callerRole || user?.capabilities?.superAdminRole || "VIEWER";
    const alertCount = attention ? attention.counts.critical + attention.counts.warning : 0;

    const handleAcknowledge = async (fingerprint: string, category: string) => {
        const res = await authFetch(ADMIN_ENDPOINTS.ackAlert(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fingerprint, category, hours: 24 }),
        });
        await readApiJson(res);
        toast.success("Alert snoozed for 24h");
        await attentionQuery.mutate();
    };

    const handleRedeploy = async (targetKey: "frontend" | "backend" | "pdf") => {
        const res = await authFetch(ADMIN_ENDPOINTS.vercelRedeploy(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ targetKey }),
        });
        await readApiJson(res);
        toast.success(`Triggered production redeploy for ${targetKey}`);
        await refreshCurrentTab(true);
    };

    const handleRerunWorkflow = async (runId: number) => {
        const res = await authFetch(ADMIN_ENDPOINTS.githubRerun(runId), { method: "POST" });
        await readApiJson(res);
        toast.success("Re-run requested for failed workflow jobs");
        await refreshCurrentTab(true);
    };

    const handleRecoverStalled = async () => {
        const res = await authFetch(ADMIN_ENDPOINTS.recoverStalled(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ minAgeMinutes: 30 }),
        });
        const result = await readApiJson<{ recoveredCount: number }>(res);
        toast.success(`Marked ${result.recoveredCount} stalled job(s) as FAILED`);
        await dbQuery.mutate();
    };

    const handleUpdateOrgBilling = async (orgId: string, patch: OrgBillingUpdateInput) => {
        const res = await authFetch(ADMIN_ENDPOINTS.orgBilling(orgId), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(patch),
        });
        await readApiJson(res);
        toast.success("Organization plan & onboarding updated");
        await Promise.all([orgsQuery.mutate(), attentionQuery.mutate()]);
    };

    const handleSetupOrg = async (orgId: string, input: OrgSetupInput): Promise<string | null> => {
        const res = await authFetch(ADMIN_ENDPOINTS.orgBilling(orgId), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
        });
        const data = await readApiJson<{ warning?: string; confirmation?: SetupConfirmation }>(res);
        toast.success(data?.confirmation?.sent ? "Organization set up, confirmation email sent" : "Organization set up");
        await Promise.all([orgsQuery.mutate(), attentionQuery.mutate()]);
        return joinNotes(data?.warning, confirmationNote(data?.confirmation));
    };

    const handleSetupTeam = async (input: TeamSetupInput): Promise<string | null> => {
        const res = await authFetch(ADMIN_ENDPOINTS.userPlan(), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
        });
        const data = await readApiJson<{ warning?: string; confirmation?: SetupConfirmation }>(res);
        toast.success(data?.confirmation?.sent ? "Team set up, confirmation email sent" : "Team set up");
        return joinNotes(data?.warning, confirmationNote(data?.confirmation));
    };

    const handleProvisionOrgTei = async (orgId: string, opsManagedTeiUrl: string | null) => {
        const res = await authFetch(ADMIN_ENDPOINTS.orgTei(orgId), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ opsManagedTeiUrl }),
        });
        await readApiJson(res);
        toast.success(opsManagedTeiUrl ? "Managed indexing URL saved" : "Cleared managed indexing URL");
        await Promise.all([orgsQuery.mutate(), attentionQuery.mutate()]);
    };

    const handleCreateOrgSetupInvite = async (orgId: string, email: string) => {
        const res = await authFetch(ADMIN_ENDPOINTS.orgSetupInvite(orgId), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email }),
        });
        const data = await readApiJson<{ inviteUrl: string }>(res);
        toast.success("48h Admin setup invite created");
        return data.inviteUrl;
    };

    const handleCreateOrgSetupFeeLink = async (orgId: string, email: string) => {
        const res = await authFetch(ADMIN_ENDPOINTS.orgSetupFeeLink(orgId), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email }),
        });
        const data = await readApiJson<{ checkoutUrl: string }>(res);
        toast.success("Payment link created. It works once and lasts 24 hours.");
        return data.checkoutUrl;
    };

    const handleCheckRefund = async (orgId: string, kind: "plan" | "setup") => {
        const res = await authFetch(ADMIN_ENDPOINTS.refundCheck(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind, orgId }),
        });
        return readApiJson<RefundCheckResult>(res);
    };

    const handleCheckAccountRefund = async (email: string) => {
        const res = await authFetch(ADMIN_ENDPOINTS.refundCheck(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind: "plan", email }),
        });
        return readApiJson<RefundCheckResult>(res);
    };

    const handleInviteAdmin = async (email: string, role: PlatformAdminRole) => {
        const res = await authFetch(ADMIN_ENDPOINTS.invites(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, role }),
        });
        const data = await readApiJson<{ inviteUrl: string }>(res);
        toast.success(`Invite created for ${email}`);
        await adminsQuery.mutate();
        return data.inviteUrl;
    };

    const handleRevokeInvite = async (inviteId: string) => {
        const res = await authFetch(ADMIN_ENDPOINTS.revokeInvite(inviteId), { method: "DELETE" });
        await readApiJson(res);
        toast.success("Invite revoked");
        await adminsQuery.mutate();
    };

    const handleChangeRole = async (adminId: string, role: PlatformAdminRole) => {
        const res = await authFetch(ADMIN_ENDPOINTS.adminRecord(adminId), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ role }),
        });
        await readApiJson(res);
        toast.success(`Updated role to ${role}`);
        await adminsQuery.mutate();
    };

    const handleRevokeAdmin = async (adminId: string) => {
        const res = await authFetch(ADMIN_ENDPOINTS.adminRecord(adminId), { method: "DELETE" });
        await readApiJson(res);
        toast.success("Super Admin access revoked");
        await adminsQuery.mutate();
    };

    return (
        <AdminPortalShell
            activeTab={activeTab}
            onSelectTab={setTab}
            callerRole={callerRole}
            alertCount={alertCount}
            actions={
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-1.5"
                    disabled={loadingTab}
                    onClick={() => void refreshCurrentTab(true)}
                >
                    <RefreshCw className={`h-3.5 w-3.5 ${loadingTab ? "animate-spin" : ""}`} />
                    Refresh
                </Button>
            }
        >
            {activeTab === "attention" && (
                <AttentionPanel
                    data={attention}
                    loading={loadingTab}
                    callerRole={callerRole}
                    includeAck={includeAck}
                    onToggleIncludeAck={setIncludeAck}
                    onAcknowledge={handleAcknowledge}
                    onNavigateTab={setTab}
                />
            )}
            {activeTab === "orgs" && callerRole === "FULL_ADMIN" && (
                <AccountRefundCheck onCheck={handleCheckAccountRefund} />
            )}
            {activeTab === "orgs" && (
                <OrgsPanel
                    data={orgs}
                    loading={loadingTab}
                    callerRole={callerRole}
                    onUpdateBilling={handleUpdateOrgBilling}
                    onProvisionTei={handleProvisionOrgTei}
                    onCreateSetupInvite={handleCreateOrgSetupInvite}
                    onCreateSetupFeeLink={handleCreateOrgSetupFeeLink}
                    onCheckRefund={handleCheckRefund}
                />
            )}
            {activeTab === "setup" && (
                <CustomerSetupPanel
                    data={orgs}
                    loading={loadingTab}
                    callerRole={callerRole}
                    onSetupOrg={handleSetupOrg}
                    onSetupTeam={handleSetupTeam}
                />
            )}
            {activeTab === "vercel" && (
                <VercelPanel
                    data={vercel}
                    loading={loadingTab}
                    callerRole={callerRole}
                    logLevel={vercelLogLevel}
                    onChangeLogLevel={setVercelLogLevel}
                    onRedeploy={handleRedeploy}
                />
            )}
            {activeTab === "github" && (
                <GithubPanel
                    data={github}
                    loading={loadingTab}
                    callerRole={callerRole}
                    onRerunWorkflow={handleRerunWorkflow}
                />
            )}
            {activeTab === "database" && (
                <DatabasePanel
                    data={dbOps}
                    loading={loadingTab}
                    callerRole={callerRole}
                    onRecoverStalled={handleRecoverStalled}
                />
            )}
            {activeTab === "admins" && (
                <AdminsPanel
                    data={admins}
                    loading={loadingTab}
                    callerRole={callerRole}
                    onInvite={handleInviteAdmin}
                    onRevokeInvite={handleRevokeInvite}
                    onChangeRole={handleChangeRole}
                    onRevokeAdmin={handleRevokeAdmin}
                />
            )}
        </AdminPortalShell>
    );
}

export default function SuperAdminPortalPage() {
    return (
        <Suspense fallback={<Loading label="Loading Super Admin portal" />}>
            <SuperAdminPortalInner />
        </Suspense>
    );
}
