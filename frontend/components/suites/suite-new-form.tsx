"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Sparkles } from "lucide-react";
import { Field, NativeSelect, Notice, panelClass, primaryActionClass, secondaryActionClass, StatusBadge } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuthFetch } from "@/lib/hooks";
import { suiteNeedsUpgrade, usePlanUsage } from "@/lib/plan-usage";
import { SuitePlanNotice } from "./suite-plan-notice";
import { readApiJson, SUITE_ENDPOINTS, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { buildModelOptions, type AiProviderEnum } from "@/lib/models";
import type { BlueprintItem } from "./types";

const PROVIDER_MAP: Record<AiProviderEnum, string> = {
    GEMINI: "google",
    OPENAI: "openai",
    CLAUDE: "claude",
    GROK: "grok",
    GROQ: "groq",
};

interface ProviderKeyLite {
    provider: AiProviderEnum;
    isActive: boolean;
    availableModels?: { id: string; label: string }[] | null;
}

interface SuiteNewFormProps {
    organizationId?: string | null;
    defaultBlueprintId?: string | null;
    initialProjectId?: string;
    initialTeamId?: string;
    projects?: Array<{ id: string; name: string }>;
    teams?: Array<{ id: string; name: string }>;
    cancelHref: string;
    onCreated: (suiteId: string) => void;
}

export function SuiteNewForm({
    organizationId = null,
    defaultBlueprintId = null,
    initialProjectId = "",
    initialTeamId = "",
    projects = [],
    teams = [],
    cancelHref,
    onCreated,
}: SuiteNewFormProps) {
    const authFetch = useAuthFetch();
    const [blueprints, setBlueprints] = useState<BlueprintItem[]>([]);
    const [providerKeys, setProviderKeys] = useState<ProviderKeyLite[]>([]);
    const [blueprintId, setBlueprintId] = useState(defaultBlueprintId || "urs-frs-dsw");
    const [name, setName] = useState("");
    const [projectId, setProjectId] = useState(initialProjectId);
    const [teamId, setTeamId] = useState(initialTeamId);
    const [systemBrief, setSystemBrief] = useState("");
    const [generationMode, setGenerationMode] = useState<"ai" | "empty">("ai");
    const [selectedModelKey, setSelectedModelKey] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const { usage } = usePlanUsage(!organizationId);
    const planLocked = suiteNeedsUpgrade(usage, { organizationId, teamId });

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const bpQuery = organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : "";
                const keysUrl = `${process.env.NEXT_PUBLIC_BACKEND_URL}/keys${organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : ""}`;
                const [bpRes, keysRes] = await Promise.all([
                    authFetch(TEMPLATE_ENDPOINTS.blueprints(bpQuery)),
                    authFetch(keysUrl).catch(() => null),
                ]);
                const bpData = await readApiJson<{ blueprints: BlueprintItem[] }>(bpRes);
                if (!cancelled) {
                    const bps = bpData.blueprints || [];
                    setBlueprints(bps);
                    if (bps.length > 0) {
                        setBlueprintId((prev) => {
                            if (defaultBlueprintId && bps.some((b) => b.id === defaultBlueprintId)) return defaultBlueprintId;
                            if (bps.some((b) => b.id === prev)) return prev;
                            return bps[0].id;
                        });
                    }
                }
                if (keysRes && keysRes.ok) {
                    const keyJson = await keysRes.json().catch(() => ({}));
                    const rawKeys = Array.isArray(keyJson) ? keyJson : (keyJson.data?.keys || keyJson.keys || []);
                    if (!cancelled) setProviderKeys(rawKeys);
                }
            } catch {
                // ignore
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [organizationId, defaultBlueprintId, authFetch]);

    const modelOptions = buildModelOptions(providerKeys);
    const effectiveModel = modelOptions.find((m) => `${m.provider}:${m.value}` === selectedModelKey) || modelOptions[0] || null;
    const activeBlueprint = blueprints.find((b) => b.id === blueprintId);
    const previewNodes = activeBlueprint?.nodes || activeBlueprint?.documentsJson || [];

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (planLocked) return;
        if (!name.trim()) {
            setError("Suite name is required.");
            return;
        }
        if (generationMode === "ai" && systemBrief.trim().length < 3) {
            setError("Provide a system brief so the AI can generate all connected specifications.");
            return;
        }
        setError(null);
        setSubmitting(true);
        try {
            if (generationMode === "ai") {
                const res = await authFetch(SUITE_ENDPOINTS.generateChain(), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        name: name.trim(),
                        blueprintId,
                        ...(organizationId ? { organizationId } : {}),
                        ...(projectId ? { projectId } : {}),
                        ...(teamId ? { teamId } : {}),
                        systemBrief: systemBrief.trim(),
                        mode: "ai",
                        ...(effectiveModel ? {
                            modelProvider: PROVIDER_MAP[effectiveModel.provider],
                            modelName: effectiveModel.value,
                        } : {}),
                    }),
                });
                const data = await readApiJson<{ suite: { id: string } }>(res);
                onCreated(data.suite.id);
            } else {
                const res = await authFetch(SUITE_ENDPOINTS.create(), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        name: name.trim(),
                        blueprintId,
                        ...(organizationId ? { organizationId } : {}),
                        ...(projectId ? { projectId } : {}),
                        ...(teamId ? { teamId } : {}),
                        ...(systemBrief.trim() ? { systemBrief: systemBrief.trim() } : {}),
                    }),
                });
                const data = await readApiJson<{ suite: { id: string } }>(res);
                onCreated(data.suite.id);
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to create document suite.");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            {planLocked && <SuitePlanNotice />}
            {error && <Notice>{error}</Notice>}

            <section className={`${panelClass} space-y-5 p-6`}>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                    <div>
                        <h2 className="text-sm font-medium">Creation workflow</h2>
                        <p className="text-xs text-muted-foreground">
                            Generate every specification in sequence with shared traceability, or open empty slots to attach existing docs.
                        </p>
                    </div>
                    <div className="inline-flex rounded-lg border border-border bg-muted/40 p-1 text-xs">
                        <button
                            type="button"
                            onClick={() => setGenerationMode("ai")}
                            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${
                                generationMode === "ai" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                            }`}
                        >
                            <Sparkles className="h-3.5 w-3.5" /> Auto-generate all with AI
                        </button>
                        <button
                            type="button"
                            onClick={() => setGenerationMode("empty")}
                            className={`rounded-md px-3 py-1.5 font-medium transition-colors ${
                                generationMode === "empty" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                            }`}
                        >
                            Create workspace first
                        </button>
                    </div>
                </div>

                <Field label="Suite name *">
                    <Input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="Telemetry & Validation Platform Suite"
                        required
                    />
                </Field>

                <Field label="Blueprint">
                    <div className="space-y-1.5">
                        <NativeSelect
                            value={blueprintId}
                            onChange={(e) => setBlueprintId(e.target.value)}
                        >
                            {blueprints.map((bp) => (
                                <option key={bp.id} value={bp.id}>
                                    {bp.name}
                                </option>
                            ))}
                        </NativeSelect>
                        <p className="text-xs text-muted-foreground">
                            Every blueprint links upstream requirements into downstream specifications automatically.
                        </p>
                    </div>
                </Field>

                {previewNodes.length > 0 && (
                    <div className="rounded-lg border border-border bg-muted/20 p-4">
                        <div className="mb-2.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>Included documents ({previewNodes.length})</span>
                            <span>{activeBlueprint?.description}</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {previewNodes.map((n) => {
                                const ups = n.upstreamSlots || n.dependsOn || [];
                                return (
                                    <div key={n.slotKey} className="flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1.5 text-xs">
                                        <StatusBadge className="font-mono">{n.category}</StatusBadge>
                                        <span className="font-medium">{n.label || n.title || n.slotKey}</span>
                                        {ups.length > 0 && (
                                            <span className="font-mono text-[11px] text-muted-foreground">
                                                ← {ups.join("+").toUpperCase()}
                                            </span>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                {generationMode === "ai" && modelOptions.length > 0 && (
                    <Field label="AI model">
                        <NativeSelect
                            value={effectiveModel ? `${effectiveModel.provider}:${effectiveModel.value}` : ""}
                            onChange={(e) => setSelectedModelKey(e.target.value)}
                        >
                            {modelOptions.map((m) => (
                                <option key={`${m.provider}:${m.value}`} value={`${m.provider}:${m.value}`}>
                                    {m.label}{m.hint ? ` (${m.hint})` : ""}
                                </option>
                            ))}
                        </NativeSelect>
                    </Field>
                )}

                {(projects.length > 0 || teams.length > 0) && (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        {projects.length > 0 && (
                            <Field label="Project (optional)">
                                <NativeSelect value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                                    <option value="">Create dedicated suite project</option>
                                    {projects.map((p) => (
                                        <option key={p.id} value={p.id}>{p.name}</option>
                                    ))}
                                </NativeSelect>
                            </Field>
                        )}
                        {teams.length > 0 && (
                            <Field label="Team (optional)">
                                <NativeSelect value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                                    <option value="">No specific team</option>
                                    {teams.map((t) => (
                                        <option key={t.id} value={t.id}>{t.name}</option>
                                    ))}
                                </NativeSelect>
                            </Field>
                        )}
                    </div>
                )}

                <Field label={generationMode === "ai" ? "Shared system brief *" : "Shared system brief"}>
                    <div className="space-y-1.5">
                        <Textarea
                            value={systemBrief}
                            onChange={(e) => setSystemBrief(e.target.value)}
                            rows={5}
                            placeholder="Automated HPLC batch data review portal with 21 CFR Part 11 audit trail, electronic signatures, role-based access, and encrypted instrument telemetry..."
                        />
                        <p className="text-xs text-muted-foreground">
                            Used to seed every connected document in this suite while preserving upstream requirement IDs.
                        </p>
                    </div>
                </Field>
            </section>

            <div className="flex items-center justify-end gap-2">
                <Button asChild variant="outline" className={secondaryActionClass}>
                    <Link href={cancelHref}>Cancel</Link>
                </Button>
                <Button type="submit" className={primaryActionClass} disabled={submitting || planLocked}>
                    {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                    {generationMode === "ai"
                        ? (submitting ? "Starting suite chain..." : "Generate Suite with AI")
                        : (submitting ? "Creating..." : "Create Suite Workspace")}
                </Button>
            </div>
        </form>
    );
}
