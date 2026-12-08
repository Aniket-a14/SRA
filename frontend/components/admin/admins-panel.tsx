"use client";

import React from "react";
import { Check, Copy, ShieldAlert, Trash2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { panelClass, subtlePanelClass } from "@/components/org/ui";
import { useAuth } from "@/lib/auth-context";
import type { AdminsOverview, PlatformAdminRole } from "@/lib/admin-api";

interface AdminsPanelProps {
    data: AdminsOverview | null;
    loading: boolean;
    callerRole: PlatformAdminRole;
    onInvite: (email: string, role: PlatformAdminRole) => Promise<string | null>;
    onRevokeInvite: (inviteId: string) => Promise<void>;
    onChangeRole: (adminId: string, role: PlatformAdminRole) => Promise<void>;
    onRevokeAdmin: (adminId: string) => Promise<void>;
}

export function AdminsPanel({
    data,
    loading,
    callerRole,
    onInvite,
    onRevokeInvite,
    onChangeRole,
    onRevokeAdmin,
}: AdminsPanelProps) {
    const { user } = useAuth();
    const [email, setEmail] = React.useState("");
    const [role, setRole] = React.useState<PlatformAdminRole>("VIEWER");
    const [submitting, setSubmitting] = React.useState(false);
    const [latestInviteUrl, setLatestInviteUrl] = React.useState<string | null>(null);
    const [copied, setCopied] = React.useState(false);

    if (loading && !data) {
        return <div className={`${panelClass} p-6 text-sm text-muted-foreground`}>Loading Super Admin governance...</div>;
    }

    if (!data) {
        return <div className={`${panelClass} p-6 text-sm text-muted-foreground`}>No Super Admin governance data available.</div>;
    }

    const canMutate = callerRole === "FULL_ADMIN";

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!email.trim()) return;
        setSubmitting(true);
        try {
            const url = await onInvite(email.trim().toLowerCase(), role);
            if (url) {
                setLatestInviteUrl(url);
                setEmail("");
            }
        } finally {
            setSubmitting(false);
        }
    };

    const copyInviteUrl = async () => {
        if (!latestInviteUrl) return;
        await navigator.clipboard.writeText(latestInviteUrl);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div className="space-y-6">
            {/* Invite Form (FULL_ADMIN only) */}
            {canMutate && (
                <form onSubmit={handleSubmit} className={`${panelClass} space-y-4 p-4`}>
                    <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                        Invite Co-Admin (Email-Bound 48h Link)
                    </h3>
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                        <Input
                            type="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="teammate@gmail.com"
                            className="flex-1"
                        />
                        <select
                            aria-label="Admin role"
                            value={role}
                            onChange={(e) => setRole(e.target.value as PlatformAdminRole)}
                            className="h-9 rounded-md border border-foreground/20 bg-background px-3 text-xs font-medium"
                        >
                            <option value="VIEWER">Viewer (Read-Only Ops)</option>
                            <option value="FULL_ADMIN">Full Admin (Ops + Invites)</option>
                        </select>
                        <Button type="submit" disabled={submitting || !email.trim()} className="gap-1.5">
                            <UserPlus className="h-4 w-4" />
                            {submitting ? "Creating..." : "Create invite"}
                        </Button>
                    </div>

                    {latestInviteUrl && (
                        <div className={`${subtlePanelClass} flex flex-wrap items-center justify-between gap-2 p-3 text-xs`}>
                            <span className="truncate font-mono">{latestInviteUrl}</span>
                            <Button type="button" size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={copyInviteUrl}>
                                {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                                {copied ? "Copied" : "Copy link"}
                            </Button>
                        </div>
                    )}
                </form>
            )}

            {/* Active Super Admins */}
            <div className={`${panelClass} space-y-3 p-4`}>
                <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                    Super Admin Roster
                </h3>
                <div className="divide-y divide-foreground/10 text-xs">
                    {data.admins.map((admin) => {
                        const isSelf = admin.userId === user?.id;
                        const locked = admin.isBootstrap || isSelf || admin.status !== "ACTIVE";
                        return (
                            <div key={admin.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                                <div className="min-w-0 space-y-0.5">
                                    <div className="flex items-center gap-2">
                                        <span className="font-medium">{admin.email}</span>
                                        {admin.isBootstrap && (
                                            <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-amber-800 dark:text-amber-300">
                                                <ShieldAlert className="h-2.5 w-2.5" />
                                                Bootstrap Owner
                                            </span>
                                        )}
                                        {admin.status === "REVOKED" && (
                                            <span className="rounded bg-destructive/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-destructive">
                                                Revoked
                                            </span>
                                        )}
                                    </div>
                                    <p className="font-mono text-[11px] text-muted-foreground">
                                        Role: {admin.role} · Added {new Date(admin.createdAt).toLocaleDateString()}
                                    </p>
                                </div>

                                {canMutate && !locked && (
                                    <div className="flex items-center gap-2">
                                        <select
                                            aria-label={`Role for ${admin.email}`}
                                            value={admin.role}
                                            onChange={(e) => void onChangeRole(admin.id, e.target.value as PlatformAdminRole)}
                                            className="h-7 rounded border border-foreground/20 bg-background px-2 font-mono text-[11px]"
                                        >
                                            <option value="VIEWER">VIEWER</option>
                                            <option value="FULL_ADMIN">FULL_ADMIN</option>
                                        </select>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            className="h-7 gap-1 text-xs text-destructive hover:text-destructive"
                                            onClick={() => void onRevokeAdmin(admin.id)}
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                            Revoke
                                        </Button>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* Pending Invites */}
            {data.pendingInvites.length > 0 && (
                <div className={`${panelClass} space-y-3 p-4`}>
                    <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                        Pending Invitations
                    </h3>
                    <div className="divide-y divide-foreground/10 text-xs">
                        {data.pendingInvites.map((inv) => (
                            <div key={inv.id} className="flex items-center justify-between gap-2 py-2">
                                <div>
                                    <span className="font-medium">{inv.email}</span>
                                    <span className="ml-2 font-mono text-[11px] text-muted-foreground">
                                        {inv.role} · expires {new Date(inv.expiresAt).toLocaleString()}
                                    </span>
                                </div>
                                {canMutate && (
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="h-7 text-xs text-destructive hover:text-destructive"
                                        onClick={() => void onRevokeInvite(inv.id)}
                                    >
                                        Revoke
                                    </Button>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Recent Platform Ops Audit Trail */}
            {data.recentEvents.length > 0 && (
                <div className={`${panelClass} space-y-3 p-4`}>
                    <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                        Recent Super Admin Governance & Ops Events
                    </h3>
                    <div className="divide-y divide-foreground/10 font-mono text-[11px]">
                        {data.recentEvents.slice(0, 15).map((ev) => (
                            <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                                <span>
                                    {ev.action} · {ev.resource || "System"} ({ev.status})
                                </span>
                                <span className="text-muted-foreground">{new Date(ev.createdAt).toLocaleString()}</span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
