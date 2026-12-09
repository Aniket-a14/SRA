"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Plus } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { primaryActionClass } from "@/components/org/ui";
import { SuiteListView } from "@/components/suites/suite-list-view";
import type { SuiteSummary } from "@/components/suites/types";
import { Button } from "@/components/ui/button";
import { SUITE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail, useOrgQuery } from "@/lib/use-org-portal";

export default function OrgSuitesListPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const { organization, organizations, loading } = useOrganizationDetail(slug);
    const { data: suitesData, isLoading: suitesLoading } = useOrgQuery<{ suites: SuiteSummary[] }>(
        organization?.id ? SUITE_ENDPOINTS.list(`?organizationId=${encodeURIComponent(organization.id)}`) : null
    );
    const suites = suitesData?.suites || [];
    const fetching = Boolean(organization?.id && suitesLoading && !suitesData);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="Document suites"
            subtitle="URS, FRS, DSW, IQ, OQ, PQ and RTM from one brief, with traceability between them."
            actions={
                organization?.capabilities?.canCreateDocuments && (
                    <Button asChild className={primaryActionClass}>
                        <Link href={`/org/${organization.slug}/suites/new`}>
                            <Plus className="h-4 w-4" /> New suite
                        </Link>
                    </Button>
                )
            }
        >
            <SuiteListView
                suites={suites}
                loading={Boolean(loading || !organization || fetching)}
                basePath={organization ? `/org/${organization.slug}/suites` : "/org"}
                newHref={organization ? `/org/${organization.slug}/suites/new` : "/org"}
                canCreate={Boolean(organization?.capabilities?.canCreateDocuments)}
                workspaceLabel="Organization workspace"
            />
        </OrgPortalShell>
    );
}
