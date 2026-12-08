"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FileText, Upload } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Loading, panelClass, primaryActionClass, StatusBadge, describeAction } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
            title="Documents"
            subtitle="Every specification version across the organization."
            actions={
                organization && (
                    <Button asChild className={primaryActionClass}>
                        <Link href={`/org/${organization.slug}/import`}>
                            <Upload className="h-4 w-4" /> Import
                        </Link>
                    </Button>
                )
            }
        >
            <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Filter by category">
                {CATEGORIES.map((cat) => (
                    <button
                        key={cat}
                        type="button"
                        aria-pressed={category === cat}
                        onClick={() => setCategory(cat)}
                        className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                            category === cat
                                ? "border-foreground bg-foreground text-background"
                                : "border-border text-muted-foreground hover:text-foreground"
                        }`}
                    >
                        {cat === "ALL" ? "All" : cat === "CUSTOM" ? "Custom" : cat}
                    </button>
                ))}
            </div>

            {loading || docsLoading ? (
                <Loading label="Loading documents" />
            ) : documents.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border px-4 py-16 text-center">
                    <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                        <FileText className="h-5 w-5 text-muted-foreground" />
                    </div>
                    <p className="text-sm text-muted-foreground">No documents match this filter yet.</p>
                </div>
            ) : (
                <div className={`${panelClass} overflow-hidden`}>
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="px-5">Title</TableHead>
                                <TableHead>Category</TableHead>
                                <TableHead>Version</TableHead>
                                <TableHead>Project</TableHead>
                                <TableHead>Status</TableHead>
                                <TableHead className="px-5 text-right">Updated</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {documents.map((doc) => (
                                <TableRow key={doc.id}>
                                    <TableCell className="px-5 font-medium">
                                        <Link href={`/org/${slug}/documents/${doc.id}`} className="hover:underline">
                                            {doc.title}
                                        </Link>
                                        <span className="mt-1 block text-xs font-normal text-muted-foreground sm:hidden">
                                            {describeAction(doc.baseline?.state || doc.status)} · v{doc.version}
                                        </span>
                                    </TableCell>
                                    <TableCell>
                                        <StatusBadge className="font-mono">{doc.documentCategory || "SRS"}</StatusBadge>
                                    </TableCell>
                                    <TableCell className="font-mono text-xs">v{doc.version}</TableCell>
                                    <TableCell className="text-muted-foreground">{doc.project?.name || "Organization root"}</TableCell>
                                    <TableCell>
                                        <StatusBadge>{describeAction(doc.baseline?.state || doc.status)}</StatusBadge>
                                    </TableCell>
                                    <TableCell className="px-5 text-right text-xs text-muted-foreground">
                                        {new Date(doc.updatedAt).toLocaleDateString()}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                </div>
            )}
        </OrgPortalShell>
    );
}
