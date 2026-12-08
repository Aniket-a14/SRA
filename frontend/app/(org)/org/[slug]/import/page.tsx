"use client";

import React, { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ImportSrsPanel } from "@/components/analysis/import-srs-panel";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Field, Loading, NativeSelect, panelClass } from "@/components/org/ui";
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
            title="Import"
            subtitle="Bring in a Word, Excel, CSV, ReqIF, PDF or Markdown specification."
        >
            {loading || !organization ? (
                <Loading label="Loading importer" />
            ) : (
                <div className={`${panelClass} max-w-3xl space-y-5 p-6`}>
                    <div className="grid grid-cols-1 gap-4 border-b border-border pb-5 md:grid-cols-2">
                        <Field label="Project (optional)">
                            <NativeSelect value={selectedProjectId} onChange={(e) => setSelectedProjectId(e.target.value)}>
                                <option value="">New project named after the file</option>
                                {projects.map((p) => (
                                    <option key={p.id} value={p.id}>
                                        {p.name}{p.team ? ` (${p.team.name})` : ""}
                                    </option>
                                ))}
                            </NativeSelect>
                        </Field>
                        <Field label="Team (optional)">
                            <NativeSelect value={selectedTeamId} onChange={(e) => setSelectedTeamId(e.target.value)}>
                                <option value="">Organization-wide</option>
                                {(organization.teams || []).map((t) => (
                                    <option key={t.id} value={t.id}>{t.name}</option>
                                ))}
                            </NativeSelect>
                        </Field>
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
