"use client";

import React from "react";
import { AlertTriangle, ExternalLink, GitBranch, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { panelClass } from "@/components/org/ui";
import type { GithubOverview, PlatformAdminRole } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

interface GithubPanelProps {
    data: GithubOverview | null;
    loading: boolean;
    callerRole: PlatformAdminRole;
    onRerunWorkflow: (runId: number) => Promise<void>;
}

export function GithubPanel({ data, loading, callerRole, onRerunWorkflow }: GithubPanelProps) {
    const [rerunningId, setRerunningId] = React.useState<number | null>(null);

    if (loading && !data) {
        return <div className={`${panelClass} p-6 text-sm text-muted-foreground`}>Loading GitHub repository status...</div>;
    }

    if (!data || !data.configured) {
        return (
            <div className={`${panelClass} space-y-2 p-6`}>
                <div className="flex items-center gap-2 text-sm font-medium">
                    <GitBranch className="h-4 w-4 text-muted-foreground" />
                    GitHub integration is not configured yet
                </div>
                <p className="text-xs text-muted-foreground">
                    Set a read-only <code className="font-mono">GITHUB_TOKEN</code> on the backend service to inspect GitHub Actions workflows, deployments, and SHA drift against Vercel production.
                </p>
            </div>
        );
    }

    const canMutate = callerRole === "FULL_ADMIN";

    const handleRerun = async (runId: number) => {
        setRerunningId(runId);
        try {
            await onRerunWorkflow(runId);
        } finally {
            setRerunningId(null);
        }
    };

    return (
        <div className="space-y-6">
            {/* Main Head & Drift Strip */}
            <div className={`${panelClass} flex flex-wrap items-center justify-between gap-4 p-4`}>
                <div>
                    <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                        {data.repo} (main HEAD)
                    </p>
                    <p className="mt-1 font-mono text-sm font-medium">
                        {data.mainHead?.shortSha || "unknown"} — {data.mainHead?.message || "No commit summary"}
                    </p>
                </div>
                {data.shaDrift.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                        {data.shaDrift.map((drift) => (
                            <span
                                key={drift.targetKey}
                                className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-[11px] text-amber-800 dark:text-amber-300"
                            >
                                <AlertTriangle className="h-3 w-3" />
                                {drift.label}: prod {drift.deployedShortSha} vs main {drift.mainShortSha}
                            </span>
                        ))}
                    </div>
                )}
            </div>

            {data.fetchError && (
                <div className={`${panelClass} border-destructive/40 p-4 text-xs text-destructive`}>{data.fetchError}</div>
            )}

            {/* Workflow Runs */}
            <div className={`${panelClass} space-y-3 p-4`}>
                <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                    GitHub Actions Runs (Main Critical Workflows First)
                </h3>
                <div className="divide-y divide-foreground/10 text-xs">
                    {data.workflows.map((run) => {
                        const failed = run.status === "completed" && ["failure", "timed_out", "cancelled"].includes(run.conclusion || "");
                        return (
                            <div key={run.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                    <span
                                        className={cn(
                                            "rounded px-1.5 py-0.5 font-mono text-[10px] uppercase",
                                            failed
                                                ? "bg-destructive text-destructive-foreground"
                                                : run.conclusion === "success"
                                                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                                    : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                                        )}
                                    >
                                        {run.conclusion || run.status}
                                    </span>
                                    <span className="font-medium">{run.name}</span>
                                    <span className="font-mono text-muted-foreground">{run.headBranch}</span>
                                    {run.shortSha && <span className="font-mono text-muted-foreground">{run.shortSha}</span>}
                                    {run.isCriticalMain && (
                                        <span className="rounded border border-foreground/15 px-1.5 py-0.5 font-mono text-[9px] uppercase">
                                            Main Gate
                                        </span>
                                    )}
                                </div>
                                <div className="flex items-center gap-2">
                                    {canMutate && failed && (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            className="h-7 gap-1 text-xs"
                                            disabled={rerunningId === run.id}
                                            onClick={() => handleRerun(run.id)}
                                        >
                                            <RotateCcw className={cn("h-3 w-3", rerunningId === run.id && "animate-spin")} />
                                            Re-run failed
                                        </Button>
                                    )}
                                    {run.htmlUrl && (
                                        <a
                                            href={run.htmlUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                                        >
                                            Run
                                            <ExternalLink className="h-3 w-3" />
                                        </a>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* GitHub Deployments */}
            {data.deployments.length > 0 && (
                <div className={`${panelClass} space-y-3 p-4`}>
                    <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                        Recent GitHub Deployments
                    </h3>
                    <div className="divide-y divide-foreground/10 text-xs">
                        {data.deployments.map((dep) => (
                            <div key={dep.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                <div className="flex items-center gap-2">
                                    <span className="rounded bg-foreground/10 px-1.5 py-0.5 font-mono text-[10px] uppercase">
                                        {dep.state}
                                    </span>
                                    <span className="font-medium">{dep.environment}</span>
                                    <span className="font-mono text-muted-foreground">{dep.shortSha}</span>
                                </div>
                                {dep.targetUrl && (
                                    <a
                                        href={dep.targetUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                                    >
                                        Target
                                        <ExternalLink className="h-3 w-3" />
                                    </a>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}
