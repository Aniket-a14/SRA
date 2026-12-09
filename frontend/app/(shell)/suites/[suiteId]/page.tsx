"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Loading, Notice, secondaryActionClass } from "@/components/org/ui";
import { SuiteDetailWorkspace, SuiteExportActions } from "@/components/suites/suite-detail-workspace";
import type { SuiteDetail } from "@/components/suites/types";
import { readApiJson, SUITE_ENDPOINTS, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import type { DocumentTemplateRecord } from "@/types/organization";

export default function PersonalSuiteDetailPage() {
    const params = useParams<{ suiteId: string }>();
    const suiteId = params?.suiteId;
    const { token } = useAuth();
    const authFetch = useAuthFetch();

    const [suite, setSuite] = useState<SuiteDetail | null>(null);
    const [templates, setTemplates] = useState<DocumentTemplateRecord[]>([]);
    const [fetching, setFetching] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const loadSuite = useCallback(async (silent = false) => {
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
        if (!token) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await authFetch(TEMPLATE_ENDPOINTS.list("?includeSystem=true"));
                const data = await readApiJson<{ templates: DocumentTemplateRecord[] }>(res);
                if (!cancelled) setTemplates(data.templates || []);
            } catch {
                // ignore
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [token, authFetch]);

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
        <div className={PAGE_CONTAINER}>
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
                <div className="min-w-0">
                    <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
                        Document Suite
                    </p>
                    <h1 className={`${PAGE_TITLE} mt-1 truncate`}>{suite?.name || "Document suite"}</h1>
                    <p className="mt-1 text-sm text-muted-foreground">
                        {suite?.description || "Connected specifications and cross-document traceability links."}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Button asChild variant="outline" className={secondaryActionClass}>
                        <Link href="/suites">
                            <ArrowLeft className="h-4 w-4" /> All suites
                        </Link>
                    </Button>
                    {suite && <SuiteExportActions suite={suite} />}
                </div>
            </div>

            {fetching ? (
                <Loading label="Loading suite workspace" />
            ) : !suite ? (
                <Notice>{error || "Document suite not found."}</Notice>
            ) : (
                <SuiteDetailWorkspace
                    suite={suite}
                    templates={templates}
                    canCreate
                    documentHref={(id) => `/analysis/${id}`}
                    onReload={() => loadSuite(false)}
                    externalError={error}
                />
            )}
        </div>
    );
}
