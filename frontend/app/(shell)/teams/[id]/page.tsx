"use client";

import { plural, roleLabel } from "@/lib/utils"
import { PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style"
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import {
    ArrowLeft,
    Check,
    Copy,
    Folder,
    Link2,
    LogOut,
    Plus,
    Trash2,
    UserPlus,
    Users,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { createAuthFetcher, swrOptions } from "@/lib/swr-utils";
import { createProject } from "@/lib/projects-api";
import {
    attachProjectToTeam,
    createTeamInvite,
    deleteTeam,
    detachProjectFromTeam,
    leaveTeam,
    removeTeamMember,
    revokeTeamInvite,
    updateTeam,
    updateTeamMemberRole,
} from "@/lib/teams-api";
import { useWorkspace } from "@/lib/workspace-context";
import type { Project } from "@/types/project";
import type { TeamDetail, TeamRole } from "@/types/team";
import { formatAbsolute, formatRelative } from "@/lib/format-date";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

export default function TeamDetailPage() {
    const { token, user, isLoading: authLoading } = useAuth();
    const { activeTeamId, selectTeamWorkspace, setPersonalWorkspace, refreshWorkspaceData } = useWorkspace();
    const params = useParams();
    const router = useRouter();
    const authFetch = useAuthFetch();
    const teamId = typeof params.id === "string" ? params.id : null;
    const swrFetcher = useMemo(() => createAuthFetcher(authFetch), [authFetch]);

    const { data: team, error, isLoading, mutate } = useSWR<TeamDetail>(
        token && teamId ? [`${process.env.NEXT_PUBLIC_BACKEND_URL}/teams/${teamId}`, token] : null,
        swrFetcher,
        {
            ...swrOptions,
            shouldRetryOnError: (err) => ![401, 403, 404].includes(err?.status),
            revalidateOnFocus: true,
        },
    );

    const { data: allProjectsData } = useSWR<Project[]>(
        token ? [`${process.env.NEXT_PUBLIC_BACKEND_URL}/projects`, token] : null,
        swrFetcher,
        swrOptions,
    );

    const [isEditingTeam, setIsEditingTeam] = useState(false);
    const [editName, setEditName] = useState("");
    const [editDescription, setEditDescription] = useState("");

    const [newProjectName, setNewProjectName] = useState("");
    const [attachProjectId, setAttachProjectId] = useState("");
    const [inviteRole, setInviteRole] = useState<"ADMIN" | "EDITOR" | "VIEWER">("EDITOR");
    const [inviteEmail, setInviteEmail] = useState("");
    const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);
    const [copiedInvite, setCopiedInvite] = useState(false);
    const [busyAction, setBusyAction] = useState(false);
    const [memberError, setMemberError] = useState<string | null>(null);

    useEffect(() => {
        if (!authLoading && !token) {
            router.replace("/auth/login");
        }
    }, [authLoading, token, router]);

    const attachablePersonalProjects = useMemo(() => {
        const list = Array.isArray(allProjectsData) ? allProjectsData : [];
        return list.filter(
            (p) => !p.teamId && (p.capabilities ? p.capabilities.canMoveProject : p.myRole === "OWNER"),
        );
    }, [allProjectsData]);

    const handleUpdateTeam = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!token || !teamId) return;
        setBusyAction(true);
        try {
            await updateTeam(token, teamId, { name: editName, description: editDescription || null }, authFetch);
            await mutate();
            await refreshWorkspaceData();
            setIsEditingTeam(false);
            toast.success("Team updated");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to update team");
        } finally {
            setBusyAction(false);
        }
    };

    const handleDeleteTeam = async () => {
        if (!token || !teamId) return;
        setBusyAction(true);
        try {
            await deleteTeam(token, teamId, authFetch);
            if (activeTeamId === teamId) setPersonalWorkspace();
            await refreshWorkspaceData();
            toast.success("Team deleted");
            router.push("/teams");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to delete team");
        } finally {
            setBusyAction(false);
        }
    };

    const handleLeaveTeam = async () => {
        if (!token || !teamId) return;
        setBusyAction(true);
        try {
            await leaveTeam(token, teamId, authFetch);
            if (activeTeamId === teamId) setPersonalWorkspace();
            await refreshWorkspaceData();
            toast.success("Left team workspace");
            router.push("/teams");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to leave team");
        } finally {
            setBusyAction(false);
        }
    };

    const handleCreateTeamProject = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!token || !teamId || !newProjectName.trim()) return;
        setBusyAction(true);
        try {
            await createProject(token, { name: newProjectName.trim(), teamId }, authFetch);
            setNewProjectName("");
            await mutate();
            await refreshWorkspaceData();
            toast.success("Team project created");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to create team project");
        } finally {
            setBusyAction(false);
        }
    };

    const handleAttachProject = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!token || !teamId || !attachProjectId) return;
        setBusyAction(true);
        try {
            await attachProjectToTeam(token, teamId, attachProjectId, null, authFetch);
            setAttachProjectId("");
            await mutate();
            await refreshWorkspaceData();
            toast.success("Project attached to team");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to attach project");
        } finally {
            setBusyAction(false);
        }
    };

    const handleDetachProject = async (projectId: string) => {
        if (!token || !teamId) return;
        setBusyAction(true);
        try {
            await detachProjectFromTeam(token, teamId, projectId, authFetch);
            await mutate();
            await refreshWorkspaceData();
            toast.success("Project detached to Personal workspace");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to detach project");
        } finally {
            setBusyAction(false);
        }
    };

    const handleCreateInvite = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!token || !teamId) return;
        setBusyAction(true);
        setMemberError(null);
        try {
            const res = await createTeamInvite(
                token,
                teamId,
                {
                    role: inviteRole,
                    email: inviteEmail.trim() || undefined,
                },
                authFetch,
            );
            setLastInviteUrl(res.inviteUrl);
            setInviteEmail("");
            await mutate();
            toast.success("Invite link created");
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Failed to create invite";
            setMemberError(msg);
            toast.error(msg);
        } finally {
            setBusyAction(false);
        }
    };

    const handleRoleChange = async (memberId: string, role: Exclude<TeamRole, "OWNER">) => {
        if (!token || !teamId) return;
        setMemberError(null);
        try {
            await updateTeamMemberRole(token, teamId, memberId, role, authFetch);
            await mutate();
            await refreshWorkspaceData();
            toast.success("Member role updated");
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Failed to update role";
            setMemberError(msg);
            toast.error(msg);
        }
    };

    const handleRemoveMember = async (memberId: string) => {
        if (!token || !teamId) return;
        try {
            await removeTeamMember(token, teamId, memberId, authFetch);
            await mutate();
            await refreshWorkspaceData();
            toast.success("Member removed");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to remove member");
        }
    };

    const handleRevokeInvite = async (inviteId: string) => {
        if (!token || !teamId) return;
        try {
            await revokeTeamInvite(token, teamId, inviteId, authFetch);
            await mutate();
            toast.success("Invite revoked");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to revoke invite");
        }
    };

    const copyInviteUrl = async () => {
        if (!lastInviteUrl) return;
        try {
            await navigator.clipboard.writeText(lastInviteUrl);
            setCopiedInvite(true);
            setTimeout(() => setCopiedInvite(false), 1800);
        } catch {
            toast.error("Copy failed");
        }
    };

    if (isLoading || authLoading) {
        return (
            <div className={`${PAGE_CONTAINER} space-y-6`}>
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-9 w-1/3" />
                <Skeleton className="h-40 w-full rounded-xl" />
            </div>
        );
    }

    const errorStatus = (error as { status?: number } | undefined)?.status;
    if (error && (errorStatus === 403 || errorStatus === 404)) {
        return (
            <div className="max-w-xl mx-auto px-6 py-16 space-y-4" role="alert">
                <h1 className="text-xl font-semibold">Team unavailable</h1>
                <p className="text-sm text-muted-foreground">
                    You do not have access to this team, or it no longer exists.
                </p>
                <Button variant="outline" onClick={() => router.push("/teams")}>
                    Back to teams
                </Button>
            </div>
        );
    }

    if (!team) return null;

    const caps = team.capabilities;
    const isCurrentWorkspace = activeTeamId === team.id;

    return (
        <div className={`${PAGE_CONTAINER} space-y-8`}>
            <Link
                href="/teams"
                className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
                <ArrowLeft className="h-3.5 w-3.5 mr-2" /> Back to teams
            </Link>

            {isEditingTeam ? (
                <form onSubmit={handleUpdateTeam} className="rounded-xl border border-border p-5 space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Input
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            placeholder="Team name"
                            minLength={2}
                            maxLength={80}
                            required
                        />
                        <Input
                            value={editDescription}
                            onChange={(e) => setEditDescription(e.target.value)}
                            placeholder="Description"
                            maxLength={500}
                        />
                    </div>
                    <div className="flex gap-2">
                        <Button type="submit" disabled={busyAction}>Save changes</Button>
                        <Button type="button" variant="outline" onClick={() => setIsEditingTeam(false)}>
                            Cancel
                        </Button>
                    </div>
                </form>
            ) : (
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between border-b border-border pb-6">
                    <div>
                        <div className="flex items-center gap-2.5 flex-wrap">
                            <h1 className={PAGE_TITLE}>{team.name}</h1>
                            <Badge variant="outline">{roleLabel(team.myRole)}</Badge>
                            {isCurrentWorkspace && <Badge>Active workspace</Badge>}
                        </div>
                        <p className="mt-1 text-sm text-muted-foreground">
                            {team.description || "Shared engineering and requirements workspace."}
                        </p>
                        <p className="mt-2 text-xs text-muted-foreground font-mono">
                            Created {formatAbsolute(team.createdAt)} · Owner: {team.owner?.name || team.owner?.email}
                        </p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                        <Button
                            type="button"
                            variant={isCurrentWorkspace ? "secondary" : "outline"}
                            size="sm"
                            onClick={() => {
                                selectTeamWorkspace(team.id);
                                toast.success(`Switched workspace to ${team.name}`);
                            }}
                        >
                            {isCurrentWorkspace ? "Active workspace" : "Use workspace"}
                        </Button>
                        {caps.canCreateProjects && (
                            <Button asChild size="sm" className="gap-1.5">
                                <Link href={`/analysis/new?teamId=${team.id}`}>
                                    <Plus className="h-3.5 w-3.5" /> New analysis
                                </Link>
                            </Button>
                        )}
                        <div className="flex items-center gap-1">
                            {caps.canUpdateTeam && (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => {
                                        setEditName(team.name);
                                        setEditDescription(team.description || "");
                                        setIsEditingTeam(true);
                                    }}
                                >
                                    Edit team
                                </Button>
                            )}
                            {team.ownerId !== user?.id && (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="text-destructive hover:text-destructive gap-1"
                                    onClick={handleLeaveTeam}
                                >
                                    <LogOut className="h-3.5 w-3.5" /> Leave
                                </Button>
                            )}
                            {caps.canDeleteTeam && (
                                <AlertDialog>
                                    <AlertDialogTrigger asChild>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            className="text-destructive hover:text-destructive"
                                            aria-label="Delete team"
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </AlertDialogTrigger>
                                    <AlertDialogContent>
                                        <AlertDialogHeader>
                                            <AlertDialogTitle>Delete {team.name}?</AlertDialogTitle>
                                            <AlertDialogDescription>
                                                Team projects and analyses will be preserved and returned to their owners&apos; personal workspaces. Team invites and memberships will be removed.
                                            </AlertDialogDescription>
                                        </AlertDialogHeader>
                                        <AlertDialogFooter>
                                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                                            <AlertDialogAction onClick={handleDeleteTeam} className="bg-destructive hover:bg-destructive/90">
                                                Delete team
                                            </AlertDialogAction>
                                        </AlertDialogFooter>
                                    </AlertDialogContent>
                                </AlertDialog>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Team Projects */}
            <section className="space-y-4">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h2 className="text-lg font-medium flex items-center gap-2">
                        <Folder className="h-4 w-4" /> Team projects ({team.projects.length})
                    </h2>
                </div>

                {caps.canCreateProjects && (
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                        <form onSubmit={handleCreateTeamProject} className="flex min-w-0 items-center gap-2 rounded-xl border border-border p-2 pl-3">
                            <Input
                                value={newProjectName}
                                onChange={(e) => setNewProjectName(e.target.value)}
                                placeholder="Create new project in team..."
                                className="h-8 min-w-0 border-0 shadow-none focus-visible:ring-0 text-sm"
                                required
                            />
                            <Button type="submit" size="sm" disabled={busyAction || !newProjectName.trim()}>
                                Create
                            </Button>
                        </form>
                        {attachablePersonalProjects.length > 0 && (
                            <form onSubmit={handleAttachProject} className="flex min-w-0 items-center gap-2 rounded-xl border border-border p-2 pl-3">
                                <select
                                    aria-label="Attach existing project"
                                    value={attachProjectId}
                                    onChange={(e) => setAttachProjectId(e.target.value)}
                                    className="h-8 w-0 min-w-0 flex-1 bg-transparent text-sm outline-none"
                                >
                                    <option value="">Attach a Personal project...</option>
                                    {attachablePersonalProjects.map((proj) => (
                                        <option key={proj.id} value={proj.id}>
                                            {proj.name}
                                        </option>
                                    ))}
                                </select>
                                <Button type="submit" size="sm" variant="outline" disabled={busyAction || !attachProjectId}>
                                    Attach
                                </Button>
                            </form>
                        )}
                    </div>
                )}

                {team.projects.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                        No projects in this team yet.
                    </div>
                ) : (
                    <div className="grid gap-3 sm:grid-cols-2">
                        {team.projects.map((proj) => {
                            const canDetach = proj.capabilities ? proj.capabilities.canMoveProject : caps.canDetachProjects;
                            return (
                                <div key={proj.id} className="rounded-xl border border-border p-4 flex items-start justify-between gap-3">
                                    <div className="min-w-0">
                                        <Link href={`/projects/${proj.id}`} className="font-medium hover:underline truncate block">
                                            {proj.name}
                                        </Link>
                                        <p className="text-xs text-muted-foreground mt-1">
                                            {plural(proj._count?.analyses, "analysis", "analyses")} · Updated {formatRelative(proj.updatedAt)}
                                        </p>
                                    </div>
                                    <div className="flex items-center gap-1.5 shrink-0">
                                        <Badge variant="outline" className="text-[10px]">
                                            {roleLabel(proj.myRole)}
                                        </Badge>
                                        {canDetach && (
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                className="h-7 px-2 text-xs text-muted-foreground"
                                                disabled={busyAction}
                                                onClick={() => handleDetachProject(proj.id)}
                                            >
                                                Detach
                                            </Button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </section>

            {/* Members & Invites */}
            <section className="space-y-4">
                <h2 className="text-lg font-medium flex items-center gap-2">
                    <Users className="h-4 w-4" /> Team members ({team.members.length})
                </h2>

                {memberError && (
                    <p role="alert" className="rounded-lg border border-destructive/40 px-3 py-2 text-sm text-destructive">
                        {memberError}
                    </p>
                )}

                {caps.canInviteEditorsViewers && (
                    <div className="rounded-xl border border-border p-4 space-y-3 bg-muted/20">
                        <form onSubmit={handleCreateInvite} className="flex flex-wrap items-center gap-2">
                            <UserPlus className="h-4 w-4 text-muted-foreground" />
                            <select
                                aria-label="Invite role"
                                value={inviteRole}
                                onChange={(e) => setInviteRole(e.target.value as "ADMIN" | "EDITOR" | "VIEWER")}
                                className="h-9 rounded-md border border-input bg-background px-2.5 text-sm"
                            >
                                {caps.canInviteAdmin && <option value="ADMIN">Admin</option>}
                                <option value="EDITOR">Editor</option>
                                <option value="VIEWER">Viewer</option>
                            </select>
                            <Input
                                type="email"
                                value={inviteEmail}
                                onChange={(e) => setInviteEmail(e.target.value)}
                                placeholder="Optional teammate email lock..."
                                className="flex-1 min-w-[200px]"
                            />
                            <Button type="submit" disabled={busyAction}>
                                Create invite link
                            </Button>
                        </form>

                        {lastInviteUrl && (
                            <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-background px-3 py-2 text-xs">
                                <Link2 className="h-3.5 w-3.5 text-primary shrink-0" />
                                <code className="flex-1 truncate font-mono">{lastInviteUrl}</code>
                                <Button type="button" size="sm" variant="ghost" className="h-7 px-2 gap-1" onClick={copyInviteUrl}>
                                    {copiedInvite ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                                    {copiedInvite ? "Copied" : "Copy"}
                                </Button>
                            </div>
                        )}
                    </div>
                )}

                <div className="divide-y divide-border rounded-xl border border-border">
                    {team.members.map((member) => {
                        const isCanonicalOwner = member.userId === team.ownerId || member.role === "OWNER";
                        const canEditThisRole =
                            !isCanonicalOwner &&
                            (member.role === "ADMIN" ? caps.canManageAdmins : caps.canManageRolesBelowOwner);
                        return (
                            <div key={member.id} className="flex items-center justify-between gap-3 px-4 py-3">
                                <div className="min-w-0">
                                    <p className="text-sm font-medium truncate">
                                        {member.user.name || member.user.email}
                                    </p>
                                    <p className="text-xs text-muted-foreground truncate">{member.user.email}</p>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    {canEditThisRole ? (
                                        <select
                                            aria-label={`Role for ${member.user.email || member.user.name}`}
                                            value={member.role}
                                            onChange={(e) =>
                                                void handleRoleChange(
                                                    member.id,
                                                    e.target.value as "ADMIN" | "EDITOR" | "VIEWER",
                                                )
                                            }
                                            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                                        >
                                            {caps.canManageAdmins && <option value="ADMIN">Admin</option>}
                                            <option value="EDITOR">Editor</option>
                                            <option value="VIEWER">Viewer</option>
                                        </select>
                                    ) : (
                                        <Badge variant="outline" className="text-[11px]">
                                            {roleLabel(member.role)}
                                        </Badge>
                                    )}
                                    {canEditThisRole && (
                                        <Button
                                            type="button"
                                            size="icon"
                                            variant="ghost"
                                            className="h-8 w-8 text-destructive hover:text-destructive"
                                            aria-label={`Remove ${member.user.email || member.user.name}`}
                                            onClick={() => void handleRemoveMember(member.id)}
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </Button>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>

                {caps.canInviteEditorsViewers && team.pendingInvites.length > 0 && (
                    <div className="space-y-2 pt-2">
                        <h3 className="text-sm font-medium text-muted-foreground">Pending invites</h3>
                        <div className="divide-y divide-border rounded-xl border border-border">
                            {team.pendingInvites.map((invite) => (
                                <div key={invite.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
                                    <div>
                                        <span className="font-medium">{invite.email || "Anyone with link"}</span>
                                        <span className="ml-2 text-xs text-muted-foreground">
                                            Role: {roleLabel(invite.role)} · Expires {formatRelative(invite.expiresAt)}
                                        </span>
                                    </div>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        className="h-7 text-xs text-destructive hover:text-destructive"
                                        onClick={() => void handleRevokeInvite(invite.id)}
                                    >
                                        Revoke
                                    </Button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </section>
        </div>
    );
}
