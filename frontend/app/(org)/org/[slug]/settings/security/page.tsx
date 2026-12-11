"use client";

import React, { useState } from "react";
import { useParams } from "next/navigation";
import { toast } from "sonner";
import { OrgSettingsShell } from "@/components/org/org-settings-shell";
import { Field, Loading, NativeSelect, Section } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BUILTIN_SUITE_BLUEPRINTS, listFormatSpecs } from "@/lib/formats";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail, useOrgQuery } from "@/lib/use-org-portal";
import type { DocumentTemplateRecord, OrganizationRecord, OrgRole } from "@/types/organization";

const POLICY_CATEGORIES = ["URS", "FRS", "DS", "IQ", "OQ", "PQ", "SRS"] as const;

export default function OrgSecuritySettingsPage() {
    const params = useParams<{ slug: string }>();
    const { organization, organizations, loading, refresh } = useOrganizationDetail(params?.slug);

    return (
        <OrgSettingsShell
            organization={organization}
            organizations={organizations}
            title="Security, standards & approvals"
            subtitle="Access restrictions, approval roles, pinned workspace standards, and export classification."
        >
            {loading || !organization ? (
                <Loading label="Loading security policy" />
            ) : (
                <OrgSecurityForm key={organization.id} organization={organization} refresh={refresh} />
            )}
        </OrgSettingsShell>
    );
}

