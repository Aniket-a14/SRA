"use client";

import React from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { primaryActionClass } from "@/components/org/ui";
import { SuiteListView } from "@/components/suites/suite-list-view";
import type { SuiteSummary } from "@/components/suites/types";
import { SUITE_ENDPOINTS } from "@/lib/org-api";
import { PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { suiteNeedsUpgrade, usePlanUsage } from "@/lib/plan-usage";
import { SuitePlanNotice } from "@/components/suites/suite-plan-notice";
import { createAuthFetcher, swrOptions } from "@/lib/swr-utils";
import useSWR from "swr";

export default function PersonalSuitesListPage() {
    const { token } = useAuth();
    const authFetch = useAuthFetch();
    const { data, isLoading } = useSWR<{ suites: SuiteSummary[] }>(
        token ? [SUITE_ENDPOINTS.list("?scope=personal"), token] : null,
        createAuthFetcher(authFetch),
        swrOptions
    );
    const suites = data?.suites || [];
    const { usage } = usePlanUsage(Boolean(token));
    const planLocked = suiteNeedsUpgrade(usage);

    return (
        <div className={PAGE_CONTAINER}>
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
                <div>
                    <p className="font-mono text-[11px] uppercase tracking-widest text-muted-foreground">
                        Personal Workspace
                    </p>
                    <h1 className={`${PAGE_TITLE} mt-1`}>Document Suites</h1>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Interconnected specifications (URS, FRS, DSW, Test Plans, Security &amp; Architecture) sharing live requirement traceability.
                    </p>
                </div>
                <Button asChild className={primaryActionClass}>
                    <Link href="/suites/new">
                        <Plus className="h-4 w-4" /> New suite
                    </Link>
                </Button>
            </div>

            {planLocked && <div className="mb-6"><SuitePlanNotice /></div>}

            <SuiteListView
                suites={suites}
                loading={Boolean(token && isLoading && !data)}
                basePath="/suites"
                newHref="/suites/new"
                canCreate
                workspaceLabel="Personal workspace"
            />
        </div>
    );
}
