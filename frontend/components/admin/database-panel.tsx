"use client";

import React from "react";
import { Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import { panelClass, subtlePanelClass } from "@/components/org/ui";
import type { DbOpsOverview, PlatformAdminRole } from "@/lib/admin-api";

interface DatabasePanelProps {
    data: DbOpsOverview | null;
    loading: boolean;
    callerRole: PlatformAdminRole;
    onRecoverStalled: () => Promise<void>;
}

export function DatabasePanel({ data, loading, callerRole, onRecoverStalled }: DatabasePanelProps) {
    const [recovering, setRecovering] = React.useState(false);

    if (loading && !data) {
        return <div className={`${panelClass} p-6 text-sm text-muted-foreground`}>Loading database & queue telemetry...</div>;
    }

    if (!data) {
        return <div className={`${panelClass} p-6 text-sm text-muted-foreground`}>No database telemetry available.</div>;
    }

    const canMutate = callerRole === "FULL_ADMIN";
    const recoverableCount = data.stalledJobs.filter((j) => j.recoverable).length;

    const handleRecover = async () => {
        setRecovering(true);
        try {
            await onRecoverStalled();
        } finally {
            setRecovering(false);
        }
    };

    return (
        <div className="space-y-6">
            {/* Probes */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <div className={`${panelClass} p-4`}>
                    <p className="font-mono text-[10px] uppercase text-muted-foreground">PostgreSQL</p>
                    <p className="mt-1 text-base font-semibold">
                        {data.probes.database.status} ({data.probes.database.latencyMs}ms)
                    </p>
                </div>
                <div className={`${panelClass} p-4`}>
                    <p className="font-mono text-[10px] uppercase text-muted-foreground">Redis</p>
                    <p className="mt-1 text-base font-semibold">{data.probes.redis}</p>
                </div>
                <div className={`${panelClass} p-4`}>
                    <p className="font-mono text-[10px] uppercase text-muted-foreground">Embeddings</p>
                    <p className="mt-1 text-base font-semibold">{data.probes.embeddings}</p>
                </div>
                <div className={`${panelClass} p-4`}>
                    <p className="font-mono text-[10px] uppercase text-muted-foreground">Queue Mode</p>
                    <p className="mt-1 text-base font-semibold">{data.probes.queue}</p>
                </div>
            </div>

            {/* Aggregate Inventory (Zero PII / Zero User Content) */}
            <div className={`${panelClass} space-y-3 p-4`}>
                <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                    Live Database Aggregate Inventory (Zero Content / Zero User PII)
                </h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6 text-xs">
                    {[
                        { label: "Total Users", value: `${data.inventory.users} (+${data.inventory.newUsers24h} 24h)` },
                        { label: "Active Sessions", value: data.inventory.activeSessions },
                        { label: "Locked Accounts", value: data.inventory.lockedAccounts },
                        { label: "Organizations", value: data.inventory.organizations },
                        { label: "Teams", value: data.inventory.teams },
                        { label: "Projects", value: data.inventory.projects },
                    ].map((row) => (
                        <div key={row.label} className={`${subtlePanelClass} px-3 py-2`}>
                            <p className="font-mono text-[10px] uppercase text-muted-foreground">{row.label}</p>
                            <p className="mt-1 text-sm font-semibold tabular-nums">{row.value}</p>
                        </div>
                    ))}
                </div>
                <div className="flex flex-wrap gap-3 pt-1 text-xs text-muted-foreground">
                    {Object.entries(data.inventory.analysesByStatus).map(([status, count]) => (
                        <span key={status} className="font-mono">
                            {status}: {count}
                        </span>
                    ))}
                </div>
            </div>

            {/* Stalled Pipeline Queue */}
            <div className={`${panelClass} space-y-3 p-4`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                        Stalled Pipeline Runs (&gt;15m, Anonymized IDs Only)
                    </h3>
                    {canMutate && recoverableCount > 0 && (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1.5 text-xs"
                            disabled={recovering}
                            onClick={handleRecover}
                        >
                            <Wrench className="h-3.5 w-3.5" />
                            {recovering ? "Recovering..." : `Mark >=30m Stalled Failed (${recoverableCount})`}
                        </Button>
                    )}
                </div>

                {data.stalledJobs.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No stalled analyses detected in queue.</p>
                ) : (
                    <div className="divide-y divide-foreground/10 text-xs">
                        {data.stalledJobs.map((job, idx) => (
                            <div key={`${job.ref}-${idx}`} className="flex items-center justify-between py-2 font-mono">
                                <span>{job.ref || "anl_unknown"}</span>
                                <span className="text-muted-foreground">
                                    {job.status} · {job.ageMinutes}m old
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Quota Pressure & 24h Tokens */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className={`${panelClass} space-y-3 p-4`}>
                    <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                        Active Model Quota Exhaustion
                    </h3>
                    {data.activeQuotaPressure.length === 0 ? (
                        <p className="text-xs text-muted-foreground">No exhausted provider/model buckets right now.</p>
                    ) : (
                        <div className="space-y-2 text-xs">
                            {data.activeQuotaPressure.map((q) => (
                                <div key={`${q.provider}:${q.modelName}:${q.exhaustionKind}`} className={`${subtlePanelClass} p-2.5`}>
                                    <p className="font-medium">
                                        {q.provider} / {q.modelName} ({q.exhaustionKind})
                                    </p>
                                    <p className="font-mono text-[11px] text-muted-foreground">
                                        Buckets: {q.affectedBuckets} | Reset: {q.earliestResetAt || "unknown"}
                                    </p>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                <div className={`${panelClass} space-y-3 p-4`}>
                    <h3 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                        24h Token Usage & 1h Security Events
                    </h3>
                    <div className="space-y-2 text-xs">
                        <p className="font-mono">Total 24h tokens: {data.tokenUsage24h.totalTokens.toLocaleString()}</p>
                        {data.tokenUsage24h.byProvider.map((p) => (
                            <div key={p.provider} className="flex justify-between font-mono text-[11px] text-muted-foreground">
                                <span>{p.provider}</span>
                                <span>
                                    {p.requests} reqs / {p.totalTokens.toLocaleString()} tok
                                </span>
                            </div>
                        ))}
                        {data.securityAnomalies1h.length > 0 && (
                            <div className="border-t border-foreground/10 pt-2">
                                <p className="mb-1 font-mono text-[10px] uppercase text-muted-foreground">1h Auth/Security Events</p>
                                {data.securityAnomalies1h.map((ev) => (
                                    <div key={`${ev.action}-${ev.status}`} className="flex justify-between font-mono text-[11px]">
                                        <span>
                                            {ev.action} ({ev.status})
                                        </span>
                                        <span>{ev.count}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
