"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Loading, Notice, secondaryActionClass } from "@/components/org/ui";
import { SuiteDetailWorkspace, SuiteExportActions } from "@/components/suites/suite-detail-workspace";
import type { SuiteDetail } from "@/components/suites/types";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { readApiJson, SUITE_ENDPOINTS, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { DocumentTemplateRecord } from "@/types/organization";

export default function OrgSuiteDetailPage() {
    const params = useParams<{ slug: string; suiteId: string }>();
    const slug = params?.slug;
    const suiteId = params?.suiteId;
    const { token } = useAuth();
    const authFetch = useAuthFetch();
    const { organization, organizations, loading } = useOrganizationDetail(slug);

    const [suite, setSuite] = useState<SuiteDetail | null>(null);
    const [templates, setTemplates] = useState<DocumentTemplateRecord[]>([]);
    const [fetching, setFetching] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const loadSuite = useCallback(async (silent = false) => {
        // The session is restored after mount; asking earlier only earns a 401.
        if (!token || !suiteId) return;
        if (!silent) setFetching(true);
        try {
            const res = await authFetch(SUITE_ENDPOINTS.detail(suiteId));
            const data = await readApiJson<{ suite: SuiteDetail }>(res);
            setSuite(data.suite);
            setError(null);
        } catch (err) {
            if (!silent) setError(err instanceof Error ? err.message : "Failed to load suite.");
        } finally {
            if (!silent) setFetching(false);
        }
    }, [token, suiteId, authFetch]);

    useEffect(() => {
        void Promise.resolve().then(() => loadSuite(false));
    }, [loadSuite]);

    useEffect(() => {
        if (!organization?.id) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await authFetch(
                    TEMPLATE_ENDPOINTS.list(`?organizationId=${encodeURIComponent(organization.id)}&includeSystem=true`)
                );
                const data = await readApiJson<{ templates: DocumentTemplateRecord[] }>(res);
                if (!cancelled) setTemplates(data.templates || []);
            } catch {
                // ignore
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [organization?.id, authFetch]);

    const isChainActive = Boolean(
        suite?.chainRun?.status === "RUNNING"
        || suite?.slots?.some((s) => s.status === "IN_PROGRESS" || s.status === "QUEUED")
    );

    useEffect(() => {
        if (!isChainActive) return;
        const id = setInterval(() => {
            void loadSuite(true);
        }, 4000);
        return () => clearInterval(id);
    }, [isChainActive, loadSuite]);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title={suite?.name || "Document suite"}
            subtitle={suite?.description || "Documents in this suite and the trace links between them."}
            actions={
                organization && (
                    <>
                        <Button asChild variant="outline" className={secondaryActionClass}>
                            <Link href={`/org/${organization.slug}/suites`}>
                                <ArrowLeft className="h-4 w-4" /> All suites
                            </Link>
                        </Button>
                        {suite && <SuiteExportActions suite={suite} organizationName={organization.name} />}
                    </>
                )
            }
        >
            {loading || fetching || !organization ? (
                <Loading label="Loading suite workspace" />
            ) : !suite ? (
                <Notice>{error || "Document suite not found."}</Notice>
            ) : (
                <SuiteDetailWorkspace
                    suite={suite}
                    templates={templates}
                    canCreate={Boolean(organization.capabilities?.canCreateDocuments)}
                    documentHref={(id) => `/org/${organization.slug}/documents/${id}`}
                    onReload={() => loadSuite(false)}
                    externalError={error}
                />
            )}
        </OrgPortalShell>
    );
}
