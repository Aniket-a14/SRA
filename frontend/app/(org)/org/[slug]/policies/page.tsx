"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { describeAction, Field, Loading, NativeSelect, Section, StatusBadge } from "@/components/org/ui";
import { PROVIDER_LABELS } from "@/components/provider-key-manager";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuthFetch } from "@/lib/hooks";
import { listFormatSpecs } from "@/lib/formats";
import { ORG_ENDPOINTS, readApiJson, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail, useOrgQuery } from "@/lib/use-org-portal";
import type {
    DocumentTemplateRecord,
    OrgAuditLogEntry,
    OrgEmbeddingMode,
    OrganizationRecord,
    OrgProviderKeySummary,
    OrgRole,
} from "@/types/organization";

const POLICY_CATEGORIES = ["URS", "FRS", "DS", "IQ", "OQ", "PQ", "SRS"] as const;
const PROVIDERS = ["GEMINI", "OPENAI", "CLAUDE", "GROK", "GROQ"] as const;
const EMBEDDING_MODES: Array<{ value: OrgEmbeddingMode; label: string; description: string }> = [
    {
        value: "lexical_only",
        label: "Keyword search only (default)",
        description: "Nothing is sent to an outside indexing service."
    },
    {
        value: "zero_third_party_tei",
        label: "Private indexing server",
        description: "Search by meaning on a server you run, or one set up for your organization. Nothing goes to an outside service."
    },
    {
        value: "org_byok_openai",
        label: "Your OpenAI key",
        description: "Search by meaning using the shared OpenAI key above. Document text is sent to OpenAI."
    },
    {
        value: "platform_hybrid",
        label: "SRA shared indexing",
        description: "Search by meaning with nothing to set up. Document text is sent to outside indexing services."
    }
];

const providerName = (provider: string) =>
    PROVIDER_LABELS[provider as keyof typeof PROVIDER_LABELS] ?? provider;

/**
 * Read from the saved server addresses, not from the status alone: the backend also reports
 * ACTIVE for the OpenAI and shared modes, which have no indexing server at all.
 */
function indexingServerStatus(status: string, ownUrl?: string | null, managedUrl?: string | null): string {
    if (status === "SUSPENDED") return "The indexing server for your organization is paused.";
    if (ownUrl) return "Your indexing server is saved and in use.";
    if (managedUrl) return "The indexing server set up for your organization is in use.";
    return "No indexing server is set up yet. Until then, search uses keywords only.";
}

export default function OrgPoliciesKeysAuditPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const { organization, organizations, loading, refresh } = useOrganizationDetail(slug);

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
                <OrgPoliciesForms key={organization.id} organization={organization} refresh={refresh} />
            )}
        </OrgPortalShell>
    );
}

