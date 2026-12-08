"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Field, Loading, NativeSelect, Section, StatusBadge } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { OrgAuditLogEntry, OrgProviderKeySummary, OrgRole } from "@/types/organization";

const POLICY_CATEGORIES = ["URS", "FRS", "DS", "IQ", "OQ", "PQ", "SRS"] as const;
const PROVIDERS = ["GEMINI", "OPENAI", "CLAUDE", "GROK", "GROQ"] as const;

export default function OrgPoliciesKeysAuditPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const authFetch = useAuthFetch();
    const { organization, organizations, loading, refresh } = useOrganizationDetail(slug);

    const [draftFormatId, setDefaultFormatId] = useState<string | null>(null);
    const [draftRequireOrgKeys, setRequireOrgKeys] = useState<boolean | null>(null);
    const [draftCategoryApprovers, setCategoryApprovers] = useState<Record<string, OrgRole>>({});
    const [keys, setKeys] = useState<OrgProviderKeySummary[]>([]);
    const [auditLogs, setAuditLogs] = useState<OrgAuditLogEntry[]>([]);

    const defaultFormatId = draftFormatId ?? String(organization?.policies?.defaultFormatId || "ieee830");
    const requireOrgKeys = draftRequireOrgKeys ?? Boolean(organization?.policies?.requireOrgProviderKeys);
    const categoryApprovers: Record<string, OrgRole> = {
        ...Object.fromEntries(
            POLICY_CATEGORIES.flatMap((cat) => {
                const role = organization?.policies?.baselineRulesByCategory?.[cat]?.requiredApproverRole;
                return role ? [[cat, role]] : [];
            })
        ),
        ...draftCategoryApprovers,
    };

    const [newKeyProvider, setNewKeyProvider] = useState<string>("GEMINI");
    const [newKeyValue, setNewKeyValue] = useState("");
    const [newKeyLabel, setNewKeyLabel] = useState("");
    const [saving, setSaving] = useState(false);

    const loadGovernanceData = useCallback(async () => {
        if (!organization?.slug) return;
        const [keysRes, logsRes] = await Promise.all([
            organization.capabilities?.canManageKeys
                ? authFetch(ORG_ENDPOINTS.keys(organization.slug))
                : Promise.resolve(null),
            organization.capabilities?.canViewAuditLogs
                ? authFetch(ORG_ENDPOINTS.auditLogs(organization.slug, "?limit=100"))
                : Promise.resolve(null),
        ]);
        if (keysRes) {
            const kd = await readApiJson<{ keys: OrgProviderKeySummary[] }>(keysRes).catch(() => ({ keys: [] }));
            setKeys(kd.keys || []);
        }
        if (logsRes) {
            const ld = await readApiJson<{ logs: OrgAuditLogEntry[] }>(logsRes).catch(() => ({ logs: [] }));
            setAuditLogs(ld.logs || []);
        }
    }, [organization, authFetch]);

    useEffect(() => {
        void Promise.resolve().then(() => loadGovernanceData());
    }, [loadGovernanceData]);

    const handleSavePolicies = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!organization) return;
        setSaving(true);
        try {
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
                        ...(organization.policies || {}),
                        defaultFormatId,
                        requireOrgProviderKeys: requireOrgKeys,
                        baselineRulesByCategory,
                    },
                }),
            });
            await readApiJson(res);
            toast.success("Organization governance policies saved");
            await refresh();
            await loadGovernanceData();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save policies");
        } finally {
            setSaving(false);
        }
    };

    const handleSaveKey = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!organization || !newKeyValue.trim()) return;
        setSaving(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.keys(organization.slug), {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    provider: newKeyProvider,
                    apiKey: newKeyValue.trim(),
                    ...(newKeyLabel.trim() ? { label: newKeyLabel.trim() } : {}),
                }),
            });
            await readApiJson(res);
            toast.success(`Saved shared ${newKeyProvider} organization key`);
            setNewKeyValue("");
            setNewKeyLabel("");
            await loadGovernanceData();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save organization key");
        } finally {
            setSaving(false);
        }
    };

    const handleDeleteKey = async (provider: string) => {
        if (!organization) return;
        setSaving(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.deleteKey(organization.slug, provider), { method: "DELETE" });
            await readApiJson(res);
            toast.success(`Removed ${provider} organization key`);
            await loadGovernanceData();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete key");
        } finally {
            setSaving(false);
        }
    };

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="Policies & audit"
            subtitle="Who can approve each document type, the shared AI keys, and the audit trail."
        >
            {loading || !organization ? (
                <Loading label="Loading policies" />
            ) : (
                <div className="space-y-8">
                    <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
                        <form onSubmit={handleSavePolicies}>
                            <Section label="Standards and approval" bodyClassName="space-y-5 p-5">
                                <Field label="Default format">
                                    <NativeSelect
                                        disabled={!organization.capabilities?.canManagePolicies}
                                        value={defaultFormatId}
                                        onChange={(e) => setDefaultFormatId(e.target.value)}
                                    >
                                        <option value="ieee830">IEEE 830</option>
                                        <option value="iso29148">ISO/IEC/IEEE 29148</option>
                                        <option value="volere">Volere Shell</option>
                                        <option value="agile-prd">Agile PRD</option>
                                        <option value="urs">GxP URS</option>
                                        <option value="frs">Functional Spec (FRS)</option>
                                    </NativeSelect>
                                </Field>
                                <label className="flex cursor-pointer items-center gap-2 text-sm">
                                    <input
                                        type="checkbox"
                                        className="h-4 w-4 accent-foreground"
                                        disabled={!organization.capabilities?.canManagePolicies}
                                        checked={requireOrgKeys}
                                        onChange={(e) => setRequireOrgKeys(e.target.checked)}
                                    />
                                    Require the organization&apos;s shared keys
                                </label>

                                <fieldset>
                                    <legend className="mb-2 text-sm font-medium">Lowest role that can approve a baseline</legend>
                                    <div className="divide-y divide-border rounded-xl border border-border">
                                        {POLICY_CATEGORIES.map((cat) => (
                                            <label key={cat} className="flex items-center justify-between gap-3 px-4 py-2">
                                                <span className="font-mono text-xs">{cat}</span>
                                                <NativeSelect
                                                    disabled={!organization.capabilities?.canManagePolicies}
                                                    value={categoryApprovers[cat] || "APPROVER"}
                                                    onChange={(e) => setCategoryApprovers((prev) => ({ ...prev, [cat]: e.target.value as OrgRole }))}
                                                    className="h-8 w-40 font-mono text-xs"
                                                >
                                                    <option value="APPROVER">APPROVER</option>
                                                    <option value="STANDARDS_ARCHITECT">ARCHITECT</option>
                                                    <option value="ADMIN">ADMIN</option>
                                                    <option value="OWNER">OWNER</option>
                                                </NativeSelect>
                                            </label>
                                        ))}
                                    </div>
                                </fieldset>

                                {organization.capabilities?.canManagePolicies && (
                                    <div className="flex justify-end">
                                        <Button type="submit" disabled={saving}>Save policy</Button>
                                    </div>
                                )}
                            </Section>
                        </form>

                        <Section label="Shared AI keys">
                            {!organization.capabilities?.canManageKeys ? (
                                <p className="text-sm text-muted-foreground">Only organization owners and admins can manage shared AI keys.</p>
                            ) : (
                                <div className="space-y-4">
                                    <form onSubmit={handleSaveKey} className="space-y-2">
                                        <div className="grid grid-cols-3 gap-2">
                                            <NativeSelect
                                                aria-label="AI provider"
                                                value={newKeyProvider}
                                                onChange={(e) => setNewKeyProvider(e.target.value)}
                                            >
                                                {PROVIDERS.map((p) => (
                                                    <option key={p} value={p}>{p}</option>
                                                ))}
                                            </NativeSelect>
                                            <Input
                                                aria-label="Key label"
                                                value={newKeyLabel}
                                                onChange={(e) => setNewKeyLabel(e.target.value)}
                                                placeholder="Label (optional)"
                                                className="col-span-2"
                                            />
                                        </div>
                                        <div className="flex gap-2">
                                            <Input
                                                type="password"
                                                aria-label="API key"
                                                value={newKeyValue}
                                                onChange={(e) => setNewKeyValue(e.target.value)}
                                                placeholder="Paste API key"
                                                className="flex-1 font-mono"
                                            />
                                            <Button type="submit" disabled={saving || !newKeyValue.trim()}>Store key</Button>
                                        </div>
                                    </form>
                                    <div className="divide-y divide-border border-t border-border">
                                        {keys.length === 0 ? (
                                            <p className="pt-3 text-sm text-muted-foreground">No shared keys yet. Members use their own keys.</p>
                                        ) : (
                                            keys.map((k) => (
                                                <div key={k.id} className="flex items-center justify-between gap-3 py-2.5">
                                                    <div className="flex min-w-0 items-center gap-2">
                                                        <StatusBadge className="font-mono">{k.provider}</StatusBadge>
                                                        <span className="truncate font-mono text-xs text-muted-foreground">{k.maskedKey}</span>
                                                        {k.label && <span className="truncate text-xs text-muted-foreground">({k.label})</span>}
                                                    </div>
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="icon"
                                                        disabled={saving}
                                                        onClick={() => handleDeleteKey(k.provider)}
                                                        aria-label={`Remove ${k.provider} key`}
                                                        className="text-muted-foreground hover:text-destructive"
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                    </Button>
                                                </div>
                                            ))
                                        )}
                                    </div>
                                </div>
                            )}
                        </Section>
                    </div>

                    <Section label={`Audit trail (${auditLogs.length})`} bodyClassName="">
                        {auditLogs.length === 0 ? (
                            <p className="p-5 text-sm text-muted-foreground">No audit events yet.</p>
                        ) : (
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="px-5">Time</TableHead>
                                        <TableHead>Action</TableHead>
                                        <TableHead>Actor</TableHead>
                                        <TableHead className="px-5">Resource</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {auditLogs.map((log) => (
                                        <TableRow key={log.id}>
                                            <TableCell className="whitespace-nowrap px-5 text-xs text-muted-foreground">
                                                {new Date(log.createdAt).toLocaleString()}
                                            </TableCell>
                                            <TableCell className="font-mono text-xs">{log.action}</TableCell>
                                            <TableCell className="text-xs">{log.user?.email || log.user?.name || "System"}</TableCell>
                                            <TableCell className="px-5 font-mono text-xs text-muted-foreground">
                                                {log.resource}:{log.resourceId || "n/a"}
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        )}
                    </Section>
                </div>
            )}
        </OrgPortalShell>
    );
}
