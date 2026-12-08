"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowRight, GitFork, Plus } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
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
            title="Multi-Document Suites"
            subtitle="Orchestrate URS -> FRS -> DS -> IQ / OQ / PQ -> RTM suites with automated cross-document traceability."
            actions={
                organization?.capabilities?.canCreateDocuments && (
                    <Link
                        href={`/org/${organization.slug}/suites/new`}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-semibold bg-[var(--org-accent)] text-white"
                    >
                        <Plus className="w-3.5 h-3.5" /> New Suite
                    </Link>
                )
            }
        >
            {loading || !organization || fetching ? (
                <div className="org-card p-6 text-xs text-[var(--org-ink-muted)]">Loading document suites...</div>
            ) : suites.length === 0 ? (
                <div className="org-card p-10 text-center space-y-3">
                    <GitFork className="w-8 h-8 mx-auto text-[var(--org-accent)]" />
                    <h2 className="text-sm font-semibold">Launch Multi-Document V-Model / GAMP 5 Suites</h2>
                    <p className="text-xs text-[var(--org-ink-muted)] max-w-lg mx-auto">
                        Generate interconnected URS, FRS, DS, IQ, OQ, PQ, and RTM deliverables from one unified system brief, keeping cross-document requirement traceability links synchronized.
                    </p>
                    {organization.capabilities?.canCreateDocuments && (
                        <Link
                            href={`/org/${organization.slug}/suites/new`}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded text-xs font-semibold bg-[var(--org-accent)] text-white"
                        >
                            <Plus className="w-3.5 h-3.5" /> Create Document Suite
                        </Link>
                    )}
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {suites.map((suite) => {
                        const slots = suite.nodesJson?.slots || [];
                        const completed = slots.filter((s) => Boolean(s.analysisId) || s.status === "COMPLETED").length;
                        return (
                            <Link
                                key={suite.id}
                                href={`/org/${organization.slug}/suites/${suite.id}`}
                                className="org-card p-5 space-y-3 hover:border-[var(--org-accent)] transition-colors block"
                            >
                                <div className="flex items-start justify-between gap-2">
                                    <div>
                                        <div className="text-sm font-semibold">{suite.name}</div>
                                        <div className="text-[11px] text-[var(--org-ink-muted)]">
                                            {suite.project?.name || "Organization Workspace"} ·{" "}
                                            {suite.nodesJson?.blueprintSlug || "custom"}
                                        </div>
                                    </div>
                                    <span className="org-badge text-[10px]">
                                        {completed}/{slots.length || suite._count?.documents || 0} Docs
                                    </span>
                                </div>
                                {suite.description && (
                                    <p className="text-xs text-[var(--org-ink-muted)] line-clamp-2">{suite.description}</p>
                                )}
                                <div className="flex flex-wrap gap-1.5">
                                    {slots.map((slot) => (
                                        <span
                                            key={slot.slotKey}
                                            className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                                                slot.analysisId || slot.status === "COMPLETED"
                                                    ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                                                    : "border-[var(--org-border)] bg-[var(--org-surface-muted)] text-[var(--org-ink-muted)]"
                                            }`}
                                        >
                                            {slot.category}
                                        </span>
                                    ))}
                                </div>
                                <div className="pt-2 border-t border-[var(--org-border)] flex items-center justify-between text-[11px] text-[var(--org-ink-muted)]">
                                    <span>{suite._count?.traces ?? 0} cross-doc trace links</span>
                                    <span className="inline-flex items-center gap-1 font-medium text-[var(--org-accent)]">
                                        Open Suite <ArrowRight className="w-3 h-3" />
                                    </span>
                                </div>
                            </Link>
                        );
                    })}
                </div>
            )}
        </OrgPortalShell>
    );
}
