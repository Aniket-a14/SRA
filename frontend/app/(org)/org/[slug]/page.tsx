"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
    Activity,
    FileCode2,
    FileText,
    FolderKanban,
    GitFork,
    Plus,
    ShieldCheck,
    UploadCloud,
    Users,
} from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { OrgAuditLogEntry, OrgDocumentSummary } from "@/types/organization";

export default function OrganizationCockpitPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const authFetch = useAuthFetch();
    const { organization, organizations, loading, error } = useOrganizationDetail(slug);
    const [recentDocs, setRecentDocs] = useState<OrgDocumentSummary[]>([]);
    const [recentLogs, setRecentLogs] = useState<OrgAuditLogEntry[]>([]);

    useEffect(() => {
        if (!organization?.slug) return;
        let cancelled = false;
        (async () => {
            try {
                const [docsRes, logsRes] = await Promise.all([
                    authFetch(ORG_ENDPOINTS.documents(organization.slug, "?limit=6")),
                    authFetch(ORG_ENDPOINTS.auditLogs(organization.slug, "?limit=6")),
                ]);
                const docsData = await readApiJson<{ documents: OrgDocumentSummary[] }>(docsRes).catch(() => ({ documents: [] }));
                const logsData = await readApiJson<{ logs: OrgAuditLogEntry[] }>(logsRes).catch(() => ({ logs: [] }));
                if (cancelled) return;
                setRecentDocs(docsData.documents || []);
                setRecentLogs(logsData.logs || []);
            } catch {
                // Non-fatal
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [organization?.slug, authFetch]);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title={organization ? `${organization.name} Governance Cockpit` : "Organization Cockpit"}
            subtitle={organization ? `Enterprise workspace (${organization.domain || organization.slug}) · Role: ${organization.myRole}` : "Loading workspace"}
            actions={
                organization && (
                    <>
                        <Link
                            href={`/org/${organization.slug}/import`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-[var(--org-border)] bg-[var(--org-surface)] hover:bg-[var(--org-surface-muted)]"
                        >
                            <UploadCloud className="w-3.5 h-3.5" />
                            Import Existing SRS
                        </Link>
                        {organization.capabilities?.canManageTemplates && (
                            <Link
                                href={`/org/${organization.slug}/templates/new`}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-[var(--org-border)] bg-[var(--org-surface)] hover:bg-[var(--org-surface-muted)]"
                            >
                                <FileCode2 className="w-3.5 h-3.5" />
                                New Template
                            </Link>
                        )}
                        <Link
                            href={`/org/${organization.slug}/suites/new`}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-semibold bg-[var(--org-accent)] text-white hover:opacity-95"
                        >
                            <Plus className="w-3.5 h-3.5" />
                            New Document Suite
                        </Link>
                    </>
                )
            }
        >
            {error ? (
                <div className="org-card p-6 text-xs text-[var(--org-danger)]">{error}</div>
            ) : loading || !organization ? (
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                    {[1, 2, 3, 4, 5].map((n) => (
                        <div key={n} className="org-card p-4 h-24 animate-pulse bg-[var(--org-surface-muted)]" />
                    ))}
                </div>
            ) : (
                <div className="space-y-6">
                    {/* KPI Strip */}
                    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 org-tabular">
                        <Link href={`/org/${organization.slug}/templates`} className="org-card p-4 hover:border-[var(--org-accent)]">
                            <div className="text-[11px] font-mono uppercase text-[var(--org-ink-muted)] flex items-center justify-between">
                                Templates <FileCode2 className="w-3.5 h-3.5 text-[var(--org-accent)]" />
                            </div>
                            <div className="text-2xl font-semibold mt-1">{organization._count?.templates ?? 0}</div>
                            <div className="text-[11px] text-[var(--org-ink-muted)] mt-0.5">Org standards</div>
                        </Link>
                        <Link href={`/org/${organization.slug}/teams`} className="org-card p-4 hover:border-[var(--org-accent)]">
                            <div className="text-[11px] font-mono uppercase text-[var(--org-ink-muted)] flex items-center justify-between">
                                Attached Teams <FolderKanban className="w-3.5 h-3.5 text-[var(--org-teal)]" />
                            </div>
                            <div className="text-2xl font-semibold mt-1">{organization._count?.teams ?? 0}</div>
                            <div className="text-[11px] text-[var(--org-ink-muted)] mt-0.5">{organization._count?.projects ?? 0} projects</div>
                        </Link>
                        <Link href={`/org/${organization.slug}/suites`} className="org-card p-4 hover:border-[var(--org-accent)]">
                            <div className="text-[11px] font-mono uppercase text-[var(--org-ink-muted)] flex items-center justify-between">
                                Doc Suites <GitFork className="w-3.5 h-3.5 text-[var(--org-accent)]" />
                            </div>
                            <div className="text-2xl font-semibold mt-1">{organization._count?.suites ?? 0}</div>
                            <div className="text-[11px] text-[var(--org-ink-muted)] mt-0.5">URS / FRS / V-Model</div>
                        </Link>
                        <Link href={`/org/${organization.slug}/documents`} className="org-card p-4 hover:border-[var(--org-accent)]">
                            <div className="text-[11px] font-mono uppercase text-[var(--org-ink-muted)] flex items-center justify-between">
                                Documents <FileText className="w-3.5 h-3.5 text-slate-600" />
                            </div>
                            <div className="text-2xl font-semibold mt-1">{organization._count?.analyses ?? 0}</div>
                            <div className="text-[11px] text-[var(--org-ink-muted)] mt-0.5">Versioned specs</div>
                        </Link>
                        <Link href={`/org/${organization.slug}/members`} className="org-card p-4 hover:border-[var(--org-accent)]">
                            <div className="text-[11px] font-mono uppercase text-[var(--org-ink-muted)] flex items-center justify-between">
                                Members <Users className="w-3.5 h-3.5 text-slate-600" />
                            </div>
                            <div className="text-2xl font-semibold mt-1">{organization._count?.members ?? 0}</div>
                            <div className="text-[11px] text-[var(--org-ink-muted)] mt-0.5">RBAC governed</div>
                        </Link>
                    </div>

                    {/* Two-Column Workbench */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                        <div className="lg:col-span-2 org-card overflow-hidden">
                            <div className="px-4 py-3 border-b border-[var(--org-border)] flex items-center justify-between bg-[var(--org-surface-muted)]">
                                <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--org-ink)]">
                                    Recent Organization Documents
                                </h2>
                                <Link href={`/org/${organization.slug}/documents`} className="text-xs font-medium text-[var(--org-accent)]">
                                    View all
                                </Link>
                            </div>
                            {recentDocs.length === 0 ? (
                                <div className="p-8 text-center text-xs text-[var(--org-ink-muted)]">
                                    No organization documents yet. Create a document suite or import an existing specification.
                                </div>
                            ) : (
                                <div className="divide-y divide-[var(--org-border)]">
                                    {recentDocs.map((doc) => (
                                        <Link
                                            key={doc.id}
                                            href={`/org/${organization.slug}/documents/${doc.id}`}
                                            className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--org-surface-muted)]"
                                        >
                                            <div className="min-w-0">
                                                <div className="text-xs font-medium truncate">{doc.title}</div>
                                                <div className="text-[11px] font-mono text-[var(--org-ink-muted)] mt-0.5">
                                                    v{doc.version} · {doc.project?.name || "Organization Root"}
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0">
                                                {doc.documentCategory && (
                                                    <span className="org-badge text-[10px]">{doc.documentCategory}</span>
                                                )}
                                                <span className="org-badge text-[10px]">{doc.baseline?.state || doc.status}</span>
                                            </div>
                                        </Link>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="space-y-4">
                            <div className="org-card p-4 space-y-3">
                                <div className="flex items-center justify-between">
                                    <h2 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                                        <ShieldCheck className="w-3.5 h-3.5 text-[var(--org-teal)]" />
                                        Compliance Policy Snapshot
                                    </h2>
                                    <Link href={`/org/${organization.slug}/policies`} className="text-xs text-[var(--org-accent)]">
                                        Configure
                                    </Link>
                                </div>
                                <dl className="space-y-2 text-xs">
                                    <div className="flex justify-between">
                                        <dt className="text-[var(--org-ink-muted)]">Default Format</dt>
                                        <dd className="font-mono font-medium">{organization.policies?.defaultFormatId || "ieee830"}</dd>
                                    </div>
                                    <div className="flex justify-between">
                                        <dt className="text-[var(--org-ink-muted)]">Org Key Fallback</dt>
                                        <dd className="font-mono font-medium">
                                            {organization.policies?.requireOrgProviderKeys ? "Enforced" : "Shared Allowed"}
                                        </dd>
                                    </div>
                                </dl>
                            </div>

                            <div className="org-card overflow-hidden">
                                <div className="px-4 py-3 border-b border-[var(--org-border)] flex items-center justify-between bg-[var(--org-surface-muted)]">
                                    <h2 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                                        <Activity className="w-3.5 h-3.5 text-[var(--org-accent)]" />
                                        Recent Audit Trail
                                    </h2>
                                    <Link href={`/org/${organization.slug}/policies`} className="text-xs text-[var(--org-accent)]">
                                        Full log
                                    </Link>
                                </div>
                                {recentLogs.length === 0 ? (
                                    <div className="p-4 text-xs text-[var(--org-ink-muted)]">No events recorded yet.</div>
                                ) : (
                                    <div className="divide-y divide-[var(--org-border)]">
                                        {recentLogs.map((log) => (
                                            <div key={log.id} className="px-4 py-2.5 text-[11px]">
                                                <div className="font-mono font-semibold text-[var(--org-ink)]">{log.action}</div>
                                                <div className="text-[var(--org-ink-muted)] mt-0.5 truncate">
                                                    {log.user?.name || log.user?.email || "System"} · {new Date(log.createdAt).toLocaleString()}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </OrgPortalShell>
    );
}
