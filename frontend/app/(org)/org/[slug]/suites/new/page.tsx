"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, GitFork, Loader2 } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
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
                        setBlueprintId((prev) => (bps.some((b) => b.id === prev) ? prev : bps[0].id));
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
    }, [organization?.id, organization?.slug, authFetch]);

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
            title="New Multi-Document Suite"
            subtitle="Provision a chained suite of interconnected validation or engineering deliverables."
            actions={
                organization && (
                    <Link
                        href={`/org/${organization.slug}/suites`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-[var(--org-border)]"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" /> Back to Suites
                    </Link>
                )
            }
        >
            {loading || !organization ? (
                <div className="org-card p-6 text-xs text-[var(--org-ink-muted)]">Loading suite builder...</div>
            ) : (
                <form onSubmit={handleCreate} className="org-card p-6 space-y-5 max-w-4xl">
                    {error && (
                        <div className="p-3 rounded border border-red-300 bg-red-50 text-xs text-red-700">{error}</div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <label className="block space-y-1">
                            <span className="text-xs font-medium">Suite Title</span>
                            <input
                                type="text"
                                required
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                placeholder="e.g. LIMS v4 GAMP 5 Validation Pack"
                                className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                            />
                        </label>
                        <label className="block space-y-1">
                            <span className="text-xs font-medium">Lifecycle Blueprint</span>
                            <select
                                value={blueprintId}
                                onChange={(e) => setBlueprintId(e.target.value)}
                                className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                            >
                                {blueprints.map((bp) => (
                                    <option key={bp.id} value={bp.id}>
                                        {bp.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                    </div>

                    {previewNodes.length > 0 && (
                        <div className="p-4 rounded border border-[var(--org-border)] bg-[var(--org-surface-muted)] space-y-2">
                            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--org-ink-muted)] flex items-center gap-1.5">
                                <GitFork className="w-3.5 h-3.5" /> Suite Deliverable DAG ({previewNodes.length} documents)
                            </div>
                            <div className="flex flex-wrap gap-2">
                                {previewNodes.map((n) => (
                                    <div key={n.slotKey} className="px-2.5 py-1.5 rounded border border-[var(--org-border)] bg-[var(--org-surface)] text-xs">
                                        <span className="font-mono font-semibold text-[var(--org-accent)]">{n.category}</span>{" "}
                                        <span>{n.label}</span>
                                        {n.upstreamSlots && n.upstreamSlots.length > 0 && (
                                            <span className="text-[10px] text-[var(--org-ink-muted)] ml-1">
                                                ← {n.upstreamSlots.join(", ").toUpperCase()}
                                            </span>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <label className="block space-y-1">
                            <span className="text-xs font-medium">Target Project (optional)</span>
                            <select
                                value={projectId}
                                onChange={(e) => setProjectId(e.target.value)}
                                className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                            >
                                <option value="">Auto-create Dedicated Suite Project</option>
                                {projects.map((p) => (
                                    <option key={p.id} value={p.id}>{p.name}</option>
                                ))}
                            </select>
                        </label>
                        <label className="block space-y-1">
                            <span className="text-xs font-medium">Attach Team Scope (optional)</span>
                            <select
                                value={teamId}
                                onChange={(e) => setTeamId(e.target.value)}
                                className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                            >
                                <option value="">Organization-wide</option>
                                {(organization.teams || []).map((t) => (
                                    <option key={t.id} value={t.id}>{t.name}</option>
                                ))}
                            </select>
                        </label>
                    </div>

                    <label className="block space-y-1">
                        <span className="text-xs font-medium">System Scope &amp; Regulatory Brief</span>
                        <textarea
                            rows={5}
                            value={systemBrief}
                            onChange={(e) => setSystemBrief(e.target.value)}
                            placeholder="Describe the target software/system, compliance drivers (FDA 21 CFR Part 11, ISO 13485, SOC 2), and intended users..."
                            className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                        />
                    </label>

                    <div className="flex justify-end">
                        <button
                            type="submit"
                            disabled={submitting}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded text-xs font-semibold bg-[var(--org-accent)] text-white disabled:opacity-50"
                        >
                            {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitFork className="w-3.5 h-3.5" />}
                            {submitting ? "Creating Suite..." : "Create Suite Pipeline"}
                        </button>
                    </div>
                </form>
            )}
        </OrgPortalShell>
    );
}

export default function OrgNewSuitePage() {
    return (
        <Suspense fallback={<div className="p-8 text-xs text-[var(--org-ink-muted)]">Loading suite builder...</div>}>
            <OrgNewSuiteInner />
        </Suspense>
    );
}
