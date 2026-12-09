"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, KeyRound, ScrollText, Server, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Button } from "@/components/ui/button";
import { secondaryActionClass } from "@/components/org/ui";
import { cn } from "@/lib/utils";
import type { OrganizationRecord } from "@/types/organization";

export function OrgSettingsShell({
    organization,
    organizations,
    title,
    subtitle,
    children,
}: {
    organization?: OrganizationRecord | null;
    organizations?: OrganizationRecord[];
    title: string;
    subtitle: string;
    children: React.ReactNode;
}) {
    const pathname = usePathname();
    const slug = organization?.slug;

    const tabs = slug
        ? [
            { href: `/org/${slug}/settings`, label: "General & plan", icon: Building2, exact: true },
            { href: `/org/${slug}/settings/keys`, label: "AI keys", icon: KeyRound },
            { href: `/org/${slug}/settings/servers`, label: "Servers & indexing", icon: Server },
            { href: `/org/${slug}/settings/security`, label: "Security & approvals", icon: ShieldCheck },
            { href: `/org/${slug}/settings/audit`, label: "Audit log", icon: ScrollText },
        ]
        : [];

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title={title}
            subtitle={subtitle}
            actions={
                organization?.capabilities?.canManagePolicies && (
                    <Button asChild variant="outline" className={secondaryActionClass}>
                        <Link href={`/org/${organization.slug}/onboarding`}>
                            <SlidersHorizontal className="h-4 w-4" /> Setup wizard
                        </Link>
                    </Button>
                )
            }
        >
            {tabs.length > 0 && (
                <nav aria-label="Organization settings sections" className="mb-8 flex flex-wrap gap-2 border-b border-border pb-4">
                    {tabs.map((tab) => {
                        const Icon = tab.icon;
                        const active = tab.exact
                            ? pathname === tab.href
                            : pathname === tab.href || pathname?.startsWith(`${tab.href}/`);
                        return (
                            <Link
                                key={tab.href}
                                href={tab.href}
                                aria-current={active ? "page" : undefined}
                                className={cn(
                                    "inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                                    active
                                        ? "border-foreground bg-foreground text-background"
                                        : "border-border text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                                )}
                            >
                                <Icon className="h-3.5 w-3.5" />
                                {tab.label}
                            </Link>
                        );
                    })}
                </nav>
            )}
            {children}
        </OrgPortalShell>
    );
}
