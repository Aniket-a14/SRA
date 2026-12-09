"use client";

import { roleLabel } from "@/lib/utils";
import React, { Suspense } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { TemplateStudio } from "@/components/org/template-studio";
import { Loading, Notice, secondaryActionClass } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { useOrganizationDetail } from "@/lib/use-org-portal";

function OrgNewTemplateInner() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const router = useRouter();
    const searchParams = useSearchParams();
    const fromFormatId = searchParams.get("from");
    const fromCategory = searchParams.get("category");
    const { organization, organizations, loading } = useOrganizationDetail(slug);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="New template"
            subtitle="Build a format section by section, or start from a file or built-in standard."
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
                    key={`${fromFormatId || "blank"}-${fromCategory || ""}`}
                    organizationId={organization.id}
                    scope="ORGANIZATION"
                    initialFormatId={fromFormatId}
                    initialCategory={fromCategory}
                    onCreated={() => router.push(`/org/${organization.slug}/templates`)}
                />
            )}
        </OrgPortalShell>
    );
}

export default function OrgNewTemplatePage() {
    return (
        <Suspense fallback={<div className="p-8"><Loading label="Loading template editor" /></div>}>
            <OrgNewTemplateInner />
        </Suspense>
    );
}
