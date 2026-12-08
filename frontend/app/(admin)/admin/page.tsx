"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/org/ui";
import { AdminPortalShell, type AdminTabKey } from "@/components/admin/admin-portal-shell";
import { AttentionPanel } from "@/components/admin/attention-panel";
import { VercelPanel } from "@/components/admin/vercel-panel";
import { GithubPanel } from "@/components/admin/github-panel";
import { DatabasePanel } from "@/components/admin/database-panel";
import { AdminsPanel } from "@/components/admin/admins-panel";
import {
    ADMIN_ENDPOINTS,
    type AdminsOverview,
    type AttentionOverview,
    type DbOpsOverview,
    type GithubOverview,
    type PlatformAdminRole,
    type VercelOverview,
} from "@/lib/admin-api";
import { readApiJson } from "@/lib/org-api";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";

const VALID_TABS: AdminTabKey[] = ["attention", "vercel", "github", "database", "admins"];

function SuperAdminPortalInner() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const { user, token, isLoading: authLoading } = useAuth();
    const authFetch = useAuthFetch();

    const rawTab = searchParams.get("tab") as AdminTabKey | null;
    const activeTab: AdminTabKey = rawTab && VALID_TABS.includes(rawTab) ? rawTab : "attention";

    const [includeAck, setIncludeAck] = useState(false);
    const [vercelLogLevel, setVercelLogLevel] = useState<"error" | "error_warning" | "all">("error_warning");

    const [attention, setAttention] = useState<AttentionOverview | null>(null);
    const [vercel, setVercel] = useState<VercelOverview | null>(null);
    const [github, setGithub] = useState<GithubOverview | null>(null);
    const [dbOps, setDbOps] = useState<DbOpsOverview | null>(null);
    const [admins, setAdmins] = useState<AdminsOverview | null>(null);
    const [loadingTab, setLoadingTab] = useState(true);
    const [forbidden, setForbidden] = useState(false);

    const setTab = useCallback(
        (tab: AdminTabKey) => {
            router.replace(tab === "attention" ? "/admin" : `/admin?tab=${tab}`);
        },
        [router]
    );

    const loadActiveTab = useCallback(async () => {
        if (!token) return;
        setLoadingTab(true);
        try {
            if (activeTab === "attention") {
                const res = await authFetch(ADMIN_ENDPOINTS.attention(includeAck));
                const data = await readApiJson<AttentionOverview>(res);
                setAttention(data);
            } else if (activeTab === "vercel") {
                const res = await authFetch(ADMIN_ENDPOINTS.vercelOverview(vercelLogLevel));
                const data = await readApiJson<VercelOverview>(res);
                setVercel(data);
            } else if (activeTab === "github") {
                const res = await authFetch(ADMIN_ENDPOINTS.githubOverview());
                const data = await readApiJson<GithubOverview>(res);
                setGithub(data);
            } else if (activeTab === "database") {
                const res = await authFetch(ADMIN_ENDPOINTS.dbOverview());
                const data = await readApiJson<DbOpsOverview>(res);
                setDbOps(data);
            } else if (activeTab === "admins") {
                const res = await authFetch(ADMIN_ENDPOINTS.admins());
                const data = await readApiJson<AdminsOverview>(res);
                setAdmins(data);
            }
            setForbidden(false);
        } catch (err) {
            const status = (err as { statusCode?: number })?.statusCode;
            if (status === 403) {
                setForbidden(true);
                toast.error("Super Admin access required", { id: "super-admin-forbidden" });
                router.replace("/projects");
                return;
            }
            toast.error(err instanceof Error ? err.message : "Failed to load Super Admin data");
        } finally {
            setLoadingTab(false);
        }
    }, [token, activeTab, includeAck, vercelLogLevel, authFetch, router]);

    useEffect(() => {
        if (authLoading) return;
        if (!token) {
            router.replace("/auth/login?next=/admin");
            return;
        }
        if (user?.capabilities && !user.capabilities.isSuperAdmin) {
            toast.error("Super Admin access required", { id: "super-admin-forbidden" });
            router.replace("/projects");
            return;
        }
        void Promise.resolve().then(() => loadActiveTab());
    }, [authLoading, token, user?.capabilities, router, loadActiveTab]);

    if (authLoading || (!token && !forbidden)) {
        return <Loading label="Verifying Super Admin session" />;
    }

    if (forbidden) {
        return <Loading label="Redirecting to workspace" />;
    }

    const callerRole: PlatformAdminRole =
        attention?.callerRole || admins?.callerRole || user?.capabilities?.superAdminRole || "VIEWER";
    const alertCount = attention ? attention.counts.critical + attention.counts.warning : 0;

    const handleAcknowledge = async (fingerprint: string, category: string) => {
        const res = await authFetch(ADMIN_ENDPOINTS.ackAlert(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fingerprint, category, hours: 24 }),
        });
        await readApiJson(res);
        toast.success("Alert snoozed for 24h");
        await loadActiveTab();
    };

    const handleRedeploy = async (targetKey: "frontend" | "backend" | "pdf") => {
        const res = await authFetch(ADMIN_ENDPOINTS.vercelRedeploy(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ targetKey }),
        });
        await readApiJson(res);
        toast.success(`Triggered production redeploy for ${targetKey}`);
        await loadActiveTab();
    };

    const handleRerunWorkflow = async (runId: number) => {
        const res = await authFetch(ADMIN_ENDPOINTS.githubRerun(runId), { method: "POST" });
        await readApiJson(res);
        toast.success("Re-run requested for failed workflow jobs");
        await loadActiveTab();
    };

    const handleRecoverStalled = async () => {
        const res = await authFetch(ADMIN_ENDPOINTS.recoverStalled(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ minAgeMinutes: 30 }),
        });
        const result = await readApiJson<{ recoveredCount: number }>(res);
        toast.success(`Marked ${result.recoveredCount} stalled job(s) as FAILED`);
        await loadActiveTab();
    };

    const handleInviteAdmin = async (email: string, role: PlatformAdminRole) => {
        const res = await authFetch(ADMIN_ENDPOINTS.invites(), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, role }),
        });
        const data = await readApiJson<{ inviteUrl: string }>(res);
        toast.success(`Invite created for ${email}`);
        await loadActiveTab();
        return data.inviteUrl;
    };

    const handleRevokeInvite = async (inviteId: string) => {
        const res = await authFetch(ADMIN_ENDPOINTS.revokeInvite(inviteId), { method: "DELETE" });
        await readApiJson(res);
        toast.success("Invite revoked");
        await loadActiveTab();
    };

    const handleChangeRole = async (adminId: string, role: PlatformAdminRole) => {
        const res = await authFetch(ADMIN_ENDPOINTS.adminRecord(adminId), {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ role }),
        });
        await readApiJson(res);
        toast.success(`Updated role to ${role}`);
        await loadActiveTab();
    };

    const handleRevokeAdmin = async (adminId: string) => {
        const res = await authFetch(ADMIN_ENDPOINTS.adminRecord(adminId), { method: "DELETE" });
        await readApiJson(res);
        toast.success("Super Admin access revoked");
        await loadActiveTab();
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
                    onClick={() => void loadActiveTab()}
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
