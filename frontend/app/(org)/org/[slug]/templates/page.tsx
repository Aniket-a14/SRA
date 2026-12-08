"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FileCode2, Plus } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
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
            title="Templates Studio"
            subtitle="Company-custom document schemas (FormatSpecV2) and built-in GxP / V-Model standards."
            actions={
                organization?.capabilities?.canManageTemplates && (
                    <Link
                        href={`/org/${organization.slug}/templates/new`}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded text-xs font-semibold bg-[var(--org-accent)] text-white"
                    >
                        <Plus className="w-3.5 h-3.5" /> Create / Upload Template
                    </Link>
                )
            }
        >
            {loading || !organization ? (
                <div className="org-card p-6 text-xs text-[var(--org-ink-muted)]">Loading templates...</div>
            ) : (
                <div className="space-y-6">
                    {error && (
                        <div role="alert" className="p-3 rounded border border-red-300 bg-red-50 text-xs text-red-700">
                            {error}
                        </div>
                    )}
                    <div className="org-card overflow-hidden">
                        <div className="px-4 py-3 border-b border-[var(--org-border)] bg-[var(--org-surface-muted)]">
                            <h2 className="text-xs font-semibold uppercase tracking-wide">
                                Organization Custom Templates ({orgTemplates.length})
                            </h2>
                        </div>
                        {orgTemplates.length === 0 ? (
                            <div className="p-8 text-center space-y-2">
                                <FileCode2 className="w-7 h-7 mx-auto text-[var(--org-ink-muted)]" />
                                <p className="text-xs text-[var(--org-ink-muted)]">
                                    No custom company templates created yet. Upload an existing Word/Excel/CSV template or compose one visually.
                                </p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 p-4">
                                {orgTemplates.map((tpl) => (
                                    <div key={tpl.id} className="p-4 rounded border border-[var(--org-border)] bg-[var(--org-surface)] space-y-2">
                                        <div className="flex items-start justify-between gap-2">
                                            <div>
                                                <div className="text-xs font-semibold">{tpl.name}</div>
                                                <div className="text-[11px] font-mono text-[var(--org-ink-muted)]">
                                                    v{tpl.version} · {tpl.slug} · {Array.isArray(tpl.formatSpecJson?.sections) ? tpl.formatSpecJson.sections.length : 0} sections
                                                </div>
                                            </div>
                                            <span className="org-badge text-[10px]">{tpl.category}</span>
                                        </div>
                                        {tpl.description && <p className="text-xs text-[var(--org-ink-muted)] line-clamp-2">{tpl.description}</p>}
                                        {organization.capabilities?.canManageTemplates && (
                                            <div className="pt-1 flex justify-end">
                                                <button
                                                    type="button"
                                                    disabled={archivingId === tpl.id}
                                                    onClick={() => handleArchiveTemplate(tpl.id)}
                                                    className="text-[11px] text-red-700 hover:underline disabled:opacity-50"
                                                >
                                                    {archivingId === tpl.id ? "Archiving..." : "Archive"}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="org-card overflow-hidden">
                        <div className="px-4 py-3 border-b border-[var(--org-border)] bg-[var(--org-surface-muted)]">
                            <h2 className="text-xs font-semibold uppercase tracking-wide">
                                Built-In Standards &amp; GxP / V-Model Presets ({systemTemplates.length})
                            </h2>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 p-4">
                            {systemTemplates.map((tpl) => (
                                <div key={tpl.id} className="p-3 rounded border border-[var(--org-border)] bg-[var(--org-surface-muted)] space-y-1">
                                    <div className="flex items-center justify-between gap-1">
                                        <span className="text-xs font-semibold">{tpl.name}</span>
                                        <span className="org-badge text-[10px]">{tpl.category}</span>
                                    </div>
                                    <p className="text-[11px] text-[var(--org-ink-muted)] line-clamp-2">{tpl.description}</p>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            )}
        </OrgPortalShell>
    );
}
