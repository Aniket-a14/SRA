"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FileText, Filter, UploadCloud } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { OrgDocumentSummary } from "@/types/organization";

const CATEGORIES = ["ALL", "SRS", "URS", "FRS", "DS", "IQ", "OQ", "PQ", "RTM", "PRD", "CUSTOM"] as const;

export default function OrgDocumentsRegistryPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const authFetch = useAuthFetch();
    const { organization, organizations, loading } = useOrganizationDetail(slug);
    const [category, setCategory] = useState<string>("ALL");
    const [documents, setDocuments] = useState<OrgDocumentSummary[]>([]);
    const [docsLoading, setDocsLoading] = useState(false);

    useEffect(() => {
        if (!organization?.slug) return;
        let cancelled = false;
        (async () => {
            setDocsLoading(true);
            try {
                const q = category !== "ALL" ? `?category=${encodeURIComponent(category)}&limit=100` : "?limit=100";
                const res = await authFetch(ORG_ENDPOINTS.documents(organization.slug, q));
                const data = await readApiJson<{ documents: OrgDocumentSummary[] }>(res);
                if (!cancelled) setDocuments(data.documents || []);
            } catch {
                if (!cancelled) setDocuments([]);
            } finally {
                if (!cancelled) setDocsLoading(false);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [organization?.slug, category, authFetch]);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="Document Registry"
            subtitle="Controlled inventory of all URS, FRS, DS, IQ, OQ, PQ, RTM, and SRS versions across this organization."
            actions={
                organization && (
                    <Link
                        href={`/org/${organization.slug}/import`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[var(--org-accent)] text-white"
                    >
                        <UploadCloud className="w-3.5 h-3.5" /> Import Document
                    </Link>
                )
            }
        >
            <div className="org-card overflow-hidden">
                <div className="px-4 py-3 border-b border-[var(--org-border)] bg-[var(--org-surface-muted)] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-medium">
                        <Filter className="w-3.5 h-3.5 text-[var(--org-ink-muted)]" />
                        <span>Category Filter:</span>
                        <div className="flex flex-wrap gap-1">
                            {CATEGORIES.map((cat) => (
                                <button
                                    key={cat}
                                    type="button"
                                    onClick={() => setCategory(cat)}
                                    className={`px-2 py-0.5 rounded text-[11px] font-mono border ${
                                        category === cat
                                            ? "bg-[var(--org-accent)] text-white border-[var(--org-accent)]"
                                            : "bg-[var(--org-surface)] text-[var(--org-ink-muted)] border-[var(--org-border)]"
                                    }`}
                                >
                                    {cat}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>

                {loading || docsLoading ? (
                    <div className="p-8 text-xs text-[var(--org-ink-muted)]">Loading document inventory...</div>
                ) : documents.length === 0 ? (
                    <div className="p-10 text-center space-y-2">
                        <FileText className="w-7 h-7 mx-auto text-[var(--org-ink-muted)]" />
                        <p className="text-xs text-[var(--org-ink-muted)]">No documents match this filter yet.</p>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse org-tabular">
                            <thead className="bg-[var(--org-surface-muted)] text-[11px] font-mono text-[var(--org-ink-muted)] border-b border-[var(--org-border)]">
                                <tr>
                                    <th className="px-4 py-2 font-medium">Title</th>
                                    <th className="px-4 py-2 font-medium">Category</th>
                                    <th className="px-4 py-2 font-medium">Version</th>
                                    <th className="px-4 py-2 font-medium">Project</th>
                                    <th className="px-4 py-2 font-medium">Baseline</th>
                                    <th className="px-4 py-2 font-medium text-right">Updated</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--org-border)]">
                                {documents.map((doc) => (
                                    <tr key={doc.id} className="hover:bg-[var(--org-surface-muted)]">
                                        <td className="px-4 py-2.5 font-medium">
                                            <Link
                                                href={`/org/${slug}/documents/${doc.id}`}
                                                className="text-[var(--org-accent)] hover:underline"
                                            >
                                                {doc.title}
                                            </Link>
                                        </td>
                                        <td className="px-4 py-2.5">
                                            <span className="org-badge text-[10px]">{doc.documentCategory || "SRS"}</span>
                                        </td>
                                        <td className="px-4 py-2.5 font-mono">v{doc.version}</td>
                                        <td className="px-4 py-2.5 text-[var(--org-ink-muted)]">
                                            {doc.project?.name || "Organization Root"}
                                        </td>
                                        <td className="px-4 py-2.5">
                                            <span className="org-badge text-[10px]">{doc.baseline?.state || doc.status}</span>
                                        </td>
                                        <td className="px-4 py-2.5 text-right font-mono text-[11px] text-[var(--org-ink-muted)]">
                                            {new Date(doc.updatedAt).toLocaleDateString()}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </OrgPortalShell>
    );
}