function OrgPoliciesForms({
    organization,
    refresh,
}: {
    organization: OrganizationRecord;
    refresh: () => Promise<void>;
}) {
    const authFetch = useAuthFetch();

    const [draftDefaultChoice, setDraftDefaultChoice] = useState<string | null>(null);
    const [draftRequireOrgKeys, setRequireOrgKeys] = useState<boolean | null>(null);
    const [draftCategoryApprovers, setCategoryApprovers] = useState<Record<string, OrgRole>>({});
    const [keys, setKeys] = useState<OrgProviderKeySummary[]>([]);
    const [auditLogs, setAuditLogs] = useState<OrgAuditLogEntry[]>([]);

    const { data: templatesData } = useOrgQuery<{ templates: DocumentTemplateRecord[] }>(
        organization?.id
            ? TEMPLATE_ENDPOINTS.list(`?organizationId=${encodeURIComponent(organization.id)}&includeSystem=true`)
            : null
    );
    const allTemplates = templatesData?.templates || [];
    const orgTemplates = allTemplates.filter((t) => !t.isSystem);
    const builtinFormats = listFormatSpecs(true);

    const savedDefaultTemplateId = organization?.policies?.defaultTemplateId || null;
    const savedDefaultFormatId = String(organization?.policies?.defaultFormatId || "ieee830");
    const defaultChoice = draftDefaultChoice ?? (savedDefaultTemplateId ? `tpl:${savedDefaultTemplateId}` : savedDefaultFormatId);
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
    const [draftEmbeddingMode, setDraftEmbeddingMode] = useState<OrgEmbeddingMode | null>(null);
    const [draftPrivateTeiUrl, setDraftPrivateTeiUrl] = useState<string | null>(null);
    const [newPrivateTeiToken, setNewPrivateTeiToken] = useState("");
    const [clearPrivateTeiToken, setClearPrivateTeiToken] = useState(false);
    const [saving, setSaving] = useState(false);

    const embPolicy = organization?.policies?.embeddings;
    const embeddingMode: OrgEmbeddingMode = draftEmbeddingMode ?? embPolicy?.mode ?? "lexical_only";
    const privateTeiUrl = draftPrivateTeiUrl ?? embPolicy?.privateTeiUrl ?? "";
    const provisioningStatus = embPolicy?.provisioningStatus ?? "PENDING_DEDICATED_TEI";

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
            const isTemplateChoice = defaultChoice.startsWith("tpl:");
            const nextDefaultTemplateId = isTemplateChoice ? defaultChoice.slice(4) : null;
            const nextDefaultFormatId = isTemplateChoice ? savedDefaultFormatId : defaultChoice;
            const res = await authFetch(ORG_ENDPOINTS.detail(organization.slug), {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    policies: {
                        defaultFormatId: nextDefaultFormatId,
                        defaultTemplateId: nextDefaultTemplateId,
                        requireOrgProviderKeys: requireOrgKeys,
                        baselineRulesByCategory,
                    },
                }),
            });
            await readApiJson(res);
            toast.success("Policy saved");
            setDraftDefaultChoice(null);
            setRequireOrgKeys(null);
            setCategoryApprovers({});
            await refresh();
            await loadGovernanceData();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save policies");
        } finally {
            setSaving(false);
        }
    };

    const handleSaveEmbeddings = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!organization) return;
        setSaving(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.detail(organization.slug), {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    policies: {
                        embeddings: {
                            mode: embeddingMode,
                            privateTeiUrl: privateTeiUrl.trim() ? privateTeiUrl.trim() : null,
                            ...(newPrivateTeiToken.trim() ? { privateTeiToken: newPrivateTeiToken.trim() } : {}),
                            ...(clearPrivateTeiToken ? { clearPrivateTeiToken: true } : {}),
                            allowThirdPartyEmbeddings: embeddingMode === "platform_hybrid" || embeddingMode === "org_byok_openai",
                        },
                    },
                }),
            });
            await readApiJson(res);
            toast.success("Indexing choice saved");
            setNewPrivateTeiToken("");
            setClearPrivateTeiToken(false);
            setDraftEmbeddingMode(null);
            setDraftPrivateTeiUrl(null);
            await refresh();
            await loadGovernanceData();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save the indexing choice");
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
            toast.success(`Saved the shared ${providerName(newKeyProvider)} key`);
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
            toast.success(`Removed the shared ${providerName(provider)} key`);
            await loadGovernanceData();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not delete key");
        } finally {
            setSaving(false);
        }
    };

    const checkoutBase = (process.env.NEXT_PUBLIC_DODO_ORG_MONTHLY_URL || "").trim();
    const checkoutHref = checkoutBase && checkoutBase.startsWith("https://")
        ? `${checkoutBase}${checkoutBase.includes("?") ? "&" : "?"}metadata_organizationId=${encodeURIComponent(organization.id)}&metadata_organizationSlug=${encodeURIComponent(organization.slug)}`
        : null;
    const billing = organization.billing;
    const activeSeats = (organization._count?.members ?? 0) + (organization.invites?.length ?? 0);

    return (
        <div className="space-y-8">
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
                        <a href={checkoutHref} target="_blank" rel="noreferrer">
                            Upgrade plan
                        </a>
                    </Button>
                )}
            </Section>

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
                        <form id="standards" onSubmit={handleSavePolicies}>
                            <Section label="Standards and approval" bodyClassName="space-y-5 p-5">
                                <Field label="Default format or template">
                                    <NativeSelect
                                        aria-label="Default format"
                                        disabled={!organization.capabilities?.canManagePolicies}
                                        value={defaultChoice}
                                        onChange={(e) => setDraftDefaultChoice(e.target.value)}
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
                                                <option key={fmt.id} value={fmt.id}>
                                                    {fmt.name}
                                                </option>
                                            ))}
                                        </optgroup>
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
                                </fieldset>

                                {organization.capabilities?.canManagePolicies && (
                                    <div className="flex justify-end">
                                        <Button type="submit" disabled={saving}>Save policy</Button>
                                    </div>
                                )}
                            </Section>
                        </form>

                        <Section id="shared-keys" label="Shared AI keys">
                            {!organization.capabilities?.canManageKeys ? (
                                <p className="text-sm text-muted-foreground">Only organization owners and admins can manage shared AI keys.</p>
                            ) : (
                                <div className="space-y-4">
                                    <p className="text-xs text-muted-foreground">
                                        Active shared keys appear automatically in every document creator&apos;s model picker for organization projects.
                                    </p>
                                    <form onSubmit={handleSaveKey} className="space-y-2">
                                        <div className="grid grid-cols-3 gap-2">
                                            <NativeSelect
                                                aria-label="AI provider"
                                                value={newKeyProvider}
                                                onChange={(e) => setNewKeyProvider(e.target.value)}
                                            >
                                                {PROVIDERS.map((p) => (
                                                    <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>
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
                                                        <StatusBadge>{providerName(k.provider)}</StatusBadge>
                                                        <span className="truncate font-mono text-xs text-muted-foreground">{k.maskedKey}</span>
                                                        {k.label && <span className="truncate text-xs text-muted-foreground">({k.label})</span>}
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
                                </div>
                            )}
                        </Section>
                    </div>

                    <form id="indexing" onSubmit={handleSaveEmbeddings}>
                        <Section label="Search indexing" bodyClassName="space-y-5 p-5">
                            <p className="text-sm text-muted-foreground">
                                Search and reuse work by indexing your documents. Choose where that happens. Writing a document still uses your AI provider.
                            </p>

                            <fieldset className="space-y-2.5">
                                <legend className="text-sm font-medium">Where documents are indexed</legend>
                                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                                    {EMBEDDING_MODES.map((option) => (
                                        <label
                                            key={option.value}
                                            className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-sm transition-colors ${
                                                embeddingMode === option.value
                                                    ? "border-foreground bg-muted/40"
                                                    : "border-border hover:bg-muted/20"
                                            }`}
                                        >
                                            <input
                                                type="radio"
                                                name="embeddingMode"
                                                value={option.value}
                                                disabled={!organization.capabilities?.canManagePolicies}
                                                checked={embeddingMode === option.value}
                                                onChange={() => setDraftEmbeddingMode(option.value)}
                                                className="mt-1 h-4 w-4 accent-foreground"
                                            />
                                            <span className="space-y-1">
                                                <span className="block font-medium">{option.label}</span>
                                                <span className="block text-xs text-muted-foreground">{option.description}</span>
                                            </span>
                                        </label>
                                    ))}
                                </div>
                            </fieldset>

                            {embeddingMode === "zero_third_party_tei" && (
                                <p role="status" className="rounded-xl border border-border bg-muted/30 px-4 py-3 text-sm">
                                    {indexingServerStatus(provisioningStatus, embPolicy?.privateTeiUrl, embPolicy?.opsManagedTeiUrl)}
                                </p>
                            )}

                            {embeddingMode === "zero_third_party_tei" && (
                                <div className="grid grid-cols-1 gap-4 rounded-xl border border-border p-4 md:grid-cols-2">
                                    <Field label="Server address (HTTPS)">
                                        <Input
                                            type="url"
                                            aria-label="Server address"
                                            disabled={!organization.capabilities?.canManagePolicies}
                                            value={privateTeiUrl}
                                            onChange={(e) => setDraftPrivateTeiUrl(e.target.value)}
                                            placeholder={embPolicy?.opsManagedTeiUrl || "https://indexing.example.com"}
                                            className="font-mono text-xs"
                                        />
                                    </Field>
                                    <Field label="Access token (optional, stored encrypted)">
                                        <div className="space-y-2">
                                            <Input
                                                type="password"
                                                aria-label="Access token"
                                                disabled={!organization.capabilities?.canManagePolicies}
                                                value={newPrivateTeiToken}
                                                onChange={(e) => {
                                                    setNewPrivateTeiToken(e.target.value);
                                                    if (e.target.value) setClearPrivateTeiToken(false);
                                                }}
                                                placeholder={embPolicy?.hasPrivateTeiToken ? `Stored (${embPolicy.maskedTeiToken || "••••••••"})` : "Paste access token"}
                                                className="font-mono text-xs"
                                            />
                                            {embPolicy?.hasPrivateTeiToken && organization.capabilities?.canManagePolicies && (
                                                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                                                    <input
                                                        type="checkbox"
                                                        className="h-3.5 w-3.5 accent-foreground"
                                                        checked={clearPrivateTeiToken}
                                                        onChange={(e) => setClearPrivateTeiToken(e.target.checked)}
                                                    />
                                                    Remove the stored token
                                                </label>
                                            )}
                                        </div>
                                    </Field>
                                </div>
                            )}

                            {organization.capabilities?.canManagePolicies && (
                                <div className="flex justify-end">
                                    <Button type="submit" disabled={saving}>Save indexing choice</Button>
                                </div>
                            )}
                        </Section>
                    </form>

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
                                        <TableHead className="px-5">Item</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {auditLogs.map((log) => (
                                        <TableRow key={log.id}>
                                            <TableCell className="whitespace-nowrap px-5 text-xs text-muted-foreground">
                                                {new Date(log.createdAt).toLocaleString()}
                                            </TableCell>
                                            <TableCell className="text-xs" title={log.action}>{describeAction(log.action)}</TableCell>
                                            <TableCell className="text-xs">{log.user?.email || log.user?.name || "System"}</TableCell>
                                            <TableCell className="px-5 text-xs text-muted-foreground" title={log.resourceId || undefined}>
                                                {describeAction(log.resource)}
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        )}
                    </Section>
        </div>
    );
}
