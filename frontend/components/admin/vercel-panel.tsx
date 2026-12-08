"use client";

import React from "react";
import { AlertCircle, Cloud, ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { panelClass, subtlePanelClass } from "@/components/org/ui";
import type { PlatformAdminRole, VercelOverview } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

interface VercelPanelProps {
    data: VercelOverview | null;
    loading: boolean;
    callerRole: PlatformAdminRole;
    logLevel: "error" | "error_warning" | "all";
    onChangeLogLevel: (level: "error" | "error_warning" | "all") => void;
    onRedeploy: (targetKey: "frontend" | "backend" | "pdf") => Promise<void>;
}

export function VercelPanel({
    data,
    loading,
    callerRole,
    logLevel,
    onChangeLogLevel,
    onRedeploy,
}: VercelPanelProps) {
    const [redeployingKey, setRedeployingKey] = React.useState<string | null>(null);
    const [selectedTarget, setSelectedTarget] = React.useState<"frontend" | "backend" | "pdf">("backend");

    if (loading && !data) {
        return <div className={`${panelClass} p-6 text-sm text-muted-foreground`}>Loading Vercel project telemetry...</div>;
    }

    if (!data || !data.configured) {
        return (
            <div className={`${panelClass} space-y-2 p-6`}>
                <div className="flex items-center gap-2 text-sm font-medium">
                    <Cloud className="h-4 w-4 text-muted-foreground" />
                    Vercel integration is not configured yet
                </div>
                <p className="text-xs text-muted-foreground">
                    Set <code className="font-mono">VERCEL_TOKEN</code> (and{" "}
                    <code className="font-mono">VERCEL_FRONTEND_PROJECT_ID</code>,{" "}
                    <code className="font-mono">VERCEL_BACKEND_PROJECT_ID</code>,{" "}
                    <code className="font-mono">VERCEL_PDF_PROJECT_ID</code>) on the backend service to inspect deployments, scrubbed runtime logs, and env key drift.
                </p>
            </div>
        );
    }

    const canMutate = callerRole === "FULL_ADMIN";
    const activeTarget = data.targets.find((t) => t.key === selectedTarget) || data.targets[0];

    const triggerRedeploy = async (key: "frontend" | "backend" | "pdf") => {
        setRedeployingKey(key);
        try {
            await onRedeploy(key);
        } finally {
            setRedeployingKey(null);
        }
    };

    return (
        <div className="space-y-6">
            {/* Project Selector Cards */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {data.targets.map((target) => {
                    const isSelected = activeTarget?.key === target.key;
                    const badgeLabel = !target.configured
                        ? "NOT CONFIGURED"
                        : target.fetchError
                            ? "API ERROR"
                            : (target.latestProduction?.state || "NO DEPLOYS");
                    return (
                        <div
                            key={target.key}
                            onClick={() => setSelectedTarget(target.key)}
                            className={cn(
                                panelClass,
                                "cursor-pointer space-y-3 p-4 transition-colors",
                                isSelected ? "border-foreground" : "hover:border-foreground/30"
                            )}
                        >
                            <div className="flex items-center justify-between">
                                <span className="text-sm font-medium">{target.label}</span>
                                <span
                                    className={cn(
                                        "rounded px-1.5 py-0.5 font-mono text-[10px] uppercase",
                                        badgeLabel === "READY"
                                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                            : target.configured && !target.fetchError
                                                ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                                                : target.configured
                                                    ? "bg-destructive/15 text-destructive"
                                                    : "bg-muted text-muted-foreground"
                                    )}
                                >
                                    {badgeLabel}
                                </span>
                            </div>

                            {target.configured ? (
                                target.fetchError ? (
                                    <p className="text-xs text-destructive">{target.fetchError}</p>
                                ) : (
                                    <div className="space-y-1 text-xs text-muted-foreground">
                                        <p className="font-mono">
                                            Prod SHA: {target.latestProduction?.gitCommitShort || "none"}
                                        </p>
                                        <p>
                                            6h errors: {target.recentErrorCount} | Missing prod keys:{" "}
                                            {target.env.missingRequiredProdKeys.length}
                                        </p>
                                    </div>
                                )
                            ) : (
                                <p className="text-xs text-muted-foreground">
                                    Missing <code className="font-mono">{target.envVar}</code>
                                </p>
                            )}

                            {canMutate && target.configured && !target.fetchError && (
                                <div className="pt-1">
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        className="h-7 gap-1.5 text-xs"
                                        disabled={redeployingKey === target.key}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            void triggerRedeploy(target.key);
                                        }}
                                    >
                                        <RefreshCw className={cn("h-3 w-3", redeployingKey === target.key && "animate-spin")} />
                                        {redeployingKey === target.key ? "Redeploying..." : "Trigger Prod Redeploy"}
                                    </Button>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            {activeTarget && activeTarget.configured && (
                <>
                    {/* Recent Deployments */}
                    <div className={`${panelClass} space-y-3 p-4`}>
                        <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                            {activeTarget.label} Deployments
                        </h3>
                        {activeTarget.fetchError ? (
                            <p className="text-xs text-destructive">{activeTarget.fetchError}</p>
                        ) : activeTarget.deployments.length === 0 ? (
                            <p className="text-xs text-muted-foreground">No recent deployments found.</p>
                        ) : (
                            <div className="divide-y divide-foreground/10 text-xs">
                                {activeTarget.deployments.slice(0, 6).map((dep) => (
                                    <div key={dep.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                        <div className="flex min-w-0 items-center gap-2">
                                            <span
                                                className={cn(
                                                    "rounded px-1.5 py-0.5 font-mono text-[10px]",
                                                    dep.state === "READY"
                                                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                                        : "bg-destructive/15 text-destructive"
                                                )}
                                            >
                                                {dep.state}
                                            </span>
                                            <span className="font-mono text-[11px] uppercase text-muted-foreground">{dep.target}</span>
                                            <span className="font-mono">{dep.gitCommitShort || "manual"}</span>
                                            <span className="truncate text-muted-foreground">{dep.gitCommitMessage || "Deployment"}</span>
                                        </div>
                                        {dep.inspectorUrl && (
                                            <a
                                                href={dep.inspectorUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                                            >
                                                Inspector
                                                <ExternalLink className="h-3 w-3" />
                                            </a>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Scrubbed Logs */}
                    <div className={`${panelClass} space-y-3 p-4`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                                Scrubbed Runtime & Build Logs
                            </h3>
                            <div className="flex items-center gap-1">
                                {(["error", "error_warning", "all"] as const).map((lvl) => (
                                    <Button
                                        key={lvl}
                                        type="button"
                                        variant={logLevel === lvl ? "default" : "ghost"}
                                        size="sm"
                                        className="h-7 px-2 text-xs"
                                        onClick={() => onChangeLogLevel(lvl)}
                                    >
                                        {lvl === "error" ? "Errors only" : lvl === "error_warning" ? "Errors & warnings" : "All"}
                                    </Button>
                                ))}
                            </div>
                        </div>

                        {activeTarget.logsError && (
                            <p className="text-xs text-muted-foreground">Log endpoint note: {activeTarget.logsError}</p>
                        )}

                        {activeTarget.logs.length === 0 ? (
                            <p className="text-xs text-muted-foreground">No matching scrubbed log entries.</p>
                        ) : (
                            <div className={`${subtlePanelClass} max-h-80 overflow-y-auto divide-y divide-foreground/10 p-2 font-mono text-[11px]`}>
                                {activeTarget.logs.map((entry) => (
                                    <div key={entry.id} className="space-y-0.5 py-1.5">
                                        <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                                            <span
                                                className={cn(
                                                    "uppercase",
                                                    entry.level === "error"
                                                        ? "font-semibold text-destructive"
                                                        : entry.level === "warning"
                                                            ? "text-amber-600 dark:text-amber-400"
                                                            : ""
                                                )}
                                            >
                                                {entry.level}
                                            </span>
                                            {entry.statusCode && <span>HTTP {entry.statusCode}</span>}
                                            {entry.path && <span>{entry.path}</span>}
                                            {entry.timestamp && <span>{new Date(entry.timestamp).toLocaleString()}</span>}
                                        </div>
                                        <p className="break-all text-foreground">{entry.message}</p>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Read-Only Env Var Matrix (Zero Secret Values) */}
                    <div className={`${panelClass} space-y-3 p-4`}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                                Environment Variable Coverage (Keys & Targets Only)
                            </h3>
                            {activeTarget.env.missingRequiredProdKeys.length > 0 && (
                                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-destructive">
                                    <AlertCircle className="h-3.5 w-3.5" />
                                    Missing in Prod: {activeTarget.env.missingRequiredProdKeys.join(", ")}
                                </span>
                            )}
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {activeTarget.env.vars.map((envVar) => (
                                <div
                                    key={envVar.key}
                                    className={cn(
                                        subtlePanelClass,
                                        "flex items-center justify-between gap-2 px-3 py-2 text-xs",
                                        !envVar.configuredInProd && "border-amber-500/40"
                                    )}
                                >
                                    <span className="truncate font-mono text-[11px]">{envVar.key}</span>
                                    <div className="flex shrink-0 gap-1">
                                        {envVar.targets.map((t) => (
                                            <span
                                                key={t}
                                                className="rounded bg-foreground/10 px-1.5 py-0.5 font-mono text-[9px] uppercase"
                                            >
                                                {t === "production" ? "prod" : t === "development" ? "dev" : t}
                                            </span>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}
