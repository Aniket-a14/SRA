"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Loader2 } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import {
    Field,
    Loading,
    NativeSelect,
    Notice,
    panelClass,
    primaryActionClass,
    secondaryActionClass,
    StatusBadge,
} from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson, SUITE_ENDPOINTS, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { OrgProjectSummary } from "@/types/organization";

interface BlueprintNode {
    slotKey: string;
    label: string;
    category: string;
    upstreamSlots?: string[];
}

interface BlueprintItem {
    id: string;
    name: string;
    description?: string;
    nodes?: BlueprintNode[];
    documentsJson?: BlueprintNode[];
}

function OrgNewSuiteInner() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const router = useRouter();
    const searchParams = useSearchParams();
    const initialProjectId = searchParams.get("projectId") || "";
    const authFetch = useAuthFetch();
    const { organization, organizations, loading } = useOrganizationDetail(slug);

    const [blueprints, setBlueprints] = useState<BlueprintItem[]>([]);
    const [projects, setProjects] = useState<OrgProjectSummary[]>([]);
    const [blueprintId, setBlueprintId] = useState("gamp5-validation");
    const [name, setName] = useState("");
    const [projectId, setProjectId] = useState(initialProjectId);
    const [teamId, setTeamId] = useState("");
    const [systemBrief, setSystemBrief] = useState("");
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!organization?.id) return;
        let cancelled = false;
        (async () => {
            try {
                const [bpRes, projRes] = await Promise.all([
                    authFetch(TEMPLATE_ENDPOINTS.blueprints(`?organizationId=${encodeURIComponent(organization.id)}`)),
                    authFetch(ORG_ENDPOINTS.projects(organization.slug)),
                ]);
                const bpData = await readApiJson<{ blueprints: BlueprintItem[] }>(bpRes);
                const projData = await readApiJson<{ projects: OrgProjectSummary[] }>(projRes);
                if (!cancelled) {
                    const bps = bpData.blueprints || [];
                    setBlueprints(bps);
                    if (bps.length > 0) {
                        const orgDefaultBp = organization.policies?.defaultSuiteBlueprintId;
                        setBlueprintId((prev) => (
                            orgDefaultBp && bps.some((b) => b.id === orgDefaultBp)
                                ? orgDefaultBp
                                : (bps.some((b) => b.id === prev) ? prev : bps[0].id)
                        ));
                    }
                    setProjects(projData.projects || []);
                }
            } catch {
                // ignore
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [organization?.id, organization?.slug, organization?.policies?.defaultSuiteBlueprintId, authFetch]);

    const activeBlueprint = blueprints.find((b) => b.id === blueprintId);
    const previewNodes = activeBlueprint?.nodes || activeBlueprint?.documentsJson || [];

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!organization) return;
        if (!name.trim()) {
            setError("Suite name is required.");
            return;
        }
        setError(null);
        setSubmitting(true);
        try {
            const res = await authFetch(SUITE_ENDPOINTS.create(), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: name.trim(),
                    blueprintId,
                    organizationId: organization.id,
                    projectId: projectId || undefined,
                    teamId: teamId || undefined,
                    systemBrief: systemBrief.trim() || undefined,
                }),
            });
            const data = await readApiJson<{ suite: { id: string } }>(res);
            router.push(`/org/${organization.slug}/suites/${data.suite.id}`);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to create document suite.");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="New suite"
            subtitle="Choose a lifecycle and describe the system. Each document links to the one above it."
            actions={
                organization && (
                    <Button asChild variant="outline" className={secondaryActionClass}>
                        <Link href={`/org/${organization.slug}/suites`}>
                            <ArrowLeft className="h-4 w-4" /> All suites
                        </Link>
                    </Button>
                )
            }
        >
            {loading || !organization ? (
                <Loading label="Loading suite builder" />
            ) : (
                <form onSubmit={handleCreate} className={`${panelClass} w-full space-y-5 p-6`}>
                    {error && <Notice>{error}</Notice>}

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <Field label="Suite title">
                            <Input
                                type="text"
                                required
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                placeholder="e.g. LIMS v4 GAMP 5 Validation Pack"
                            />
                        </Field>
                        <Field label="Lifecycle blueprint">
                            <NativeSelect value={blueprintId} onChange={(e) => setBlueprintId(e.target.value)}>
                                {blueprints.map((bp) => (
                                    <option key={bp.id} value={bp.id}>
                                        {bp.name}
                                    </option>
                                ))}
                            </NativeSelect>
                        </Field>
                    </div>

                    {previewNodes.length > 0 && (
                        <div>
                            <p className="mb-2 font-mono text-xs uppercase tracking-wide text-muted-foreground">
                                {previewNodes.length} documents
                            </p>
                            <ol className="divide-y divide-border rounded-xl border border-border">
                                {previewNodes.map((n) => (
                                    <li key={n.slotKey} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                                        <StatusBadge className="w-12 font-mono">{n.category}</StatusBadge>
                                        <span className="min-w-0 flex-1 truncate">{n.label}</span>
                                        {n.upstreamSlots && n.upstreamSlots.length > 0 && (
                                            <span className="font-mono text-[10px] text-muted-foreground">
                                                from {n.upstreamSlots.join(", ").toUpperCase()}
                                            </span>
                                        )}
                                    </li>
                                ))}
                            </ol>
                        </div>
                    )}

                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <Field label="Project (optional)">
                            <NativeSelect value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                                <option value="">Create a project for this suite</option>
                                {projects.map((p) => (
                                    <option key={p.id} value={p.id}>{p.name}</option>
                                ))}
                            </NativeSelect>
                        </Field>
                        <Field label="Team (optional)">
                            <NativeSelect value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                                <option value="">Organization-wide</option>
                                {(organization.teams || []).map((t) => (
                                    <option key={t.id} value={t.id}>{t.name}</option>
                                ))}
                            </NativeSelect>
                        </Field>
                    </div>

                    <Field label="System brief">
                        <Textarea
                            rows={5}
                            value={systemBrief}
                            onChange={(e) => setSystemBrief(e.target.value)}
                            placeholder="What the system does, who uses it, and which rules apply (FDA 21 CFR Part 11, ISO 13485, SOC 2)..."
                        />
                    </Field>

                    <div className="flex justify-end">
                        <Button type="submit" disabled={submitting} className={primaryActionClass}>
                            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                            {submitting ? "Creating suite..." : "Create suite"}
                        </Button>
                    </div>
                </form>
            )}
        </OrgPortalShell>
    );
}

export default function OrgNewSuitePage() {
    return (
        <Suspense fallback={<div className="p-8"><Loading label="Loading suite builder" /></div>}>
            <OrgNewSuiteInner />
        </Suspense>
    );
}
