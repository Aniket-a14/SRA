"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FileText, Plus, UploadCloud } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { describeAction, Loading, Notice, primaryActionClass, secondaryActionClass, Section, StatStrip, StatusBadge, subtleLinkClass, plural } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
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
            title={organization?.name || "Organization"}
            subtitle="Templates, suites and documents shared across your organization."
            actions={
                organization && (
                    <>
                        <Button asChild variant="outline" className={secondaryActionClass}>
                            <Link href={`/org/${organization.slug}/import`}>
                                <UploadCloud className="h-4 w-4" /> Import
                            </Link>
                        </Button>
                        {organization.capabilities?.canManageTemplates && (
                            <Button asChild variant="outline" className={secondaryActionClass}>
                                <Link href={`/org/${organization.slug}/templates/new`}>New template</Link>
                            </Button>
                        )}
                        <Button asChild className={primaryActionClass}>
                            <Link href={`/org/${organization.slug}/suites/new`}>
                                <Plus className="h-4 w-4" /> New suite
                            </Link>
                        </Button>
                    </>
                )
            }
        >
            {error ? (
                <Notice>{error}</Notice>
            ) : loading || !organization ? (
                <Loading label="Loading organization" />
            ) : (
                <div className="space-y-8">
                    <StatStrip
                        stats={[
                            { label: "Documents", value: organization._count?.analyses ?? 0, caption: "Versioned specs", href: `/org/${organization.slug}/documents` },
                            { label: "Suites", value: organization._count?.suites ?? 0, caption: "URS to RTM", href: `/org/${organization.slug}/suites` },
                            { label: "Templates", value: organization._count?.templates ?? 0, caption: "Company standards", href: `/org/${organization.slug}/templates` },
                            { label: "Teams", value: organization._count?.teams ?? 0, caption: plural(organization._count?.projects, "project"), href: `/org/${organization.slug}/teams` },
                            { label: "Members", value: organization._count?.members ?? 0, caption: "Role governed", href: `/org/${organization.slug}/members` },
                        ]}
                    />

                    <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
                        <Section
                            className="lg:col-span-2"
                            label="Recent documents"
                            bodyClassName=""
                            action={<Link href={`/org/${organization.slug}/documents`} className={subtleLinkClass}>View all</Link>}
                        >
                            {recentDocs.length === 0 ? (
                                <p className="p-8 text-center text-sm text-muted-foreground">
                                    No documents yet. Create a suite or import an existing specification.
                                </p>
                            ) : (
                                <div className="divide-y divide-border">
                                    {recentDocs.map((doc) => (
                                        <Link
                                            key={doc.id}
                                            href={`/org/${organization.slug}/documents/${doc.id}`}
                                            className="flex items-center gap-3 px-5 py-4 transition-colors hover:bg-muted/40"
                                        >
                                            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                                            <div className="min-w-0 flex-1">
                                                <div className="truncate text-sm font-medium">{doc.title}</div>
                                                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                                                    v{doc.version} · {doc.project?.name || "Organization root"}
                                                </div>
                                            </div>
                                            {doc.documentCategory && <StatusBadge className="font-mono">{doc.documentCategory}</StatusBadge>}
                                            <StatusBadge>{describeAction(doc.baseline?.state || doc.status)}</StatusBadge>
                                        </Link>
                                    ))}
                                </div>
                            )}
                        </Section>

                        <div className="space-y-8">
                            <Section
                                label="Policy"
                                action={<Link href={`/org/${organization.slug}/policies`} className={subtleLinkClass}>Configure</Link>}
                            >
                                <dl className="space-y-3 text-sm">
                                    <div className="flex justify-between gap-3">
                                        <dt className="text-muted-foreground">Default format</dt>
                                        <dd className="font-mono text-xs">{organization.policies?.defaultFormatId || "ieee830"}</dd>
                                    </div>
                                    <div className="flex justify-between gap-3">
                                        <dt className="text-muted-foreground">Organization AI key</dt>
                                        <dd>{organization.policies?.requireOrgProviderKeys ? "Required" : "Optional"}</dd>
                                    </div>
                                </dl>
                            </Section>

                            <Section
                                label="Recent activity"
                                bodyClassName=""
                                action={<Link href={`/org/${organization.slug}/policies`} className={subtleLinkClass}>Full log</Link>}
                            >
                                {recentLogs.length === 0 ? (
                                    <p className="p-5 text-sm text-muted-foreground">No events recorded yet.</p>
                                ) : (
                                    <div className="divide-y divide-border">
                                        {recentLogs.map((log) => (
                                            <div key={log.id} className="px-5 py-3">
                                                <div className="text-sm">{describeAction(log.action)}</div>
                                                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                                                    {log.user?.name || log.user?.email || "System"} · {new Date(log.createdAt).toLocaleString()}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </Section>
                        </div>
                    </div>
                </div>
            )}
        </OrgPortalShell>
    );
}
