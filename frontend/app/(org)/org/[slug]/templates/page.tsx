"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FileCode2, Plus } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Loading, Notice, panelClass, primaryActionClass, SectionLabel, StatusBadge } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { useAuthFetch } from "@/lib/hooks";
import { readApiJson, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { DocumentTemplateRecord } from "@/types/organization";

export default function OrgTemplatesListPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const authFetch = useAuthFetch();
    const { organization, organizations, loading } = useOrganizationDetail(slug);
    const [templates, setTemplates] = useState<DocumentTemplateRecord[]>([]);
    const [archivingId, setArchivingId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!organization?.id) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await authFetch(TEMPLATE_ENDPOINTS.list(`?organizationId=${encodeURIComponent(organization.id)}&includeSystem=true`));
                const data = await readApiJson<{ templates: DocumentTemplateRecord[] }>(res);
                if (!cancelled) setTemplates(data.templates || []);
            } catch {
                if (!cancelled) setTemplates([]);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [organization?.id, authFetch]);

    const handleArchiveTemplate = async (templateId: string) => {
        setError(null);
        setArchivingId(templateId);
        try {
            const res = await authFetch(TEMPLATE_ENDPOINTS.detail(templateId), { method: "DELETE" });
            await readApiJson(res);
            setTemplates((prev) => prev.filter((item) => item.id !== templateId));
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
                                    No company templates yet. Upload a Word, Excel or CSV template, or build one section by section.
                                </p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                                {orgTemplates.map((tpl) => (
                                    <div key={tpl.id} className={`${panelClass} flex flex-col p-5`}>
                                        <div className="flex items-start justify-between gap-2">
                                            <h3 className="min-w-0 truncate text-base font-semibold">{tpl.name}</h3>
                                            <StatusBadge className="font-mono">{tpl.category}</StatusBadge>
                                        </div>
                                        <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
                                            v{tpl.version} · {tpl.slug} · {Array.isArray(tpl.formatSpecJson?.sections) ? tpl.formatSpecJson.sections.length : 0} sections
                                        </p>
                                        {tpl.description && <p className="mt-3 line-clamp-2 text-sm text-muted-foreground">{tpl.description}</p>}
                                        {organization.capabilities?.canManageTemplates && (
                                            <div className="mt-auto flex justify-end pt-3">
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
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>

                    <section>
                        <SectionLabel>Built-in standards ({systemTemplates.length})</SectionLabel>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                            {systemTemplates.map((tpl) => (
                                <div key={tpl.id} className={`${panelClass} p-4`}>
                                    <div className="flex items-start justify-between gap-2">
                                        <h3 className="text-sm font-medium">{tpl.name}</h3>
                                        <StatusBadge className="font-mono">{tpl.category}</StatusBadge>
                                    </div>
                                    <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{tpl.description}</p>
                                </div>
                            ))}
                        </div>
                    </section>
                </div>
            )}
        </OrgPortalShell>
    );
}
