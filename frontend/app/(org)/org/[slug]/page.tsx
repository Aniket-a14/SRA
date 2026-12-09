"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowUpRight, FileText, Plus, UploadCloud } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { describeAction, Loading, Notice, primaryActionClass, secondaryActionClass, Section, StatStrip, StatusBadge, subtleLinkClass, plural } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { ORG_ENDPOINTS, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail, useOrgQuery } from "@/lib/use-org-portal";
import type { DocumentTemplateRecord, OrgAuditLogEntry, OrgDocumentSummary, OrgProviderKeySummary } from "@/types/organization";

export default function OrganizationCockpitPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const { organization, organizations, loading, error } = useOrganizationDetail(slug);
    const { data: docsData } = useOrgQuery<{ documents: OrgDocumentSummary[] }>(
        organization?.slug ? ORG_ENDPOINTS.documents(organization.slug, "?limit=6") : null
    );
    const { data: logsData } = useOrgQuery<{ logs: OrgAuditLogEntry[] }>(
        organization?.slug ? ORG_ENDPOINTS.auditLogs(organization.slug, "?limit=6") : null
    );
    const { data: keysData } = useOrgQuery<{ keys: OrgProviderKeySummary[] }>(
        organization?.slug && organization.capabilities?.canManageKeys
            ? ORG_ENDPOINTS.keys(organization.slug)
            : null
    );
    const { data: templatesData } = useOrgQuery<{ templates: DocumentTemplateRecord[] }>(
        organization?.id
            ? TEMPLATE_ENDPOINTS.list(`?organizationId=${encodeURIComponent(organization.id)}&includeSystem=true`)
            : null
    );
    const recentDocs = docsData?.documents || [];
    const recentLogs = logsData?.logs || [];
    const activeKeysCount = (keysData?.keys || []).filter((k) => k.isActive).length;
    const allTemplates = templatesData?.templates || [];
    const activeDefaultTemplate = organization?.policies?.defaultTemplateId
        ? allTemplates.find((t) => t.id === organization.policies?.defaultTemplateId)
        : null;
    const defaultStandardLabel = activeDefaultTemplate
        ? `${activeDefaultTemplate.name} (${activeDefaultTemplate.category})`
        : (organization?.policies?.defaultFormatId || "ieee830");

    const embMode = organization?.policies?.embeddings?.mode || "lexical_only";
    const embReady = embMode !== "zero_third_party_tei"
        || Boolean(organization?.policies?.embeddings?.privateTeiUrl || organization?.policies?.embeddings?.opsManagedTeiUrl);
    const teamsCount = organization?._count?.teams ?? 0;
    const projectsCount = organization?._count?.projects ?? 0;
    const membersCount = organization?._count?.members ?? 0;
    const invitesCount = organization?.invites?.length ?? 0;
    const billing = organization?.billing;
    const activeSeats = membersCount + invitesCount;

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
                            { label: "Teams", value: teamsCount, caption: plural(projectsCount, "project"), href: `/org/${organization.slug}/teams` },
                            { label: "Members", value: membersCount, caption: "Role governed", href: `/org/${organization.slug}/members` },
                        ]}
                    />

                    <Section label="Workspace setup" bodyClassName="grid grid-cols-1 divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0">
                        <div className="divide-y divide-border">
                            <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 text-sm font-medium">
                                        Shared AI keys
                                        <StatusBadge tone={activeKeysCount > 0 ? "success" : (organization.policies?.requireOrgProviderKeys ? "warning" : "neutral")}>
                                            {organization.capabilities?.canManageKeys
                                                ? (activeKeysCount > 0 ? `${activeKeysCount} active` : (organization.policies?.requireOrgProviderKeys ? "Required" : "Optional"))
                                                : (organization.policies?.requireOrgProviderKeys ? "Required" : "Optional")}
                                        </StatusBadge>
                                    </div>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                        Store shared Gemini, OpenAI, Claude, Grok, or Groq keys for members.
                                    </p>
                                </div>
                                <Link href={`/org/${organization.slug}/policies#shared-keys`} className={`${subtleLinkClass} flex shrink-0 items-center gap-1`}>
                                    Manage keys <ArrowUpRight className="h-3.5 w-3.5" />
                                </Link>
                            </div>
                            <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 text-sm font-medium">
                                        Default standard &amp; templates
                                        <StatusBadge>{defaultStandardLabel}</StatusBadge>
                                    </div>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                        Pick from {allTemplates.length || 11} built-in standards or create company templates.
                                    </p>
                                </div>
                                <Link href={`/org/${organization.slug}/templates`} className={`${subtleLinkClass} flex shrink-0 items-center gap-1`}>
                                    Browse templates <ArrowUpRight className="h-3.5 w-3.5" />
                                </Link>
                            </div>
                            <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 text-sm font-medium">
                                        Teams &amp; projects
                                        <StatusBadge tone={projectsCount > 0 ? "success" : "neutral"}>
                                            {plural(teamsCount, "team")} · {plural(projectsCount, "project")}
                                        </StatusBadge>
                                    </div>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                        Create teams and projects where members author specifications.
                                    </p>
                                </div>
                                <Link href={`/org/${organization.slug}/teams`} className={`${subtleLinkClass} flex shrink-0 items-center gap-1`}>
                                    Open teams <ArrowUpRight className="h-3.5 w-3.5" />
                                </Link>
                            </div>
                        </div>
                        <div className="divide-y divide-border">
                            <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 text-sm font-medium">
                                        Member invite links
                                        <StatusBadge tone={membersCount > 1 || invitesCount > 0 ? "success" : "neutral"}>
                                            {plural(membersCount, "member")} · {plural(invitesCount, "invite")}
                                        </StatusBadge>
                                    </div>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                        Generate role-scoped <code className="font-mono">/org/invite</code> links for collaborators and approvers.
                                    </p>
                                </div>
                                <Link href={`/org/${organization.slug}/members`} className={`${subtleLinkClass} flex shrink-0 items-center gap-1`}>
                                    Invite members <ArrowUpRight className="h-3.5 w-3.5" />
                                </Link>
                            </div>
                            <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 text-sm font-medium">
                                        Search indexing
                                        <StatusBadge tone={embReady ? "success" : "warning"}>
                                            {embMode}
                                        </StatusBadge>
                                    </div>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                        Configure private TEI, OpenAI embeddings, or keyword-only indexing.
                                    </p>
                                </div>
                                <Link href={`/org/${organization.slug}/policies#indexing`} className={`${subtleLinkClass} flex shrink-0 items-center gap-1`}>
                                    Configure <ArrowUpRight className="h-3.5 w-3.5" />
                                </Link>
                            </div>
                            <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 text-sm font-medium">
                                        Plan &amp; seats
                                        <StatusBadge tone={billing?.status === "ACTIVE" || billing?.status === "MANUAL" ? "success" : "neutral"}>
                                            {billing?.planTier || "TRIAL"} · {activeSeats}/{billing?.seatLimit ?? 10} seats
                                        </StatusBadge>
                                    </div>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                        Onboarding status: {billing?.onboardingStatus || "NEEDS_SETUP"}.
                                    </p>
                                </div>
                                <Link href={`/org/${organization.slug}/policies#plan`} className={`${subtleLinkClass} flex shrink-0 items-center gap-1`}>
                                    View plan <ArrowUpRight className="h-3.5 w-3.5" />
                                </Link>
                            </div>
                        </div>
                    </Section>

                    <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
                        <Section
                            className="lg:col-span-2"
                            label="Recent documents"
                            bodyClassName=""
                            action={<Link href={`/org/${organization.slug}/documents`} className={subtleLinkClass}>View all</Link>}
                        >
                            {recentDocs.length === 0 ? (
                                <p className="p-8 text-center text-sm text-muted-foreground">
                                    No documents yet. Create a suite, import a specification, or pick a template to start.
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
                                        <dt className="text-muted-foreground">Default standard</dt>
                                        <dd className="truncate font-mono text-xs">{defaultStandardLabel}</dd>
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
