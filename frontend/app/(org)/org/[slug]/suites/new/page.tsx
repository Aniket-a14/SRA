"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Loading, secondaryActionClass } from "@/components/org/ui";
import { SuiteNewForm } from "@/components/suites/suite-new-form";
import { Button } from "@/components/ui/button";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { OrgProjectSummary } from "@/types/organization";

function OrgNewSuiteInner() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const router = useRouter();
    const searchParams = useSearchParams();
    const initialProjectId = searchParams.get("projectId") || "";
    const authFetch = useAuthFetch();
    const { organization, organizations, loading } = useOrganizationDetail(slug);
    const [projects, setProjects] = useState<OrgProjectSummary[]>([]);

    useEffect(() => {
        if (!organization?.slug) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await authFetch(ORG_ENDPOINTS.projects(organization.slug));
                const projData = await readApiJson<{ projects: OrgProjectSummary[] }>(res);
                if (!cancelled) setProjects(projData.projects || []);
            } catch {
                // ignore
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [organization?.slug, authFetch]);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="New suite"
            subtitle="Choose a lifecycle blueprint and describe the system. Each document links to the one above it."
            actions={
                organization && (
                    <Button asChild variant="outline" className={secondaryActionClass}>
                        <Link href={`/org/${organization.slug}/suites`}>
                            <ArrowLeft className="h-4 w-4" /> All suites
                        </Link>
                    </Button>
                )
            }
        >
            {loading || !organization ? (
                <Loading label="Loading lifecycle blueprints" />
            ) : (
                <div className="max-w-3xl">
                    <SuiteNewForm
                        organizationId={organization.id}
                        defaultBlueprintId={organization.policies?.defaultSuiteBlueprintId || null}
                        initialProjectId={initialProjectId}
                        projects={projects}
                        teams={organization.teams || []}
                        cancelHref={`/org/${organization.slug}/suites`}
                        onCreated={(suiteId) => router.push(`/org/${organization.slug}/suites/${suiteId}`)}
                    />
                </div>
            )}
        </OrgPortalShell>
    );
}

export default function OrgNewSuitePage() {
    return (
        <Suspense fallback={<Loading label="Loading suite builder" />}>
            <OrgNewSuiteInner />
        </Suspense>
    );
}
