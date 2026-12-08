"use client";

/**
 * Documents, projects and settings are shared pages. For a session in the organization portal
 * they are drawn inside the portal, so the personal sidebar never appears there.
 */
import React, { useEffect } from "react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { PipelineSteps } from "@/components/pipeline-steps";
import { readLastOrgSlug, writeAccountMode } from "@/lib/account-mode";
import { useOrganizationsList } from "@/lib/use-org-portal";

export function OrgFrame({ children }: { children: React.ReactNode }) {
    const { organizations, loading, error } = useOrganizationsList();
    const lastSlug = readLastOrgSlug();
    const organization = organizations.find((item) => item.slug === lastSlug) || organizations[0] || null;
    const belongsNowhere = !loading && !error && organizations.length === 0;

    useEffect(() => {
        if (belongsNowhere) writeAccountMode("studio");
    }, [belongsNowhere]);

    return (
        <OrgPortalShell bare organization={organization} organizations={organizations} sidebarExtra={<PipelineSteps />}>
            {children}
        </OrgPortalShell>
    );
}
