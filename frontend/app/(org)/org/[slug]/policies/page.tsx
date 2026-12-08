"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Activity, KeyRound, Save, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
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
            title="Policies, Shared Keys & Audit Trail"
            subtitle="Configure category-level baseline approval gates, shared enterprise AI keys, and compliance telemetry."
        >
            {loading || !organization ? (
                <div className="org-card p-6 text-xs text-[var(--org-ink-muted)]">Loading governance controls...</div>
            ) : (
                <div className="space-y-6">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        {/* Governance Policies */}
                        <form onSubmit={handleSavePolicies} className="org-card p-5 space-y-4">
                            <div className="flex items-center justify-between border-b border-[var(--org-border)] pb-3">
                                <h2 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                                    <ShieldCheck className="w-3.5 h-3.5 text-[var(--org-teal)]" />
                                    Standards &amp; Approval Policy
                                </h2>
                                {organization.capabilities?.canManagePolicies && (
                                    <button
                                        type="submit"
                                        disabled={saving}
                                        className="px-3 py-1 rounded text-xs font-semibold bg-[var(--org-accent)] text-white inline-flex items-center gap-1 disabled:opacity-50"
                                    >
                                        <Save className="w-3 h-3" /> Save
                                    </button>
                                )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                <label className="space-y-1 block">
                                    <span className="text-xs font-medium">Default Format Standard</span>
                                    <select
                                        disabled={!organization.capabilities?.canManagePolicies}
                                        value={defaultFormatId}
                                        onChange={(e) => setDefaultFormatId(e.target.value)}
                                        className="w-full px-2.5 py-1.5 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                                    >
                                        <option value="ieee830">IEEE 830</option>
                                        <option value="iso29148">ISO/IEC/IEEE 29148</option>
                                        <option value="volere">Volere Shell</option>
                                        <option value="agile-prd">Agile PRD</option>
                                        <option value="urs">GxP URS</option>
                                        <option value="frs">Functional Spec (FRS)</option>
                                    </select>
                                </label>
                                <label className="flex items-center gap-2 text-xs pt-5 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        disabled={!organization.capabilities?.canManagePolicies}
                                        checked={requireOrgKeys}
                                        onChange={(e) => setRequireOrgKeys(e.target.checked)}
                                    />
                                    <span>Prefer / require organization shared BYOK keys</span>
                                </label>
                            </div>

                            <div className="space-y-2 pt-2 border-t border-[var(--org-border)]">
                                <div className="text-[11px] font-mono uppercase text-[var(--org-ink-muted)]">
                                    Minimum Org Role Required to Approve Baseline by Document Category
                                </div>
                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                    {POLICY_CATEGORIES.map((cat) => (
                                        <label key={cat} className="flex items-center justify-between gap-2 p-2 rounded bg-[var(--org-surface-muted)] border border-[var(--org-border)] text-xs">
                                            <span className="font-mono font-semibold">{cat}</span>
                                            <select
                                                disabled={!organization.capabilities?.canManagePolicies}
                                                value={categoryApprovers[cat] || "APPROVER"}
                                                onChange={(e) => setCategoryApprovers((prev) => ({ ...prev, [cat]: e.target.value as OrgRole }))}
                                                className="text-[11px] font-mono bg-white border border-[var(--org-border)] rounded px-1 py-0.5"
                                            >
                                                <option value="APPROVER">APPROVER</option>
                                                <option value="STANDARDS_ARCHITECT">ARCHITECT</option>
                                                <option value="ADMIN">ADMIN</option>
                                                <option value="OWNER">OWNER</option>
                                            </select>
                                        </label>
                                    ))}
                                </div>
                            </div>
                        </form>

                        {/* Organization Provider Keys */}
                        <div className="org-card p-5 space-y-4">
                            <h2 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5 border-b border-[var(--org-border)] pb-3">
                                <KeyRound className="w-3.5 h-3.5 text-[var(--org-accent)]" />
                                Shared Organization AI Keys
                            </h2>
                            {!organization.capabilities?.canManageKeys ? (
                                <p className="text-xs text-[var(--org-ink-muted)]">Only Organization Owners and Admins can manage shared AI provider credentials.</p>
                            ) : (
                                <>
                                    <form onSubmit={handleSaveKey} className="space-y-2">
                                        <div className="grid grid-cols-3 gap-2">
                                            <select
                                                value={newKeyProvider}
                                                onChange={(e) => setNewKeyProvider(e.target.value)}
                                                className="px-2.5 py-1.5 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                                            >
                                                {PROVIDERS.map((p) => (
                                                    <option key={p} value={p}>{p}</option>
                                                ))}
                                            </select>
                                            <input
                                                value={newKeyLabel}
                                                onChange={(e) => setNewKeyLabel(e.target.value)}
                                                placeholder="Label (optional)"
                                                className="col-span-2 px-2.5 py-1.5 text-xs rounded border border-[var(--org-border)]"
                                            />
                                        </div>
                                        <div className="flex gap-2">
                                            <input
                                                type="password"
                                                value={newKeyValue}
                                                onChange={(e) => setNewKeyValue(e.target.value)}
                                                placeholder="Paste encrypted enterprise API key..."
                                                className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded border border-[var(--org-border)]"
                                            />
                                            <button
                                                type="submit"
                                                disabled={saving || !newKeyValue.trim()}
                                                className="px-3.5 py-1.5 rounded text-xs font-semibold bg-[var(--org-accent)] text-white disabled:opacity-50"
                                            >
                                                Store Key
                                            </button>
                                        </div>
                                    </form>
                                    <div className="divide-y divide-[var(--org-border)] border-t border-[var(--org-border)]">
                                        {keys.length === 0 ? (
                                            <p className="py-3 text-xs text-[var(--org-ink-muted)]">No shared keys configured; members use personal BYOK keys.</p>
                                        ) : (
                                            keys.map((k) => (
                                                <div key={k.id} className="py-2.5 flex items-center justify-between text-xs">
                                                    <div>
                                                        <span className="org-badge text-[10px] mr-2">{k.provider}</span>
                                                        <span className="font-mono text-[var(--org-ink-muted)]">{k.maskedKey}</span>
                                                        {k.label && <span className="ml-2 text-[var(--org-ink-muted)]">({k.label})</span>}
                                                    </div>
                                                    <button
                                                        type="button"
                                                        disabled={saving}
                                                        onClick={() => handleDeleteKey(k.provider)}
                                                        className="text-[var(--org-danger)] p-1 hover:bg-[var(--org-danger-soft)] rounded"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                </div>
                                            ))
                                        )}
                                    </div>
                                </>
                            )}
                        </div>
                    </div>

                    {/* Audit Log Table */}
                    <div className="org-card overflow-hidden">
                        <div className="px-4 py-3 border-b border-[var(--org-border)] bg-[var(--org-surface-muted)] flex items-center gap-2">
                            <Activity className="w-3.5 h-3.5 text-[var(--org-accent)]" />
                            <h2 className="text-xs font-semibold uppercase tracking-wide">Compliance Audit Trail ({auditLogs.length})</h2>
                        </div>
                        {auditLogs.length === 0 ? (
                            <div className="p-6 text-xs text-[var(--org-ink-muted)]">No audit events recorded yet.</div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs border-collapse org-tabular">
                                    <thead className="bg-[var(--org-surface-muted)] text-[11px] font-mono text-[var(--org-ink-muted)] border-b border-[var(--org-border)]">
                                        <tr>
                                            <th className="px-4 py-2 font-medium">Timestamp</th>
                                            <th className="px-4 py-2 font-medium">Action</th>
                                            <th className="px-4 py-2 font-medium">Actor</th>
                                            <th className="px-4 py-2 font-medium">Resource</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--org-border)]">
                                        {auditLogs.map((log) => (
                                            <tr key={log.id} className="hover:bg-[var(--org-surface-muted)]">
                                                <td className="px-4 py-2 font-mono text-[11px] text-[var(--org-ink-muted)] whitespace-nowrap">
                                                    {new Date(log.createdAt).toLocaleString()}
                                                </td>
                                                <td className="px-4 py-2 font-mono font-semibold">{log.action}</td>
                                                <td className="px-4 py-2">{log.user?.email || log.user?.name || "System"}</td>
                                                <td className="px-4 py-2 font-mono text-[11px] text-[var(--org-ink-muted)]">
                                                    {log.resource}:{log.resourceId || "—"}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </OrgPortalShell>
    );
}
