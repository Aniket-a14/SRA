"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowUpRight, CheckCircle2, Clock, FileText, Plus, SlidersHorizontal, UploadCloud } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { describeAction, Loading, Notice, primaryActionClass, secondaryActionClass, Section, StatStrip, StatusBadge, subtleLinkClass, plural } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { ORG_ENDPOINTS, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail, useOrgQuery } from "@/lib/use-org-portal";
import { describeOrgTrial } from "@/lib/plan-usage";
import { ORG_INCLUDED_PEOPLE } from "@/lib/org-billing";
import { savesSetupDirectly } from "@/lib/dedicated-server";
import { countOrgHeadcount } from "@/lib/org-seats";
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
    const orgTemplates = allTemplates.filter((t) => !t.isSystem);
    const activeDefaultTemplate = organization?.policies?.defaultTemplateId
        ? allTemplates.find((t) => t.id === organization.policies?.defaultTemplateId)
        : null;
    const defaultFormatId = organization?.policies?.defaultFormatId || "ieee830";
    const defaultStandardLabel = activeDefaultTemplate
        ? `${activeDefaultTemplate.name} (${activeDefaultTemplate.category})`
        : defaultFormatId;
    const newDefaultDocHref = organization
        ? activeDefaultTemplate
            ? `/analysis/new?organizationId=${encodeURIComponent(organization.id)}&templateId=${encodeURIComponent(activeDefaultTemplate.id)}`
            : `/analysis/new?organizationId=${encodeURIComponent(organization.id)}&format=${encodeURIComponent(defaultFormatId)}`
        : "/analysis/new";

    const embMode = organization?.policies?.embeddings?.mode || "lexical_only";
    const embReady = embMode !== "zero_third_party_tei"
        || Boolean(organization?.policies?.embeddings?.privateTeiUrl || organization?.policies?.embeddings?.opsManagedTeiUrl);
    const teamsCount = organization?._count?.teams ?? 0;
    const projectsCount = organization?._count?.projects ?? 0;
    const membersCount = organization?._count?.members ?? 0;
    const invitesCount = organization?.invites?.length ?? 0;
    const billing = organization?.billing;
    const onboardingStatus = billing?.onboardingStatus || "NEEDS_SETUP";
    const activeSeats = countOrgHeadcount(organization?.members, organization?.invites).people;
    const complianceProfile = organization?.policies?.complianceProfile;
    const domainLocked = Boolean(organization?.policies?.security?.restrictInvitesToDomain && organization?.domain);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title={organization?.name || "Organization"}
            subtitle={
                complianceProfile
                    ? `${complianceProfile} · Templates, suites and governed specs`
                    : "Templates, suites and documents shared across your organization."
            }
            actions={
                organization && (
                    <>
                        <Button asChild variant="outline" className={secondaryActionClass}>
                            <Link href={`/org/${organization.slug}/import`}>
                                <UploadCloud className="h-4 w-4" /> Import
                            </Link>
                        </Button>
                        {organization.capabilities?.canCreateDocuments && (
                            <Button asChild variant="outline" className={secondaryActionClass}>
                                <Link href={newDefaultDocHref}>
                                    <FileText className="h-4 w-4" /> New {activeDefaultTemplate?.category || defaultFormatId.toUpperCase()}
                                </Link>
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
                    {onboardingStatus === "NEEDS_SETUP" && organization.capabilities?.canManagePolicies && (
                        <Section label="Initial organization setup" bodyClassName="flex flex-wrap items-center justify-between gap-4 p-5">
                            <div className="space-y-1">
                                <div className="text-sm font-medium">
                                    Configure your AI providers, indexing server, standards, and security rules
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    {savesSetupDirectly(organization)
                                        ? "Your workspace is active right now. Choose your standards, templates and security rules in the setup wizard. Saved settings apply right away."
                                        : "Your workspace is active right now. Submit your custom setup checklist so our team can finish dedicated server or SSO provisioning within 24-48 hours."}
                                </p>
                            </div>
                            <Button asChild className={primaryActionClass}>
                                <Link href={`/org/${organization.slug}/onboarding`}>
                                    <SlidersHorizontal className="h-4 w-4" /> Start setup wizard
                                </Link>
                            </Button>
                        </Section>
                    )}

                    {onboardingStatus === "IN_PROGRESS" && (
                        <Section label="Custom setup in progress (24-48h SLA)" bodyClassName="flex flex-wrap items-center justify-between gap-4 p-5">
                            <div className="flex items-start gap-3">
                                <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                                <div className="space-y-1">
                                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                                        <span>Provisioning tailored environment</span>
                                        <StatusBadge tone="warning">24-48h Setup</StatusBadge>
                                    </div>
                                    <p className="text-xs text-muted-foreground">
                                        {billing?.estimatedReadyAt
                                            ? `Target completion: ${new Date(billing.estimatedReadyAt).toLocaleString()}. `
                                            : ""}
                                        Teams, templates, and authoring are usable now while we complete dedicated server and governance provisioning.
                                    </p>
                                </div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <Button asChild size="sm" variant="outline">
                                    <Link href={`/org/${organization.slug}/settings/keys`}>Add AI keys</Link>
                                </Button>
                                {organization.capabilities?.canManagePolicies && (
                                    <Button asChild size="sm" variant="ghost">
                                        <Link href={`/org/${organization.slug}/onboarding`}>View submitted request</Link>
                                    </Button>
                                )}
                            </div>
                        </Section>
                    )}

                    {onboardingStatus === "ACTIVE" && (complianceProfile || domainLocked) && (
                        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card/40 px-4 py-3 text-xs">
                            <CheckCircle2 className="h-4 w-4 text-green-600" />
                            <span className="font-medium">Tailored Environment Active</span>
                            {complianceProfile && <StatusBadge>{complianceProfile}</StatusBadge>}
                            <StatusBadge>Default: {defaultStandardLabel}</StatusBadge>
                            {domainLocked && <StatusBadge tone="success">Domain-locked (@{organization.domain})</StatusBadge>}
                        </div>
                    )}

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
                                <Link href={`/org/${organization.slug}/settings/keys`} className={`${subtleLinkClass} flex shrink-0 items-center gap-1`}>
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
                                        {orgTemplates.length > 0
                                            ? `${orgTemplates.length} company template(s) plus ${allTemplates.length - orgTemplates.length} built-ins.`
                                            : `Pick from ${allTemplates.length || 23} built-in document types or create company templates.`}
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
                                        Servers &amp; search indexing
                                        <StatusBadge tone={embReady ? "success" : "warning"}>
                                            {embMode}
                                        </StatusBadge>
                                    </div>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                        Configure a private indexing server, your OpenAI or Gemini key, or keyword-only search.
                                    </p>
                                </div>
                                <Link href={`/org/${organization.slug}/settings/servers`} className={`${subtleLinkClass} flex shrink-0 items-center gap-1`}>
                                    Configure <ArrowUpRight className="h-3.5 w-3.5" />
                                </Link>
                            </div>
                            <div className="flex items-center justify-between gap-4 px-5 py-3.5">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 text-sm font-medium">
                                        Security, plan &amp; seats
                                        <StatusBadge tone={billing?.status === "ACTIVE" || billing?.status === "MANUAL" ? "success" : "neutral"}>
                                            {billing?.planTier || "TRIAL"} · {activeSeats}/{billing?.seatLimit ?? ORG_INCLUDED_PEOPLE} seats
                                        </StatusBadge>
                                    </div>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                        Onboarding: {onboardingStatus}{domainLocked ? ` · @${organization.domain} locked` : ""}.
                                    </p>
                                    {describeOrgTrial(billing) && (
                                        <p className="mt-0.5 text-xs text-muted-foreground" data-testid="org-trial-status">
                                            {describeOrgTrial(billing)}
                                        </p>
                                    )}
                                </div>
                                <Link href={`/org/${organization.slug}/settings`} className={`${subtleLinkClass} flex shrink-0 items-center gap-1`}>
                                    Open settings <ArrowUpRight className="h-3.5 w-3.5" />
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
                                label="Governance summary"
                                action={<Link href={`/org/${organization.slug}/settings/security`} className={subtleLinkClass}>Configure</Link>}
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
                                    <div className="flex justify-between gap-3">
                                        <dt className="text-muted-foreground">Invite domain</dt>
                                        <dd className="truncate font-mono text-xs">{domainLocked ? `@${organization.domain}` : "Any"}</dd>
                                    </div>
                                </dl>
                            </Section>

                            <Section
                                label="Recent activity"
                                bodyClassName=""
                                action={<Link href={`/org/${organization.slug}/settings/audit`} className={subtleLinkClass}>Full log</Link>}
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
