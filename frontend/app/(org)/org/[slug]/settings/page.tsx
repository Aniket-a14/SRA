"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { CheckCircle2, Clock } from "lucide-react";
import { toast } from "sonner";
import { OrgSettingsShell } from "@/components/org/org-settings-shell";
import { Field, Loading, NativeSelect, Section, StatusBadge } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { OrganizationRecord } from "@/types/organization";

const REGIONS = ["US", "EU", "INDIA", "APAC"] as const;
const COMPLIANCE_PROFILES = [
    "GxP / 21 CFR Part 11",
    "ISO/IEC/IEEE 29148 Enterprise",
    "HIPAA / MedTech",
    "SOC 2 SaaS",
    "Agile Product",
    "Custom",
] as const;

export default function OrgGeneralSettingsPage() {
    const params = useParams<{ slug: string }>();
    const { organization, organizations, loading, refresh } = useOrganizationDetail(params?.slug);

    return (
        <OrgSettingsShell
            organization={organization}
            organizations={organizations}
            title="Organization settings"
            subtitle="Workspace identity, 24-48h setup provisioning status, and plan allocation."
        >
            {loading || !organization ? (
                <Loading label="Loading organization settings" />
            ) : (
                <OrgGeneralSettingsForm key={organization.id} organization={organization} refresh={refresh} />
            )}
        </OrgSettingsShell>
    );
}

