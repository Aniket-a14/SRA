"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowUpRight, CopyPlus, FileCode2, Plus } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Loading, Notice, panelClass, primaryActionClass, SectionLabel, StatusBadge } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail, useOrgQuery } from "@/lib/use-org-portal";
import type { DocumentTemplateRecord } from "@/types/organization";

export default function OrgTemplatesListPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const authFetch = useAuthFetch();
    const { organization, organizations, loading, refresh } = useOrganizationDetail(slug);
    const { data: templatesData, mutate: mutateTemplates } = useOrgQuery<{ templates: DocumentTemplateRecord[] }>(
        organization?.id
            ? TEMPLATE_ENDPOINTS.list(`?organizationId=${encodeURIComponent(organization.id)}&includeSystem=true`)
            : null
    );
    const templates = templatesData?.templates || [];
    const [archivingId, setArchivingId] = useState<string | null>(null);
    const [settingDefaultId, setSettingDefaultId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const activeDefaultTemplateId = organization?.policies?.defaultTemplateId || null;
    const activeDefaultFormatId = organization?.policies?.defaultFormatId || "ieee830";

    const isDefaultTemplate = (tpl: DocumentTemplateRecord) =>
        tpl.isSystem
            ? !activeDefaultTemplateId && activeDefaultFormatId === tpl.id
            : activeDefaultTemplateId === tpl.id;

    const handleSetDefault = async (tpl: DocumentTemplateRecord) => {
        if (!organization) return;
        setError(null);
        setSettingDefaultId(tpl.id);
        try {
            const policiesPatch = tpl.isSystem
                ? { defaultFormatId: tpl.id, defaultTemplateId: null }
                : { defaultTemplateId: tpl.id };
            const res = await authFetch(ORG_ENDPOINTS.detail(organization.slug), {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ policies: policiesPatch }),
            });
            await readApiJson(res);
            await refresh({ silent: true });
            toast.success(`"${tpl.name}" set as organization default`);
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Failed to update default template.";
            setError(msg);
            toast.error(msg);
        } finally {
            setSettingDefaultId(null);
        }
    };

    const handleArchiveTemplate = async (templateId: string) => {
        setError(null);
        setArchivingId(templateId);
        try {
            const res = await authFetch(TEMPLATE_ENDPOINTS.detail(templateId), { method: "DELETE" });
            await readApiJson(res);
            await mutateTemplates(
                (prev) => ({ templates: (prev?.templates || []).filter((item) => item.id !== templateId) }),
                { revalidate: false }
            );
            toast.success("Template archived");
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Failed to archive template.";
            setError(msg);
            toast.error(msg);
        } finally {
            setArchivingId(null);
        }
    };

    const orgTemplates = templates.filter((t) => !t.isSystem);
    const systemTemplates = templates.filter((t) => t.isSystem);
    const configuredPinnedIds = Array.isArray(organization?.policies?.pinnedFormatIds)
        ? organization.policies.pinnedFormatIds
        : [];
    const hasCustomPinned = configuredPinnedIds.length > 0;
    const pinnedSystemTemplates = hasCustomPinned
        ? systemTemplates.filter((t) => configuredPinnedIds.includes(t.id))
        : [];
    const otherSystemTemplates = hasCustomPinned
        ? systemTemplates.filter((t) => !configuredPinnedIds.includes(t.id))
        : systemTemplates;

    const renderSystemCard = (tpl: DocumentTemplateRecord) => {
        if (!organization) return null;
        const activeDefault = isDefaultTemplate(tpl);
        return (
            <div key={tpl.id} className={`${panelClass} flex flex-col p-4`}>
                <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-medium">{tpl.name}</h3>
                    <div className="flex shrink-0 items-center gap-1.5">
                        {activeDefault && <StatusBadge tone="success">Default</StatusBadge>}
                        <StatusBadge className="font-mono">{tpl.category}</StatusBadge>
                    </div>
                </div>
                <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                    {tpl.id} · {Array.isArray(tpl.formatSpecJson?.sections) ? tpl.formatSpecJson.sections.length : 0} sections
                </p>
                <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{tpl.description}</p>
                <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
                    {organization.capabilities?.canCreateDocuments && (
                        <Button asChild size="sm" variant="outline">
                            <Link href={`/analysis/new?organizationId=${encodeURIComponent(organization.id)}&format=${encodeURIComponent(tpl.id)}`}>
                                Use in document <ArrowUpRight className="h-3.5 w-3.5" />
                            </Link>
                        </Button>
                    )}
                    {organization.capabilities?.canManageTemplates && (
                        <Button asChild size="sm" variant="ghost">
                            <Link href={`/org/${organization.slug}/templates/new?from=${encodeURIComponent(tpl.id)}&category=${encodeURIComponent(tpl.category)}`}>
                                <CopyPlus className="h-3.5 w-3.5" /> Customize
                            </Link>
                        </Button>
                    )}
                    {organization.capabilities?.canManagePolicies && !activeDefault && (
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={settingDefaultId === tpl.id}
                            onClick={() => handleSetDefault(tpl)}
                        >
                            {settingDefaultId === tpl.id ? "Saving..." : "Set default"}
                        </Button>
                    )}
                </div>
            </div>
        );
    };

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="Templates"
            subtitle="Your company's document formats, plus the built-in standards."
            actions={
                organization?.capabilities?.canManageTemplates && (
                    <Button asChild className={primaryActionClass}>
                        <Link href={`/org/${organization.slug}/templates/new`}>
                            <Plus className="h-4 w-4" /> New template
                        </Link>
                    </Button>
                )
            }
        >
            {loading || !organization ? (
                <Loading label="Loading templates" />
            ) : (
                <div className="space-y-10">
                    {error && <Notice role="alert">{error}</Notice>}

                    <section>
                        <SectionLabel>Company templates ({orgTemplates.length})</SectionLabel>
                        {orgTemplates.length === 0 ? (
                            <div className="rounded-2xl border border-dashed border-border px-4 py-12 text-center">
                                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                                    <FileCode2 className="h-5 w-5 text-muted-foreground" />
                                </div>
                                <p className="mx-auto max-w-md text-sm text-muted-foreground">
                                    No company templates yet. Upload a Word, Excel or CSV template, build one section by section, or click Customize on any built-in standard below.
                                </p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                                {orgTemplates.map((tpl) => {
                                    const activeDefault = isDefaultTemplate(tpl);
                                    return (
                                        <div key={tpl.id} className={`${panelClass} flex flex-col p-5`}>
                                            <div className="flex items-start justify-between gap-2">
                                                <h3 className="min-w-0 truncate text-base font-semibold">{tpl.name}</h3>
                                                <div className="flex shrink-0 items-center gap-1.5">
                                                    {activeDefault && <StatusBadge tone="success">Default</StatusBadge>}
                                                    <StatusBadge className="font-mono">{tpl.category}</StatusBadge>
                                                </div>
                                            </div>
                                            <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
                                                v{tpl.version} · {tpl.slug} · {Array.isArray(tpl.formatSpecJson?.sections) ? tpl.formatSpecJson.sections.length : 0} sections
                                            </p>
                                            {tpl.description && <p className="mt-3 line-clamp-2 text-sm text-muted-foreground">{tpl.description}</p>}
                                            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    {organization.capabilities?.canCreateDocuments && (
                                                        <Button asChild size="sm" variant="outline">
                                                            <Link href={`/analysis/new?organizationId=${encodeURIComponent(organization.id)}&templateId=${encodeURIComponent(tpl.id)}`}>
                                                                Use in document <ArrowUpRight className="h-3.5 w-3.5" />
                                                            </Link>
                                                        </Button>
                                                    )}
                                                    {organization.capabilities?.canManagePolicies && !activeDefault && (
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="ghost"
                                                            disabled={settingDefaultId === tpl.id}
                                                            onClick={() => handleSetDefault(tpl)}
                                                        >
                                                            {settingDefaultId === tpl.id ? "Saving..." : "Set default"}
                                                        </Button>
                                                    )}
                                                </div>
                                                {organization.capabilities?.canManageTemplates && (
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="sm"
                                                        disabled={archivingId === tpl.id}
                                                        onClick={() => handleArchiveTemplate(tpl.id)}
                                                        className="text-muted-foreground hover:text-destructive"
                                                    >
                                                        {archivingId === tpl.id ? "Archiving..." : "Archive"}
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </section>

                    {hasCustomPinned && pinnedSystemTemplates.length > 0 && (
                        <section>
                            <SectionLabel
                                action={
                                    <Link href={`/org/${organization.slug}/settings/security`} className="text-xs text-muted-foreground hover:text-foreground">
                                        Configure pinned standards
                                    </Link>
                                }
                            >
                                Pinned standards for {organization.name} ({pinnedSystemTemplates.length})
                            </SectionLabel>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                                {pinnedSystemTemplates.map(renderSystemCard)}
                            </div>
                        </section>
                    )}

                    <section>
                        <SectionLabel
                            action={
                                <p className="text-xs text-muted-foreground">
                                    Use directly in a new document, set one as your org default, or customize into a company template.
                                </p>
                            }
                        >
                            {hasCustomPinned ? `Other built-in standards (${otherSystemTemplates.length})` : `Built-in standards (${systemTemplates.length})`}
                        </SectionLabel>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {otherSystemTemplates.map(renderSystemCard)}
                        </div>
                    </section>
                </div>
            )}
        </OrgPortalShell>
    );
}
