"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { ImportSrsPanel } from "@/components/analysis/import-srs-panel";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { OrgProjectSummary } from "@/types/organization";

export default function OrgImportPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const router = useRouter();
    const authFetch = useAuthFetch();
    const { organization, organizations, loading } = useOrganizationDetail(slug);
    const [projects, setProjects] = useState<OrgProjectSummary[]>([]);
    const [selectedProjectId, setSelectedProjectId] = useState<string>("");
    const [selectedTeamId, setSelectedTeamId] = useState<string>("");

    useEffect(() => {
        if (!organization?.slug) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await authFetch(ORG_ENDPOINTS.projects(organization.slug));
                const data = await readApiJson<{ projects: OrgProjectSummary[] }>(res);
                if (!cancelled) setProjects(data.projects || []);
            } catch {
                // ignore
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [organization?.slug, authFetch]);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="Import Existing SRS / Requirements"
            subtitle="Hydrate existing Word (.docx), Excel (.xlsx), CSV, ReqIF, PDF, or Markdown files into your organization's template or inferred schema."
        >
            {loading || !organization ? (
                <div className="org-card p-6 text-xs text-[var(--org-ink-muted)]">Loading importer...</div>
            ) : (
                <div className="org-card p-6 space-y-5">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pb-4 border-b border-[var(--org-border)]">
                        <label className="block space-y-1">
                            <span className="text-xs font-medium">Target Project (optional)</span>
                            <select
                                value={selectedProjectId}
                                onChange={(e) => setSelectedProjectId(e.target.value)}
                                className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                            >
                                <option value="">Auto-create Organization Project from Filename</option>
                                {projects.map((p) => (
                                    <option key={p.id} value={p.id}>
                                        {p.name}{p.team ? ` (${p.team.name})` : ""}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="block space-y-1">
                            <span className="text-xs font-medium">Attach Team Scope (optional)</span>
                            <select
                                value={selectedTeamId}
                                onChange={(e) => setSelectedTeamId(e.target.value)}
                                className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                            >
                                <option value="">Organization-wide</option>
                                {(organization.teams || []).map((t) => (
                                    <option key={t.id} value={t.id}>{t.name}</option>
                                ))}
                            </select>
                        </label>
                    </div>

                    <ImportSrsPanel
                        projectId={selectedProjectId || null}
                        teamId={selectedTeamId || null}
                        organizationId={organization.id}
                        onImported={(analysisId) => router.push(`/org/${organization.slug}/documents/${analysisId}`)}
                    />
                </div>
            )}
        </OrgPortalShell>
    );
}