function OrgGeneralSettingsForm({
    organization,
    refresh,
}: {
    organization: OrganizationRecord;
    refresh: (opts?: { silent?: boolean }) => Promise<void>;
}) {
    const authFetch = useAuthFetch();
    const [name, setName] = useState(organization.name);
    const [domain, setDomain] = useState(organization.domain || "");
    const [region, setRegion] = useState(organization.policies?.region || "US");
    const [complianceProfile, setComplianceProfile] = useState(
        organization.policies?.complianceProfile || "GxP / 21 CFR Part 11"
    );
    const [customComplianceProfile, setCustomComplianceProfile] = useState(
        organization.policies?.customComplianceProfile || ""
    );
    const [idPrefix, setIdPrefix] = useState(organization.policies?.idPrefix || "REQ");
    const [customPrefixNotes, setCustomPrefixNotes] = useState(
        organization.policies?.customPrefixNotes || ""
    );
    const [saving, setSaving] = useState(false);

    const billing = organization.billing;
    const onboardingStatus = billing?.onboardingStatus || "NEEDS_SETUP";
    const activeSeats = (organization._count?.members ?? 0) + (organization.invites?.length ?? 0);
    const checkoutBase = (process.env.NEXT_PUBLIC_DODO_ORG_MONTHLY_URL || "").trim();
    const checkoutHref = checkoutBase && checkoutBase.startsWith("https://")
        ? `${checkoutBase}${checkoutBase.includes("?") ? "&" : "?"}metadata_organizationId=${encodeURIComponent(organization.id)}&metadata_organizationSlug=${encodeURIComponent(organization.slug)}`
        : null;

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!name.trim()) return;
        setSaving(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.detail(organization.slug), {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: name.trim(),
                    domain: domain.trim() || null,
                    policies: {
                        complianceProfile,
                        customComplianceProfile: complianceProfile === "Custom" ? (customComplianceProfile.trim() || null) : null,
                        region,
                        idPrefix: idPrefix.trim().toUpperCase() || "REQ",
                        customPrefixNotes: customPrefixNotes.trim() || null,
                    },
                }),
            });
            await readApiJson(res);
            toast.success("Organization profile saved");
            await refresh({ silent: true });
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not update organization profile");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-8">
            <Section label="Provisioning & onboarding status" bodyClassName="flex flex-wrap items-center justify-between gap-4 p-5">
                <div className="flex items-start gap-3">
                    {onboardingStatus === "ACTIVE" ? (
                        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-600" />
                    ) : (
                        <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                    )}
                    <div className="space-y-1">
                        <div className="flex items-center gap-2 text-sm font-medium">
                            <span>Setup state</span>
                            <StatusBadge tone={onboardingStatus === "ACTIVE" ? "success" : "warning"}>
                                {onboardingStatus}
                            </StatusBadge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                            {onboardingStatus === "IN_PROGRESS" && billing?.estimatedReadyAt
                                ? `Setup request received. Estimated completion by ${new Date(billing.estimatedReadyAt).toLocaleString()} (24-48h turnaround).`
                                : onboardingStatus === "ACTIVE"
                                    ? "Your organization environment is fully provisioned. You can adjust any settings below or re-run onboarding."
                                    : "Run the onboarding wizard to send your server, template, and security preferences for 24-48h setup."}
                        </p>
                    </div>
                </div>
                {organization.capabilities?.canManagePolicies && (
                    <Button asChild size="sm" variant="outline">
                        <Link href={`/org/${organization.slug}/onboarding`}>
                            {onboardingStatus === "NEEDS_SETUP" ? "Start setup wizard" : "Update onboarding request"}
                        </Link>
                    </Button>
                )}
            </Section>

            <form onSubmit={handleSave}>
                <Section label="Identity & tailored defaults" bodyClassName="space-y-4 p-5">
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <Field label="Organization name">
                            <Input
                                disabled={!organization.capabilities?.canManagePolicies}
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                            />
                        </Field>
                        <Field label="Verified domain">
                            <Input
                                disabled={!organization.capabilities?.canManagePolicies}
                                value={domain}
                                onChange={(e) => setDomain(e.target.value)}
                                placeholder="acme-bio.com"
                                className="font-mono text-xs"
                            />
                        </Field>
                        <Field label="Compliance profile">
                            <NativeSelect
                                aria-label="Compliance profile"
                                disabled={!organization.capabilities?.canManagePolicies}
                                value={complianceProfile}
                                onChange={(e) => setComplianceProfile(e.target.value)}
                            >
                                {COMPLIANCE_PROFILES.map((p) => (
                                    <option key={p} value={p}>{p}</option>
                                ))}
                            </NativeSelect>
                        </Field>
                        <div className="grid grid-cols-2 gap-3">
                            <Field label="Region">
                                <NativeSelect
                                    aria-label="Region"
                                    disabled={!organization.capabilities?.canManagePolicies}
                                    value={region}
                                    onChange={(e) => setRegion(e.target.value as typeof REGIONS[number])}
                                >
                                    {REGIONS.map((r) => (
                                        <option key={r} value={r}>{r}</option>
                                    ))}
                                </NativeSelect>
                            </Field>
                            <Field label="Default requirement ID prefix">
                                <Input
                                    disabled={!organization.capabilities?.canManagePolicies}
                                    maxLength={24}
                                    value={idPrefix}
                                    onChange={(e) => setIdPrefix(e.target.value.toUpperCase())}
                                    className="font-mono"
                                />
                            </Field>
                        </div>
                        {complianceProfile === "Custom" && (
                            <Field label="Custom compliance / engineering framework">
                                <Input
                                    disabled={!organization.capabilities?.canManagePolicies}
                                    value={customComplianceProfile}
                                    onChange={(e) => setCustomComplianceProfile(e.target.value)}
                                    placeholder="e.g. DO-178C, ISO 26262, FedRAMP Moderate, Internal QMS SOP"
                                />
                            </Field>
                        )}
                        <Field label="Additional / per-document ID prefixes (optional)">
                            <Input
                                disabled={!organization.capabilities?.canManagePolicies}
                                value={customPrefixNotes}
                                onChange={(e) => setCustomPrefixNotes(e.target.value)}
                                placeholder="e.g. URS: BIO-URS, FRS: SYS-FRS, DSW: ARCH-DSW, IQ/OQ: VAL"
                            />
                        </Field>
                    </div>
                    {organization.capabilities?.canManagePolicies && (
                        <div className="flex justify-end">
                            <Button type="submit" disabled={saving}>
                                {saving ? "Saving..." : "Save profile"}
                            </Button>
                        </div>
                    )}
                </Section>
            </form>

            <Section id="plan" label="Plan & seats" bodyClassName="flex flex-wrap items-center justify-between gap-4 p-5">
                <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-medium">{billing?.planTier || "TRIAL"}</span>
                        <StatusBadge tone={billing?.status === "ACTIVE" || billing?.status === "MANUAL" ? "success" : billing?.status === "PAST_DUE" ? "warning" : "neutral"}>
                            {billing?.status || "TRIALING"}
                        </StatusBadge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                        Using {activeSeats} of {billing?.seatLimit ?? 10} seats.
                        {checkoutHref ? " Upgrade or manage billing below." : " Self-serve checkout activates once billing approval finishes."}
                    </p>
                </div>
                {checkoutHref && organization.capabilities?.canManagePolicies && (
                    <Button asChild size="sm" variant="outline">
                        <a href={checkoutHref} target="_blank" rel="noreferrer">Upgrade plan</a>
                    </Button>
                )}
            </Section>
        </div>
    );
}
