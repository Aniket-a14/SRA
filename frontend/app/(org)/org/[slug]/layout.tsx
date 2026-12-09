"use client";

import React from "react";
import { useParams } from "next/navigation";
import { OrgPortalLayoutFrame } from "@/components/org/org-portal-shell";
import { useOrganizationDetail } from "@/lib/use-org-portal";

export default function OrganizationSlugLayout({ children }: { children: React.ReactNode }) {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const { organization, organizations } = useOrganizationDetail(slug);

    return (
        <OrgPortalLayoutFrame organization={organization} organizations={organizations}>
            {children}
        </OrgPortalLayoutFrame>
    );
}
