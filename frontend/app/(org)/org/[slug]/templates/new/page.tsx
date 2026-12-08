"use client";

import React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { TemplateStudio } from "@/components/org/template-studio";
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
            title="Template Studio"
            subtitle="Compose a custom FormatSpecV2 template visually or compile one from an existing Excel, CSV, Word, or Markdown company standard."
            actions={
                organization && (
                    <Link
                        href={`/org/${organization.slug}/templates`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-[var(--org-border)]"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" /> Back to Templates
                    </Link>
                )
            }
        >
            {loading || !organization ? (
                <div className="org-card p-6 text-xs text-[var(--org-ink-muted)]">Loading Template Studio...</div>
            ) : !organization.capabilities?.canManageTemplates ? (
                <div className="org-card p-6 text-xs text-red-700">
                    Your role ({organization.myRole}) cannot create or modify organization templates. Ask an Owner, Admin, or Standards Architect.
                </div>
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
