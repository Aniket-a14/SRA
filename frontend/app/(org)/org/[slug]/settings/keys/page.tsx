"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { OrgSettingsShell } from "@/components/org/org-settings-shell";
import { Loading, NativeSelect, Section, StatusBadge } from "@/components/org/ui";
import { PROVIDER_LABELS } from "@/components/provider-key-manager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { OrganizationRecord, OrgProviderKeySummary } from "@/types/organization";

const PROVIDERS = ["GEMINI", "OPENAI", "CLAUDE", "GROK", "GROQ"] as const;

const providerName = (provider: string) =>
    PROVIDER_LABELS[provider as keyof typeof PROVIDER_LABELS] ?? provider;

export default function OrgAiKeysSettingsPage() {
    const params = useParams<{ slug: string }>();
    const { organization, organizations, loading, refresh } = useOrganizationDetail(params?.slug);

    return (
        <OrgSettingsShell
            organization={organization}
            organizations={organizations}
            title="AI keys & provider rules"
            subtitle="Manage encrypted shared AI provider keys and control whether members can use personal keys."
        >
            {loading || !organization ? (
                <Loading label="Loading AI keys" />
            ) : (
                <OrgAiKeysForm key={organization.id} organization={organization} refresh={refresh} />
            )}
        </OrgSettingsShell>
    );
}

function OrgAiKeysForm({
    organization,
    refresh,
}: {
    organization: OrganizationRecord;
    refresh: (opts?: { silent?: boolean }) => Promise<void>;
}) {
    const authFetch = useAuthFetch();
    const [keys, setKeys] = useState<OrgProviderKeySummary[]>([]);
    const [newKeyProvider, setNewKeyProvider] = useState<string>("GEMINI");
    const [newKeyValue, setNewKeyValue] = useState("");
    const [newKeyLabel, setNewKeyLabel] = useState("");
    const [preferredProviders, setPreferredProviders] = useState<string[]>(
        organization.policies?.preferredProviders || ["GEMINI", "OPENAI"]
    );
    const [requireOrgKeys, setRequireOrgKeys] = useState(
        Boolean(organization.policies?.requireOrgProviderKeys)
    );
    const [saving, setSaving] = useState(false);

    const loadKeys = useCallback(async () => {
        if (!organization.capabilities?.canManageKeys) return;
        const res = await authFetch(ORG_ENDPOINTS.keys(organization.slug));
        const data = await readApiJson<{ keys: OrgProviderKeySummary[] }>(res).catch(() => ({ keys: [] }));
        setKeys(data.keys || []);
    }, [organization, authFetch]);

    useEffect(() => {
        void Promise.resolve().then(() => loadKeys());
    }, [loadKeys]);

    const handleSaveKey = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!newKeyValue.trim()) return;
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
            toast.success(`Saved shared ${providerName(newKeyProvider)} key`);
            setNewKeyValue("");
            setNewKeyLabel("");
            await loadKeys();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save organization key");
        } finally {
            setSaving(false);
        }
    };

    const handleDeleteKey = async (provider: string) => {
        setSaving(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.deleteKey(organization.slug, provider), { method: "DELETE" });
            await readApiJson(res);
            toast.success(`Removed shared ${providerName(provider)} key`);
            await loadKeys();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not remove key");
        } finally {
            setSaving(false);
        }
    };

    const handleSavePolicy = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.detail(organization.slug), {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    policies: {
                        preferredProviders,
                        requireOrgProviderKeys: requireOrgKeys,
                    },
                }),
            });
            await readApiJson(res);
            toast.success("AI key rules updated");
            await refresh({ silent: true });
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not save AI key rules");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-8">
            <Section id="shared-keys" label="Shared AI keys" bodyClassName="space-y-4 p-5">
                {!organization.capabilities?.canManageKeys ? (
                    <p className="text-sm text-muted-foreground">Only organization owners and admins can manage shared AI keys.</p>
                ) : (
                    <>
                        <p className="text-xs text-muted-foreground">
                            Keys are encrypted at rest with AES-256-GCM and exposed automatically inside every member&apos;s model selector on organization projects and documents.
                        </p>
                        <form onSubmit={handleSaveKey} className="space-y-2">
                            <div className="grid grid-cols-3 gap-2">
                                <NativeSelect aria-label="AI provider" value={newKeyProvider} onChange={(e) => setNewKeyProvider(e.target.value)}>
                                    {PROVIDERS.map((p) => (
                                        <option key={p} value={p}>{providerName(p)}</option>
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
                                <p className="pt-3 text-sm text-muted-foreground">No shared keys saved yet.</p>
                            ) : (
                                keys.map((k) => (
                                    <div key={k.id} className="flex items-center justify-between gap-3 py-3">
                                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                                            <StatusBadge>{providerName(k.provider)}</StatusBadge>
                                            <span className="truncate font-mono text-xs text-muted-foreground">{k.maskedKey}</span>
                                            {k.label && <span className="text-xs text-muted-foreground">({k.label})</span>}
                                            {Array.isArray(k.availableModels) && (
                                                <StatusBadge tone="success">{k.availableModels.length} models</StatusBadge>
                                            )}
                                        </div>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            disabled={saving}
                                            onClick={() => handleDeleteKey(k.provider)}
                                            aria-label={`Remove ${providerName(k.provider)} key`}
                                            className="text-muted-foreground hover:text-destructive"
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </div>
                                ))
                            )}
                        </div>
                    </>
                )}
            </Section>

            <form onSubmit={handleSavePolicy}>
                <Section label="Provider preferences & enforcement" bodyClassName="space-y-4 p-5">
                    <div>
                        <div className="mb-2 text-sm font-medium">Allowed / preferred AI providers</div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                            {PROVIDERS.map((p) => {
                                const checked = preferredProviders.includes(p);
                                return (
                                    <label key={p} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs">
                                        <input
                                            type="checkbox"
                                            disabled={!organization.capabilities?.canManagePolicies}
                                            className="h-3.5 w-3.5 accent-foreground"
                                            checked={checked}
                                            onChange={() =>
                                                setPreferredProviders((prev) =>
                                                    prev.includes(p)
                                                        ? (prev.length > 1 ? prev.filter((x) => x !== p) : prev)
                                                        : [...prev, p]
                                                )
                                            }
                                        />
                                        <span>{providerName(p)}</span>
                                    </label>
                                );
                            })}
                        </div>
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-sm">
                        <input
                            type="checkbox"
                            disabled={!organization.capabilities?.canManagePolicies}
                            className="h-4 w-4 accent-foreground"
                            checked={requireOrgKeys}
                            onChange={(e) => setRequireOrgKeys(e.target.checked)}
                        />
                        Require members to use only the organization&apos;s shared keys
                    </label>
                    {organization.capabilities?.canManagePolicies && (
                        <div className="flex justify-end">
                            <Button type="submit" disabled={saving}>Save key rules</Button>
                        </div>
                    )}
                </Section>
            </form>
        </div>
    );
}