function OrgSecurityForm({
    organization,
    refresh,
}: {
    organization: OrganizationRecord;
    refresh: (opts?: { silent?: boolean }) => Promise<void>;
}) {
    const authFetch = useAuthFetch();
    const { data: templatesData } = useOrgQuery<{ templates: DocumentTemplateRecord[] }>(
        organization.id
            ? TEMPLATE_ENDPOINTS.list(`?organizationId=${encodeURIComponent(organization.id)}&includeSystem=true`)
            : null
    );
    const orgTemplates = (templatesData?.templates || []).filter((t) => !t.isSystem);
    const builtinFormats = listFormatSpecs(true);

    const policies = organization.policies || {};
    const savedDefaultTemplateId = policies.defaultTemplateId || null;
    const savedDefaultFormatId = String(policies.defaultFormatId || "ieee830");

    const [defaultChoice, setDefaultChoice] = useState(
        savedDefaultTemplateId ? `tpl:${savedDefaultTemplateId}` : savedDefaultFormatId
    );
    const [defaultSuiteBlueprintId, setDefaultSuiteBlueprintId] = useState(
        policies.defaultSuiteBlueprintId || "gamp5-validation"
    );
    const [pinnedFormatIds, setPinnedFormatIds] = useState<string[]>(
        policies.pinnedFormatIds || ["ieee830", "iso29148", "urs", "frs"]
    );
    const [restrictInvitesToDomain, setRestrictInvitesToDomain] = useState(
        Boolean(policies.security?.restrictInvitesToDomain)
    );
    const [allowSharedKnowledge, setAllowSharedKnowledge] = useState(policies.allowSharedKnowledge !== false);
    const [watermarkExports, setWatermarkExports] = useState(
        Boolean(policies.security?.watermarkExports)
    );
    const [confidentialityLabel, setConfidentialityLabel] = useState(
        policies.security?.confidentialityLabel || `CONFIDENTIAL - ${organization.name.toUpperCase()}`
    );
    const [ssoRequested, setSsoRequested] = useState(Boolean(policies.security?.ssoRequested));
    const [ipAllowlistNotes, setIpAllowlistNotes] = useState(policies.security?.ipAllowlistNotes || "");
    const [categoryApprovers, setCategoryApprovers] = useState<Record<string, OrgRole>>(() =>
        Object.fromEntries(
            POLICY_CATEGORIES.map((cat) => [
                cat,
                policies.baselineRulesByCategory?.[cat]?.requiredApproverRole || "APPROVER",
            ])
        )
    );
    const [saving, setSaving] = useState(false);

    const togglePinned = (id: string) => {
        setPinnedFormatIds((prev) =>
            prev.includes(id)
                ? (prev.length > 1 ? prev.filter((item) => item !== id) : prev)
                : [...prev, id]
        );
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            const isTpl = defaultChoice.startsWith("tpl:");
            const baselineRulesByCategory: Record<string, { requiredApproverRole: OrgRole }> = {};
            for (const cat of POLICY_CATEGORIES) {
                if (categoryApprovers[cat]) {
                    baselineRulesByCategory[cat] = { requiredApproverRole: categoryApprovers[cat] };
                }
            }
            const res = await authFetch(ORG_ENDPOINTS.detail(organization.slug), {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    policies: {
                        defaultFormatId: isTpl ? savedDefaultFormatId : defaultChoice,
                        defaultTemplateId: isTpl ? defaultChoice.slice(4) : null,
                        defaultSuiteBlueprintId: defaultSuiteBlueprintId || null,
                        pinnedFormatIds,
                        baselineRulesByCategory,
                        allowSharedKnowledge,
                        security: {
                            restrictInvitesToDomain,
                            watermarkExports,
                            confidentialityLabel: watermarkExports ? confidentialityLabel.trim() || null : null,
                            ssoRequested,
                            ipAllowlistNotes: ipAllowlistNotes.trim() || null,
                        },
                    },
                }),
            });
            await readApiJson(res);
            toast.success("Security and standard policies saved");
            await refresh({ silent: true });
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save security policies");
        } finally {
            setSaving(false);
        }
    };

    return (
        <form onSubmit={handleSave} className="space-y-8">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
                <Section label="Access & export security" bodyClassName="space-y-4 p-5">
                    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                        <input
                            type="checkbox"
                            disabled={!organization.capabilities?.canManagePolicies}
                            className="mt-1 h-4 w-4 accent-foreground"
                            checked={restrictInvitesToDomain}
                            onChange={(e) => setRestrictInvitesToDomain(e.target.checked)}
                        />
                        <span>
                            <span className="block font-medium">Restrict invites to verified domain</span>
                            <span className="text-xs text-muted-foreground">
                                {organization.domain
                                    ? `Blocks member invites outside @${organization.domain}.`
                                    : "Add a verified domain under General settings to activate domain enforcement."}
                            </span>
                        </span>
                    </label>

                    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                        <input
                            type="checkbox"
                            disabled={!organization.capabilities?.canManagePolicies}
                            className="mt-1 h-4 w-4 accent-foreground"
                            checked={allowSharedKnowledge}
                            onChange={(e) => setAllowSharedKnowledge(e.target.checked)}
                        />
                        <span>
                            <span className="block font-medium">Let drafts learn from shared knowledge</span>
                            <span className="text-xs text-muted-foreground">
                                Drafts here can draw on anonymous passages that other people chose to share. Your own documents are
                                never shared, whichever way this is set.
                            </span>
                        </span>
                    </label>

                    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                        <input
                            type="checkbox"
                            disabled={!organization.capabilities?.canManagePolicies}
                            className="mt-1 h-4 w-4 accent-foreground"
                            checked={watermarkExports}
                            onChange={(e) => setWatermarkExports(e.target.checked)}
                        />
                        <span>
                            <span className="block font-medium">Classification footer on exports</span>
                            <span className="text-xs text-muted-foreground">
                                Stamps exported PDF, DOCX, and Markdown specifications with your confidentiality notice.
                            </span>
                        </span>
                    </label>
                    {watermarkExports && (
                        <Field label="Classification label">
                            <Input
                                disabled={!organization.capabilities?.canManagePolicies}
                                value={confidentialityLabel}
                                onChange={(e) => setConfidentialityLabel(e.target.value)}
                            />
                        </Field>
                    )}

                    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                        <input
                            type="checkbox"
                            disabled={!organization.capabilities?.canManagePolicies}
                            className="mt-1 h-4 w-4 accent-foreground"
                            checked={ssoRequested}
                            onChange={(e) => setSsoRequested(e.target.checked)}
                        />
                        <span>
                            <span className="block font-medium">Enterprise SSO / SAML &amp; IP allowlist</span>
                            <span className="text-xs text-muted-foreground">
                                Capture your Identity Provider or CIDR details for platform ops provisioning.
                            </span>
                        </span>
                    </label>
                    {ssoRequested && (
                        <Field label="SSO / IP allowlist notes">
                            <Input
                                disabled={!organization.capabilities?.canManagePolicies}
                                value={ipAllowlistNotes}
                                onChange={(e) => setIpAllowlistNotes(e.target.value)}
                                placeholder="Okta / Entra tenant, CIDR allowlist..."
                            />
                        </Field>
                    )}
                </Section>

                <Section label="Baseline approval rules" bodyClassName="space-y-4 p-5">
                    <div className="divide-y divide-border rounded-xl border border-border">
                        {POLICY_CATEGORIES.map((cat) => (
                            <label key={cat} className="flex items-center justify-between gap-3 px-4 py-2">
                                <span className="font-mono text-xs">{cat}</span>
                                <NativeSelect
                                    disabled={!organization.capabilities?.canManagePolicies}
                                    value={categoryApprovers[cat] || "APPROVER"}
                                    onChange={(e) => setCategoryApprovers((prev) => ({ ...prev, [cat]: e.target.value as OrgRole }))}
                                    className="h-8 w-44 text-xs"
                                >
                                    <option value="APPROVER">Approver</option>
                                    <option value="STANDARDS_ARCHITECT">Standards architect</option>
                                    <option value="ADMIN">Admin</option>
                                    <option value="OWNER">Owner</option>
                                </NativeSelect>
                            </label>
                        ))}
                    </div>
                </Section>
            </div>

            <Section label="Default format, suite & pinned standards" bodyClassName="space-y-5 p-5">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <Field label="Default format or template">
                        <NativeSelect
                            aria-label="Default format"
                            disabled={!organization.capabilities?.canManagePolicies}
                            value={defaultChoice}
                            onChange={(e) => setDefaultChoice(e.target.value)}
                        >
                            {orgTemplates.length > 0 && (
                                <optgroup label="Company templates">
                                    {orgTemplates.map((tpl) => (
                                        <option key={tpl.id} value={`tpl:${tpl.id}`}>
                                            {tpl.name} ({tpl.category} · v{tpl.version})
                                        </option>
                                    ))}
                                </optgroup>
                            )}
                            <optgroup label="Built-in standards">
                                {builtinFormats.map((fmt) => (
                                    <option key={fmt.id} value={fmt.id}>{fmt.name}</option>
                                ))}
                            </optgroup>
                        </NativeSelect>
                    </Field>
                    <Field label="Default validation suite blueprint">
                        <NativeSelect
                            aria-label="Default suite blueprint"
                            disabled={!organization.capabilities?.canManagePolicies}
                            value={defaultSuiteBlueprintId}
                            onChange={(e) => setDefaultSuiteBlueprintId(e.target.value)}
                        >
                            <option value="">None</option>
                            {BUILTIN_SUITE_BLUEPRINTS.map((bp) => (
                                <option key={bp.id} value={bp.id}>{bp.name}</option>
                            ))}
                        </NativeSelect>
                    </Field>
                </div>

                <div>
                    <div className="mb-2 text-sm font-medium">Pinned built-in standards (shown first across Templates &amp; Documents)</div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {builtinFormats.map((fmt) => (
                            <label key={fmt.id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs">
                                <input
                                    type="checkbox"
                                    disabled={!organization.capabilities?.canManagePolicies}
                                    className="h-3.5 w-3.5 accent-foreground"
                                    checked={pinnedFormatIds.includes(fmt.id)}
                                    onChange={() => togglePinned(fmt.id)}
                                />
                                <span className="truncate">{fmt.name}</span>
                            </label>
                        ))}
                    </div>
                </div>

                {organization.capabilities?.canManagePolicies && (
                    <div className="flex justify-end">
                        <Button type="submit" disabled={saving}>
                            {saving ? "Saving..." : "Save security & standards"}
                        </Button>
                    </div>
                )}
            </Section>
        </form>
    );
}
