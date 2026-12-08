"use client";

import { roleLabel } from "@/lib/utils";
import React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { TemplateStudio } from "@/components/org/template-studio";
import { Loading, Notice, secondaryActionClass } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { useOrganizationDetail } from "@/lib/use-org-portal";

export default function OrgNewTemplatePage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const router = useRouter();
    const { organization, organizations, loading } = useOrganizationDetail(slug);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="New template"
            subtitle="Build a format section by section, or start from a file your company already uses."
            actions={
                organization && (
                    <Button asChild variant="outline" className={secondaryActionClass}>
                        <Link href={`/org/${organization.slug}/templates`}>
                            <ArrowLeft className="h-4 w-4" /> All templates
                        </Link>
                    </Button>
                )
            }
        >
            {loading || !organization ? (
                <Loading label="Loading template editor" />
            ) : !organization.capabilities?.canManageTemplates ? (
                <Notice>
                    Your role ({roleLabel(organization.myRole)}) cannot create or modify organization templates. Ask an Owner, Admin, or Standards Architect.
                </Notice>
            ) : (
                <TemplateStudio
                    organizationId={organization.id}
                    scope="ORGANIZATION"
                    onCreated={() => router.push(`/org/${organization.slug}/templates`)}
                />
            )}
        </OrgPortalShell>
    );
}
