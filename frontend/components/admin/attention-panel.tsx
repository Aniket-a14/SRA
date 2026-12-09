"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Eye, EyeOff, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AttentionOverview, PlatformAdminRole } from "@/lib/admin-api";
import type { AdminTabKey } from "@/components/admin/admin-portal-shell";
import { panelClass, subtlePanelClass } from "@/components/org/ui";
import { cn } from "@/lib/utils";

interface AttentionPanelProps {
    data: AttentionOverview | null;
    loading: boolean;
    callerRole: PlatformAdminRole;
    includeAck: boolean;
    onToggleIncludeAck: (next: boolean) => void;
    onAcknowledge: (fingerprint: string, category: string) => Promise<void>;
    onNavigateTab: (tab: AdminTabKey) => void;
}

export function AttentionPanel({
    data,
    loading,
    callerRole,
    includeAck,
    onToggleIncludeAck,
    onAcknowledge,
    onNavigateTab,
}: AttentionPanelProps) {
    const [busyFingerprint, setBusyFingerprint] = React.useState<string | null>(null);

    if (loading && !data) {
        return <div className={`${panelClass} p-6 text-sm text-muted-foreground`}>Scanning production signals...</div>;
    }

    if (!data) {
        return <div className={`${panelClass} p-6 text-sm text-muted-foreground`}>No operational signal data available.</div>;
    }

    const canMutate = callerRole === "FULL_ADMIN";

    const handleAck = async (fingerprint: string, category: string) => {
        setBusyFingerprint(fingerprint);
        try {
            await onAcknowledge(fingerprint, category);
        } finally {
            setBusyFingerprint(null);
        }
    };

    return (
        <div className="space-y-6">
            {/* Compact Health Strip */}
            <div className={`${subtlePanelClass} flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-mono uppercase">
                        <span
                            className={cn(
                                "h-2 w-2 rounded-full",
                                data.integrations.databaseStatus === "UP" ? "bg-emerald-500" : "bg-destructive"
                            )}
                        />
                        Postgres: {data.integrations.databaseStatus}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-mono uppercase text-muted-foreground">
                        Redis: {data.integrations.redisStatus}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-mono uppercase text-muted-foreground">
                        Vercel: {data.integrations.vercelConfigured ? "Connected" : "Unconfigured"}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-mono uppercase text-muted-foreground">
                        GitHub: {data.integrations.githubConfigured ? "Connected" : "Unconfigured"}
                    </span>
                </div>

                {data.counts.acknowledged > 0 && (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1.5 text-xs"
                        onClick={() => onToggleIncludeAck(!includeAck)}
                    >
                        {includeAck ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        {includeAck ? "Hide snoozed" : `Show snoozed (${data.counts.acknowledged})`}
                    </Button>
                )}
            </div>

            {/* Strictly Aggregate Non-PII Metrics */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                    { label: "Users", value: data.quickMetrics.users },
                    { label: "Orgs", value: data.quickMetrics.organizations },
                    { label: "Active Sessions", value: data.quickMetrics.activeSessions },
                    { label: "Stalled Jobs", value: data.quickMetrics.stalledJobs },
                    { label: "24h Failed", value: data.quickMetrics.failedAnalyses24h },
                    { label: "24h Tokens", value: data.quickMetrics.tokens24h.toLocaleString() },
                ].map((metric) => (
                    <div key={metric.label} className={`${panelClass} px-4 py-3`}>
                        <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">{metric.label}</p>
                        <p className="mt-1 text-xl font-semibold tabular-nums">{metric.value}</p>
                    </div>
                ))}
            </div>

            {/* Active Actionable Alerts */}
            {data.alerts.length === 0 ? (
                <div className={`${panelClass} flex flex-col items-center justify-center gap-2 py-12 text-center`}>
                    <CheckCircle2 className="h-8 w-8 text-emerald-500" />
                    <p className="text-sm font-medium">All tracked systems are healthy</p>
                    <p className="max-w-md text-xs text-muted-foreground">
                        No deployment failures, missing production keys, stalled pipelines, or quota alerts need your attention right now.
                    </p>
                </div>
            ) : (
                <div className="space-y-3">
                    {data.alerts.map((alert) => (
                        <div
                            key={alert.fingerprint}
                            className={cn(
                                panelClass,
                                "flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between",
                                alert.severity === "CRITICAL" && "border-destructive/40 bg-destructive/5",
                                alert.severity === "WARNING" && "border-amber-500/40 bg-amber-500/5",
                                alert.acknowledged && "opacity-70"
                            )}
                        >
                            <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span
                                        className={cn(
                                            "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase",
                                            alert.severity === "CRITICAL"
                                                ? "bg-destructive text-destructive-foreground"
                                                : "bg-amber-500/20 text-amber-800 dark:text-amber-300"
                                        )}
                                    >
                                        <AlertTriangle className="h-3 w-3" />
                                        {alert.severity}
                                    </span>
                                    <span className="font-mono text-[10px] uppercase text-muted-foreground">{alert.category}</span>
                                    {alert.acknowledged && (
                                        <span className="font-mono text-[10px] uppercase text-emerald-600 dark:text-emerald-400">
                                            Snoozed
                                        </span>
                                    )}
                                </div>
                                <h3 className="text-sm font-medium">{alert.title}</h3>
                                <p className="text-xs text-muted-foreground">{alert.summary}</p>
                            </div>

                            <div className="flex shrink-0 flex-wrap items-center gap-2">
                                {alert.actionTab !== "attention" && (
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className="h-7 text-xs"
                                        onClick={() => onNavigateTab(alert.actionTab)}
                                    >
                                        Inspect
                                    </Button>
                                )}
                                {alert.externalUrl && (
                                    <Button type="button" variant="outline" size="sm" className="h-7 text-xs" asChild>
                                        <a href={alert.externalUrl} target="_blank" rel="noopener noreferrer">
                                            Open
                                            <ExternalLink className="ml-1 h-3 w-3" />
                                        </a>
                                    </Button>
                                )}
                                {canMutate && !alert.acknowledged && (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        className="h-7 gap-1 text-xs"
                                        disabled={busyFingerprint === alert.fingerprint}
                                        onClick={() => handleAck(alert.fingerprint, alert.category)}
                                    >
                                        <ShieldCheck className="h-3.5 w-3.5" />
                                        {busyFingerprint === alert.fingerprint ? "Snoozing..." : "Acknowledge 24h"}
                                    </Button>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
