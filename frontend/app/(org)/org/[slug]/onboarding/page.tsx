"use client";

import { savesSetupDirectly } from "@/lib/dedicated-server";
import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { OrgOnboardingWizard } from "@/components/org/org-onboarding-wizard";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Loading, Notice, secondaryActionClass } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { ORG_ENDPOINTS, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail, useOrgQuery } from "@/lib/use-org-portal";
import type { DocumentTemplateRecord, OrgOnboardingState } from "@/types/organization";

export default function OrgOnboardingPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const { organization, organizations, loading, refresh } = useOrganizationDetail(slug);
    const { data: onboardingData, mutate: mutateOnboarding } = useOrgQuery<{ onboarding: OrgOnboardingState }>(
        organization?.slug ? ORG_ENDPOINTS.onboarding(organization.slug) : null
    );
    const { data: templatesData } = useOrgQuery<{ templates: DocumentTemplateRecord[] }>(
        organization?.id
            ? TEMPLATE_ENDPOINTS.list(`?organizationId=${encodeURIComponent(organization.id)}&includeSystem=false`)
            : null
    );

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="Organization setup"
            subtitle={savesSetupDirectly(organization)
                ? "Choose your AI providers, indexing server, standards, templates, and security rules. Saved settings apply right away."
                : "Choose your AI providers, indexing server, standards, templates, and security rules. Custom setup completes within 24-48 hours."}
            actions={
                organization && (
                    <Button asChild variant="outline" className={secondaryActionClass}>
                        <Link href={`/org/${organization.slug}`}>
                            <ArrowLeft className="h-4 w-4" /> Overview
                        </Link>
                    </Button>
                )
            }
        >
            {loading || !organization ? (
                <Loading label="Loading organization onboarding" />
            ) : !organization.capabilities?.canManagePolicies ? (
                <Notice>
                    Only organization owners and admins can submit initial provisioning settings.
                </Notice>
            ) : (
                <OrgOnboardingWizard
                    organization={organization}
                    initialState={onboardingData?.onboarding || null}
                    existingTemplates={templatesData?.templates || []}
                    onSubmitted={async () => {
                        await Promise.all([refresh({ silent: true }), mutateOnboarding()]);
                    }}
                />
            )}
        </OrgPortalShell>
    );
}
