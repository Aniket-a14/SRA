"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { FolderKanban, Link2, Plus, Unlink, Users } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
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
            title="Teams & Projects"
            subtitle="Create organization-managed engineering teams or attach existing standalone Teams cleanly."
        >
            {loading || !organization ? (
                <div className="org-card p-6 text-xs text-[var(--org-ink-muted)]">Loading teams and projects...</div>
            ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Teams Column */}
                    <section className="space-y-4">
                        <div className="org-card p-4 space-y-4">
                            <h2 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                                <Users className="w-3.5 h-3.5 text-[var(--org-teal)]" />
                                Attach or Create Team
                            </h2>
                            {organization.capabilities?.canManageTeams ? (
                                <>
                                    <form onSubmit={handleCreateTeam} className="flex gap-2">
                                        <input
                                            value={newTeamName}
                                            onChange={(e) => setNewTeamName(e.target.value)}
                                            placeholder="New team name (e.g. Validation QA)"
                                            className="flex-1 px-3 py-1.5 text-xs rounded border border-[var(--org-border)]"
                                        />
                                        <button
                                            type="submit"
                                            disabled={busy || !newTeamName.trim()}
                                            className="px-3 py-1.5 rounded text-xs font-semibold bg-[var(--org-accent)] text-white disabled:opacity-50 inline-flex items-center gap-1"
                                        >
                                            <Plus className="w-3.5 h-3.5" /> Create
                                        </button>
                                    </form>
                                    {attachableTeams.length > 0 && (
                                        <form onSubmit={handleAttachTeam} className="flex gap-2 pt-3 border-t border-[var(--org-border)]">
                                            <select
                                                value={selectedAttachTeamId}
                                                onChange={(e) => setSelectedAttachTeamId(e.target.value)}
                                                className="flex-1 px-3 py-1.5 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                                            >
                                                <option value="">Attach an existing standalone Team...</option>
                                                {attachableTeams.map((t) => (
                                                    <option key={t.id} value={t.id}>
                                                        {t.name} ({t._count?.projects ?? 0} projects)
                                                    </option>
                                                ))}
                                            </select>
                                            <button
                                                type="submit"
                                                disabled={busy || !selectedAttachTeamId}
                                                className="px-3 py-1.5 rounded text-xs font-semibold border border-[var(--org-accent)] text-[var(--org-accent)] hover:bg-[var(--org-accent-soft)] disabled:opacity-50 inline-flex items-center gap-1"
                                            >
                                                <Link2 className="w-3.5 h-3.5" /> Attach
                                            </button>
                                        </form>
                                    )}
                                </>
                            ) : (
                                <p className="text-xs text-[var(--org-ink-muted)]">Only Organization Owners or Admins can attach or create teams.</p>
                            )}
                        </div>

                        <div className="org-card overflow-hidden">
                            <div className="px-4 py-3 border-b border-[var(--org-border)] bg-[var(--org-surface-muted)] flex items-center justify-between">
                                <span className="text-xs font-semibold uppercase tracking-wide">Attached Teams ({teams.length})</span>
                            </div>
                            {teams.length === 0 ? (
                                <div className="p-6 text-xs text-[var(--org-ink-muted)]">No teams attached yet.</div>
                            ) : (
                                <div className="divide-y divide-[var(--org-border)]">
                                    {teams.map((t) => (
                                        <div key={t.id} className="px-4 py-3 flex items-center justify-between gap-3">
                                            <div className="min-w-0">
                                                <div className="text-xs font-semibold truncate">{t.name}</div>
                                                <div className="text-[11px] font-mono text-[var(--org-ink-muted)]">
                                                    {t._count?.members ?? 0} members · {t._count?.projects ?? 0} projects · Lead: {t.owner?.name || t.owner?.email || "—"}
                                                </div>
                                            </div>
                                            {organization.capabilities?.canManageTeams && (
                                                <button
                                                    type="button"
                                                    disabled={busy}
                                                    onClick={() => handleDetachTeam(t.id, t.name)}
                                                    className="px-2.5 py-1 rounded text-[11px] border border-[var(--org-border)] hover:border-[var(--org-danger)] hover:text-[var(--org-danger)] inline-flex items-center gap-1 shrink-0"
                                                >
                                                    <Unlink className="w-3 h-3" /> Detach
                                                </button>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </section>

                    {/* Projects Column */}
                    <section className="space-y-4">
                        {organization.capabilities?.canCreateDocuments && (
                            <form onSubmit={handleCreateProject} className="org-card p-4 space-y-3">
                                <h2 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                                    <FolderKanban className="w-3.5 h-3.5 text-[var(--org-accent)]" />
                                    New Organization Project
                                </h2>
                                <div className="flex flex-wrap gap-2">
                                    <input
                                        value={newProjectName}
                                        onChange={(e) => setNewProjectName(e.target.value)}
                                        placeholder="Project name (e.g. LIMS v3 Validation)"
                                        className="flex-1 min-w-[180px] px-3 py-1.5 text-xs rounded border border-[var(--org-border)]"
                                    />
                                    <select
                                        value={newProjectTeamId}
                                        onChange={(e) => setNewProjectTeamId(e.target.value)}
                                        className="px-3 py-1.5 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                                    >
                                        <option value="">Organization-wide (no team)</option>
                                        {teams.map((t) => (
                                            <option key={t.id} value={t.id}>{t.name}</option>
                                        ))}
                                    </select>
                                    <button
                                        type="submit"
                                        disabled={busy || !newProjectName.trim()}
                                        className="px-3 py-1.5 rounded text-xs font-semibold bg-[var(--org-accent)] text-white disabled:opacity-50"
                                    >
                                        Create
                                    </button>
                                </div>
                            </form>
                        )}

                        <div className="org-card overflow-hidden">
                            <div className="px-4 py-3 border-b border-[var(--org-border)] bg-[var(--org-surface-muted)]">
                                <span className="text-xs font-semibold uppercase tracking-wide">Organization Projects ({projects.length})</span>
                            </div>
                            {projects.length === 0 ? (
                                <div className="p-6 text-xs text-[var(--org-ink-muted)]">No projects under this organization yet.</div>
                            ) : (
                                <div className="divide-y divide-[var(--org-border)]">
                                    {projects.map((p) => (
                                        <div key={p.id} className="px-4 py-3 flex items-center justify-between gap-3">
                                            <div className="min-w-0">
                                                <div className="text-xs font-semibold truncate">{p.name}</div>
                                                <div className="text-[11px] font-mono text-[var(--org-ink-muted)]">
                                                    {p.team ? `Team: ${p.team.name}` : "Org Root"} · {p._count?.analyses ?? 0} documents
                                                </div>
                                            </div>
                                            <Link
                                                href={`/org/${organization.slug}/suites/new?projectId=${p.id}`}
                                                className="text-xs font-medium text-[var(--org-accent)] shrink-0"
                                            >
                                                New Suite →
                                            </Link>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </section>
                </div>
            )}
        </OrgPortalShell>
    );
}
