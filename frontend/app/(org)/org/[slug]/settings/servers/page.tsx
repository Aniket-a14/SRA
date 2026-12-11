"use client";

import React, { useState } from "react";
import { useParams } from "next/navigation";
import { Loader2, Server } from "lucide-react";
import { toast } from "sonner";
import { OrgSettingsShell } from "@/components/org/org-settings-shell";
import { Field, Loading, Section } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import { describeDedicatedServer, orgBillingHref } from "@/lib/dedicated-server";
import Link from "next/link";
import type { OrgEmbeddingMode, OrganizationRecord } from "@/types/organization";

const EMBEDDING_MODES: Array<{ value: OrgEmbeddingMode; label: string; description: string }> = [
    {
        value: "lexical_only",
        label: "Keyword search only (default)",
        description: "Nothing is sent to an outside indexing service.",
    },
    {
        value: "zero_third_party_tei",
        label: "Private indexing server",
        description: "Search by meaning on a server you run, or one set up for your organization. Nothing goes to an outside service.",
    },
    {
        value: "org_byok_openai",
        label: "Your OpenAI key",
        description: "Search by meaning using your shared OpenAI key. Document text is sent to OpenAI.",
    },
    {
        value: "org_byok_gemini",
        label: "Your Gemini key",
        description: "Search by meaning using your shared Gemini key. Document text is sent to Google. On Google's free tier, Google may use it to improve its products.",
    },
    {
        value: "platform_hybrid",
        label: "SRA shared indexing",
        description: "Search by meaning with nothing to set up. Document text is sent to Cloudflare.",
    },
];

export function indexingServerStatus(status: string, ownUrl?: string | null, managedUrl?: string | null): string {
    if (status === "SUSPENDED") return "The indexing server for your organization is paused.";
    if (ownUrl) return "Your indexing server is saved and in use.";
    if (managedUrl) return "The indexing server set up for your organization is in use.";
    return "No indexing server is set up yet. Until then, search uses keywords only.";
}

export default function OrgServersSettingsPage() {
    const params = useParams<{ slug: string }>();
    const { organization, organizations, loading, refresh } = useOrganizationDetail(params?.slug);

    return (
        <OrgSettingsShell
            organization={organization}
            organizations={organizations}
            title="Servers & search indexing"
            subtitle="Configure where semantic document indexing runs and verify your private server connection."
        >
            {loading || !organization ? (
                <Loading label="Loading server configuration" />
            ) : (
                <OrgServersForm key={organization.id} organization={organization} refresh={refresh} />
            )}
        </OrgSettingsShell>
    );
}

export function OrgServersForm({
    organization,
    refresh,
}: {
    organization: OrganizationRecord;
    refresh: (opts?: { silent?: boolean }) => Promise<void>;
}) {
    const authFetch = useAuthFetch();
    const embPolicy = organization.policies?.embeddings;
    const [embeddingMode, setEmbeddingMode] = useState<OrgEmbeddingMode>(embPolicy?.mode ?? "lexical_only");
    const [privateTeiUrl, setPrivateTeiUrl] = useState(embPolicy?.privateTeiUrl ?? "");
    const [newPrivateTeiToken, setNewPrivateTeiToken] = useState("");
    const [clearPrivateTeiToken, setClearPrivateTeiToken] = useState(false);
    const [probeResult, setProbeResult] = useState<string | null>(null);
    const [testing, setTesting] = useState(false);
    const [saving, setSaving] = useState(false);

    const provisioningStatus = embPolicy?.provisioningStatus ?? "PENDING_DEDICATED_TEI";

    const handleTestConnection = async () => {
        setTesting(true);
        setProbeResult(null);
        try {
            const res = await authFetch(ORG_ENDPOINTS.testTei(organization.slug), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...(privateTeiUrl.trim() ? { url: privateTeiUrl.trim() } : {}),
                    ...(newPrivateTeiToken.trim() ? { token: newPrivateTeiToken.trim() } : {}),
                }),
            });
            const data = await readApiJson<{ reachable: boolean; httpStatus: number | null; latencyMs: number; endpointHost: string }>(res);
            if (data.reachable) {
                setProbeResult(`Reachable at ${data.endpointHost} (${data.latencyMs}ms)`);
                toast.success("Indexing server reachable");
            } else {
                setProbeResult(`Unreachable (${data.httpStatus ? `HTTP ${data.httpStatus}` : "timeout"})`);
                toast.error("Indexing server did not respond");
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Could not reach indexing server";
            setProbeResult(msg);
            toast.error(msg);
        } finally {
            setTesting(false);
        }
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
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
                            allowThirdPartyEmbeddings: embeddingMode === "platform_hybrid" || embeddingMode === "org_byok_openai" || embeddingMode === "org_byok_gemini",
                        },
                    },
                }),
            });
            await readApiJson(res);
            toast.success("Indexing choice saved");
            setNewPrivateTeiToken("");
            setClearPrivateTeiToken(false);
            await refresh({ silent: true });
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to save indexing choice");
        } finally {
            setSaving(false);
        }
    };

    const dedicatedServer = describeDedicatedServer(organization);

    return (
        <form onSubmit={handleSave}>
            <Section id="indexing" label="Search indexing" bodyClassName="space-y-5 p-5">
                {dedicatedServer.owned ? (
                    <p role="status" aria-label="Dedicated indexing server" className="rounded-xl border border-border bg-muted/30 px-4 py-3 text-sm">
                        <span className="font-medium">Dedicated indexing server: {dedicatedServer.regionLabel}.</span> {dedicatedServer.text}
                    </p>
                ) : (
                    <p className="text-xs text-muted-foreground">
                        Want a server we run for you?{" "}
                        {organization.billing?.status === "MANUAL"
                            ? "Your plan is managed by our team, so contact us to add one."
                            : <>Add a dedicated indexing server in <Link href={orgBillingHref(organization.slug)} className="underline underline-offset-2">Billing</Link>.</>}{" "}
                        Running your own is free: choose &ldquo;Private indexing server&rdquo; below.
                    </p>
                )}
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
                                    onChange={() => setEmbeddingMode(option.value)}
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
                    <div className="space-y-4 rounded-xl border border-border p-4">
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <Field label="Server address (HTTPS)">
                                <Input
                                    type="url"
                                    aria-label="Server address"
                                    disabled={!organization.capabilities?.canManagePolicies}
                                    value={privateTeiUrl}
                                    onChange={(e) => setPrivateTeiUrl(e.target.value)}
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
                        {organization.capabilities?.canManagePolicies && (
                            <div className="flex flex-wrap items-center gap-3">
                                <Button type="button" variant="outline" size="sm" disabled={testing} onClick={() => void handleTestConnection()}>
                                    {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Server className="h-3.5 w-3.5" />}
                                    Test connection
                                </Button>
                                {probeResult && <span className="text-xs text-muted-foreground">{probeResult}</span>}
                            </div>
                        )}
                    </div>
                )}

                {organization.capabilities?.canManagePolicies && (
                    <div className="flex justify-end">
                        <Button type="submit" disabled={saving}>Save indexing choice</Button>
                    </div>
                )}
            </Section>
        </form>
    );
}
