"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { apiUrl, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import { DocumentCanvas } from "@/components/analysis/document-canvas";
import type { Analysis } from "@/types/analysis";

export default function OrgDocumentDetailPage() {
    const params = useParams<{ slug: string; id: string }>();
    const slug = params?.slug;
    const analysisId = params?.id;
    const router = useRouter();
    const { token, user } = useAuth();
    const authFetch = useAuthFetch();
    const { organization, organizations } = useOrganizationDetail(slug);
    const [analysis, setAnalysis] = useState<Analysis | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const loadDoc = useCallback(async () => {
        if (!token || !analysisId) return;
        setLoading(true);
        setError(null);
        try {
            const res = await authFetch(apiUrl(`/api/v1/analyze/${encodeURIComponent(analysisId)}`));
            const doc = await readApiJson<Analysis>(res);
            setAnalysis(doc);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to load specification document");
        } finally {
            setLoading(false);
        }
    }, [token, analysisId, authFetch]);

    useEffect(() => {
        void Promise.resolve().then(() => loadDoc());
    }, [loadDoc]);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title={analysis?.title || "Specification Document"}
            subtitle={analysis ? `Version v${analysis.version} · ${analysis.status}` : "Loading document workspace"}
            actions={
                <div className="flex items-center gap-2">
                    <Link
                        href={slug ? `/org/${slug}/documents` : "/org"}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-[var(--org-border)] bg-[var(--org-surface)]"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" /> Back to Registry
                    </Link>
                    <button
                        type="button"
                        onClick={loadDoc}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs border border-[var(--org-border)] bg-[var(--org-surface)]"
                    >
                        <RefreshCw className="w-3.5 h-3.5" /> Refresh
                    </button>
                </div>
            }
        >
            {error ? (
                <div className="org-card p-6 text-xs text-[var(--org-danger)]">{error}</div>
            ) : loading || !analysis || !token ? (
                <div className="org-card p-10 text-xs text-[var(--org-ink-muted)]">Loading collaborative specification...</div>
            ) : (
                <div className="org-card overflow-hidden">
                    <DocumentCanvas
                        analysis={analysis}
                        analysisId={analysisId}
                        token={token}
                        currentUserId={user?.id || null}
                        onRefresh={loadDoc}
                        onNavigate={(nextId) => router.push(`/org/${slug}/documents/${nextId}`)}
                        isFinalizing={false}
                        onFinalize={() => loadDoc()}
                        onImproveClick={() => router.push(`/analysis/${analysisId}`)}
                    />
                </div>
            )}
        </OrgPortalShell>
    );
}
