"use client";

import React from "react";
import Link from "next/link";
import { ArrowUpRight, GitFork, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Loading, panelClass, primaryActionClass, StatusBadge } from "@/components/org/ui";
import { plural } from "@/lib/utils";
import type { SuiteSummary } from "./types";

interface SuiteListViewProps {
    suites: SuiteSummary[];
    loading: boolean;
    basePath: string;
    newHref: string;
    canCreate?: boolean;
    workspaceLabel?: string;
}

export function SuiteListView({
    suites,
    loading,
    basePath,
    newHref,
    canCreate = true,
    workspaceLabel = "Workspace",
}: SuiteListViewProps) {
    if (loading) {
        return <Loading label="Loading document suites" />;
    }

    if (suites.length === 0) {
        return (
            <div className="rounded-2xl border border-dashed border-border px-4 py-16 text-center">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                    <GitFork className="h-5 w-5 text-muted-foreground" />
                </div>
                <h2 className="font-display text-xl tracking-tight">No document suites yet</h2>
                <p className="mx-auto mt-1.5 max-w-md text-sm text-muted-foreground">
                    Generate interconnected URS, FRS, DSW, IQ, OQ, PQ, or RTM specifications from one brief with automatic requirement traceability.
                </p>
                {canCreate && (
                    <Button asChild className={`${primaryActionClass} mt-5`}>
                        <Link href={newHref}>
                            <Plus className="h-4 w-4" /> New suite
                        </Link>
                    </Button>
                )}
            </div>
        );
    }

    return (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {suites.map((suite) => {
                const slots = suite.nodesJson?.slots || [];
                const completed = slots.filter((s) => Boolean(s.analysisId) || s.status === "COMPLETED").length;
                const isRunning = suite.nodesJson?.chainRun?.status === "RUNNING";
                return (
                    <Link
                        key={suite.id}
                        href={`${basePath}/${suite.id}`}
                        className={`${panelClass} flex flex-col p-5 transition-colors hover:border-foreground/25`}
                    >
                        <div className="flex items-start justify-between gap-3">
                            <h2 className="min-w-0 truncate text-lg font-semibold">{suite.name}</h2>
                            <StatusBadge tone={isRunning ? "warning" : "neutral"} className="tabular-nums shrink-0">
                                {isRunning ? "Generating" : `${completed}/${slots.length || suite._count?.documents || 0} docs`}
                            </StatusBadge>
                        </div>
                        <p className="mt-1 truncate text-xs text-muted-foreground">
                            {suite.project?.name || workspaceLabel} · <span className="font-mono">{suite.nodesJson?.blueprintSlug || "custom"}</span>
                        </p>
                        {suite.description && (
                            <p className="mt-3 line-clamp-2 text-sm text-muted-foreground">{suite.description}</p>
                        )}
                        <div className="mt-4 flex flex-wrap gap-1.5">
                            {slots.map((slot) => (
                                <StatusBadge
                                    key={slot.slotKey}
                                    tone={slot.analysisId || slot.status === "COMPLETED" ? "solid" : "neutral"}
                                    className="font-mono"
                                >
                                    {slot.category}
                                </StatusBadge>
                            ))}
                        </div>
                        <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-xs">
                            <span className="text-muted-foreground">{plural(suite._count?.traces, "trace link")}</span>
                            <span className="flex items-center gap-1 font-medium">
                                Open <ArrowUpRight className="h-3.5 w-3.5" />
                            </span>
                        </div>
                    </Link>
                );
            })}
        </div>
    );
}
