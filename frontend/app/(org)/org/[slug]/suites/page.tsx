"use client";

import { plural } from "@/lib/utils";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowUpRight, GitFork, Plus } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Loading, panelClass, primaryActionClass, StatusBadge } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { useAuthFetch } from "@/lib/hooks";
import { readApiJson, SUITE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";

interface SuiteSlotSummary {
    slotKey: string;
    label: string;
    category: string;
    status?: string;
    analysisId?: string | null;
}

interface SuiteSummary {
    id: string;
    name: string;
    description: string | null;
    updatedAt: string;
    project?: { id: string; name: string } | null;
    nodesJson?: {
        blueprintSlug?: string;
        slots?: SuiteSlotSummary[];
    } | null;
    _count?: {
        documents: number;
        traces: number;
    };
}

export default function OrgSuitesListPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const authFetch = useAuthFetch();
    const { organization, organizations, loading } = useOrganizationDetail(slug);
    const [suites, setSuites] = useState<SuiteSummary[]>([]);
    const [fetching, setFetching] = useState(true);

    useEffect(() => {
        if (!organization?.id) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await authFetch(
                    SUITE_ENDPOINTS.list(`?organizationId=${encodeURIComponent(organization.id)}`)
                );
                const data = await readApiJson<{ suites: SuiteSummary[] }>(res);
                if (!cancelled) setSuites(data.suites || []);
            } catch {
                if (!cancelled) setSuites([]);
            } finally {
                if (!cancelled) setFetching(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [organization?.id, authFetch]);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="Document suites"
            subtitle="URS, FRS, DS, IQ, OQ, PQ and RTM from one brief, with traceability between them."
            actions={
                organization?.capabilities?.canCreateDocuments && (
                    <Button asChild className={primaryActionClass}>
                        <Link href={`/org/${organization.slug}/suites/new`}>
                            <Plus className="h-4 w-4" /> New suite
                        </Link>
                    </Button>
                )
            }
        >
            {loading || !organization || fetching ? (
                <Loading label="Loading document suites" />
            ) : suites.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border px-4 py-16 text-center">
                    <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                        <GitFork className="h-5 w-5 text-muted-foreground" />
                    </div>
                    <h2 className="text-lg font-medium">No suites yet</h2>
                    <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                        A suite creates linked URS, FRS, DS, IQ, OQ, PQ and RTM documents from one system brief.
                    </p>
                    {organization.capabilities?.canCreateDocuments && (
                        <Button asChild className={`${primaryActionClass} mt-5`}>
                            <Link href={`/org/${organization.slug}/suites/new`}>
                                <Plus className="h-4 w-4" /> New suite
                            </Link>
                        </Button>
                    )}
                </div>
            ) : (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {suites.map((suite) => {
                        const slots = suite.nodesJson?.slots || [];
                        const completed = slots.filter((s) => Boolean(s.analysisId) || s.status === "COMPLETED").length;
                        return (
                            <Link
                                key={suite.id}
                                href={`/org/${organization.slug}/suites/${suite.id}`}
                                className={`${panelClass} flex flex-col p-5 transition-colors hover:border-foreground/20`}
                            >
                                <div className="flex items-start justify-between gap-3">
                                    <h2 className="min-w-0 truncate text-lg font-semibold">{suite.name}</h2>
                                    <StatusBadge className="tabular-nums">
                                        {completed}/{slots.length || suite._count?.documents || 0} docs
                                    </StatusBadge>
                                </div>
                                <p className="mt-1 truncate text-xs text-muted-foreground">
                                    {suite.project?.name || "Organization workspace"} · <span className="font-mono">{suite.nodesJson?.blueprintSlug || "custom"}</span>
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
                                    <span className="flex items-center gap-1 font-medium">Open <ArrowUpRight className="h-3.5 w-3.5" /></span>
                                </div>
                            </Link>
                        );
                    })}
                </div>
            )}
        </OrgPortalShell>
    );
}
