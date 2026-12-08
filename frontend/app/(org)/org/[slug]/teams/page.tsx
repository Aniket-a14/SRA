"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowUpRight, Link2, Plus, Unlink } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Loading, NativeSelect, Section, subtleLinkClass, plural } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { AttachedTeamSummary, OrgProjectSummary } from "@/types/organization";

export default function OrgTeamsAndProjectsPage() {
    const params = useParams<{ slug: string }>();
    const slug = params?.slug;
    const authFetch = useAuthFetch();
    const { organization, organizations, loading, refresh } = useOrganizationDetail(slug);
    const [attachableTeams, setAttachableTeams] = useState<AttachedTeamSummary[]>([]);
    const [projects, setProjects] = useState<OrgProjectSummary[]>([]);
    const [selectedAttachTeamId, setSelectedAttachTeamId] = useState("");
    const [newTeamName, setNewTeamName] = useState("");
    const [newProjectName, setNewProjectName] = useState("");
    const [newProjectTeamId, setNewProjectTeamId] = useState("");
    const [busy, setBusy] = useState(false);

    const loadExtras = useCallback(async () => {
        if (!organization?.slug) return;
        try {
            const [projRes, attachRes] = await Promise.all([
                authFetch(ORG_ENDPOINTS.projects(organization.slug)),
                organization.capabilities?.canManageTeams
                    ? authFetch(ORG_ENDPOINTS.attachableTeams(organization.slug))
                    : Promise.resolve(null),
            ]);
            const projData = await readApiJson<{ projects: OrgProjectSummary[] }>(projRes).catch(() => ({ projects: [] }));
            setProjects(projData.projects || []);
            if (attachRes) {
                const attachData = await readApiJson<{ teams: AttachedTeamSummary[] }>(attachRes).catch(() => ({ teams: [] }));
                setAttachableTeams(attachData.teams || []);
            }
        } catch {
            // ignore
        }
    }, [organization, authFetch]);

    useEffect(() => {
        void Promise.resolve().then(() => loadExtras());
    }, [loadExtras]);

    const handleCreateTeam = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!organization || !newTeamName.trim()) return;
        setBusy(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.teams(organization.slug), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: newTeamName.trim() }),
            });
            await readApiJson(res);
            toast.success("Team created inside organization");
            setNewTeamName("");
            await refresh();
            await loadExtras();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not create team");
        } finally {
            setBusy(false);
        }
    };

    const handleAttachTeam = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!organization || !selectedAttachTeamId) return;
        setBusy(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.attachTeam(organization.slug), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ teamId: selectedAttachTeamId }),
            });
            await readApiJson(res);
            toast.success("Standalone team attached to organization");
            setSelectedAttachTeamId("");
            await refresh();
            await loadExtras();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not attach team");
        } finally {
            setBusy(false);
        }
    };

    const handleDetachTeam = async (teamId: string, teamName: string) => {
        if (!organization) return;
        setBusy(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.detachTeam(organization.slug, teamId), { method: "DELETE" });
            await readApiJson(res);
            toast.success(`Detached "${teamName}" back to standalone mode`);
            await refresh();
            await loadExtras();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not detach team");
        } finally {
            setBusy(false);
        }
    };

    const handleCreateProject = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!organization || !newProjectName.trim()) return;
        setBusy(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.projects(organization.slug), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: newProjectName.trim(),
                    ...(newProjectTeamId ? { teamId: newProjectTeamId } : {}),
                }),
            });
            await readApiJson(res);
            toast.success("Organization project created");
            setNewProjectName("");
            setNewProjectTeamId("");
            await loadExtras();
            await refresh();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not create project");
        } finally {
            setBusy(false);
        }
    };

    const teams = organization?.teams || [];

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title="Teams & projects"
            subtitle="Create teams inside the organization, or attach teams that already exist."
        >
            {loading || !organization ? (
                <Loading label="Loading teams and projects" />
            ) : (
                <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
                    <div className="space-y-8">
                        <Section label="Add a team">
                            {organization.capabilities?.canManageTeams ? (
                                <div className="space-y-3">
                                    <form onSubmit={handleCreateTeam} className="flex gap-2">
                                        <Input
                                            aria-label="New team name"
                                            value={newTeamName}
                                            onChange={(e) => setNewTeamName(e.target.value)}
                                            placeholder="New team name (e.g. Validation QA)"
                                            className="flex-1"
                                        />
                                        <Button type="submit" disabled={busy || !newTeamName.trim()}>
                                            <Plus className="h-4 w-4" /> Create
                                        </Button>
                                    </form>
                                    {attachableTeams.length > 0 && (
                                        <form onSubmit={handleAttachTeam} className="flex gap-2 border-t border-border pt-3">
                                            <NativeSelect
                                                aria-label="Existing team to attach"
                                                value={selectedAttachTeamId}
                                                onChange={(e) => setSelectedAttachTeamId(e.target.value)}
                                                className="flex-1"
                                            >
                                                <option value="">Attach an existing team...</option>
                                                {attachableTeams.map((t) => (
                                                    <option key={t.id} value={t.id}>
                                                        {t.name} ({plural(t._count?.projects, "project")})
                                                    </option>
                                                ))}
                                            </NativeSelect>
                                            <Button type="submit" variant="outline" disabled={busy || !selectedAttachTeamId}>
                                                <Link2 className="h-4 w-4" /> Attach
                                            </Button>
                                        </form>
                                    )}
                                </div>
                            ) : (
                                <p className="text-sm text-muted-foreground">Only organization owners or admins can attach or create teams.</p>
                            )}
                        </Section>

                        <Section label={`Attached teams (${teams.length})`} bodyClassName="">
                            {teams.length === 0 ? (
                                <p className="p-5 text-sm text-muted-foreground">No teams attached yet.</p>
                            ) : (
                                <div className="divide-y divide-border">
                                    {teams.map((t) => (
                                        <div key={t.id} className="flex items-center justify-between gap-3 px-5 py-4">
                                            <div className="min-w-0">
                                                <div className="truncate text-sm font-medium">{t.name}</div>
                                                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                                                    {plural(t._count?.members, "member")} · {plural(t._count?.projects, "project")} · Lead: {t.owner?.name || t.owner?.email || "none"}
                                                </div>
                                            </div>
                                            {organization.capabilities?.canManageTeams && (
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    disabled={busy}
                                                    onClick={() => handleDetachTeam(t.id, t.name)}
                                                    className="text-muted-foreground hover:text-destructive"
                                                >
                                                    <Unlink className="h-3.5 w-3.5" /> Detach
                                                </Button>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </Section>
                    </div>

                    <div className="space-y-8">
                        {organization.capabilities?.canCreateDocuments && (
                            <Section label="Add a project">
                                <form onSubmit={handleCreateProject} className="space-y-3">
                                    <Input
                                        aria-label="New project name"
                                        value={newProjectName}
                                        onChange={(e) => setNewProjectName(e.target.value)}
                                        placeholder="Project name (e.g. LIMS v3 Validation)"
                                    />
                                    <div className="flex gap-2">
                                        <NativeSelect
                                            aria-label="Owning team"
                                            value={newProjectTeamId}
                                            onChange={(e) => setNewProjectTeamId(e.target.value)}
                                            className="flex-1"
                                        >
                                            <option value="">Organization-wide (no team)</option>
                                            {teams.map((t) => (
                                                <option key={t.id} value={t.id}>{t.name}</option>
                                            ))}
                                        </NativeSelect>
                                        <Button type="submit" disabled={busy || !newProjectName.trim()}>
                                            <Plus className="h-4 w-4" /> Create
                                        </Button>
                                    </div>
                                </form>
                            </Section>
                        )}

                        <Section label={`Projects (${projects.length})`} bodyClassName="">
                            {projects.length === 0 ? (
                                <p className="p-5 text-sm text-muted-foreground">No projects in this organization yet.</p>
                            ) : (
                                <div className="divide-y divide-border">
                                    {projects.map((p) => (
                                        <div key={p.id} className="flex items-center justify-between gap-3 px-5 py-4">
                                            <div className="min-w-0">
                                                <Link href={`/projects/${p.id}`} className="block truncate text-sm font-medium hover:underline">
                                                    {p.name}
                                                </Link>
                                                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                                                    {p.team ? `Team: ${p.team.name}` : "Organization root"} · {plural(p._count?.analyses, "document")}
                                                </div>
                                            </div>
                                            <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-4">
                                                {organization.capabilities?.canCreateDocuments && (
                                                    <Link href={`/analysis/new?projectId=${p.id}`} className={`${subtleLinkClass} flex items-center gap-1`}>
                                                        New document <ArrowUpRight className="h-3.5 w-3.5" />
                                                    </Link>
                                                )}
                                                <Link
                                                    href={`/org/${organization.slug}/suites/new?projectId=${p.id}`}
                                                    className={`${subtleLinkClass} flex items-center gap-1`}
                                                >
                                                    New suite <ArrowUpRight className="h-3.5 w-3.5" />
                                                </Link>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </Section>
                    </div>
                </div>
            )}
        </OrgPortalShell>
    );
}
