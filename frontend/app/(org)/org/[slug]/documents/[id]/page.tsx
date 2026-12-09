"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { DocumentCanvas } from "@/components/analysis/document-canvas";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Loading, Notice, secondaryActionClass, describeAction } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { apiUrl, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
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
            title={analysis?.title || "Document"}
            subtitle={analysis ? `Version ${analysis.version} · ${describeAction(analysis.status ?? "")}` : "Loading document"}
            wide
            actions={
                <>
                    <Button asChild variant="outline" className={secondaryActionClass}>
                        <Link href={slug ? `/org/${slug}/documents` : "/org"}>
                            <ArrowLeft className="h-4 w-4" /> All documents
                        </Link>
                    </Button>
                    <Button type="button" variant="outline" className={secondaryActionClass} onClick={loadDoc}>
                        <RefreshCw className="h-4 w-4" /> Refresh
                    </Button>
                </>
            }
        >
            {error ? (
                <Notice>{error}</Notice>
            ) : loading || !analysis || !token ? (
                <Loading label="Loading document" />
            ) : (
                <div className="overflow-hidden rounded-2xl border border-border">
                    <DocumentCanvas
                        analysis={analysis}
                        analysisId={analysisId}
                        token={token}
                        currentUserId={user?.id || null}
                        organizationId={organization?.id || null}
                        orgSlug={slug || null}
                        onRefresh={loadDoc}
                        onNavigate={(nextId) => router.push(`/org/${slug}/documents/${nextId}`)}
                        onOpenSuiteHref={(href) => router.push(href)}
                        isFinalizing={false}
                        onFinalize={() => loadDoc()}
                        onImproveClick={() => router.push(`/analysis/${analysisId}`)}
                    />
                </div>
            )}
        </OrgPortalShell>
    );
}
