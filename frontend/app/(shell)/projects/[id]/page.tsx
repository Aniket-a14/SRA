"use client";

import { PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style"
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch, useRevalidateOnRestore } from "@/lib/hooks";
import { createAuthFetcher } from "@/lib/swr-utils";
import useSWR, { useSWRConfig } from "swr";
import { updateProject, deleteProject } from "@/lib/projects-api";
import { useWorkspace } from "@/lib/workspace-context";
import { Project } from "@/types/project";
import { cleanInputText } from "@/lib/utils";

import Link from "next/link";
import { toast } from "sonner";
import { formatAbsolute } from "@/lib/format-date";
import { ArrowLeft, Edit2, Trash2, FileText, Calendar, Plus, Users, GitFork } from "lucide-react";
import { ShareProjectDialog } from "@/components/collab/share-project-dialog";
import { getAnalysisQualityState } from "@/lib/analysis-quality";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { useRouter, useParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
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
} from "@/components/ui/alert-dialog"

export default function ProjectDetailPage() {
    const { token, isLoading: isAuthLoading } = useAuth();
    const { teams, refreshWorkspaceData } = useWorkspace();
    const { mutate: globalMutate } = useSWRConfig();
    const params = useParams();
    const router = useRouter();
    const authFetch = useAuthFetch();
    const projectId = typeof params.id === "string" ? params.id : null;
    const { data: project, error, isLoading, mutate } = useSWR<Project>(
        token && projectId ? [`${process.env.NEXT_PUBLIC_BACKEND_URL}/projects/${projectId}`, token] : null,
        createAuthFetcher(authFetch),
        {
            refreshInterval: data => data?.analyses?.some(a => ["PENDING", "IN_PROGRESS", "QUEUED"].includes(a.status || "")) ? 3000 : 0,
            shouldRetryOnError: (err) => ![401, 403, 404].includes(err?.status),
            errorRetryInterval: 3000,
            revalidateOnFocus: true,
        }
    );
    useRevalidateOnRestore(() => { void mutate(); }, !!token && !!projectId);
    const [isEditing, setIsEditing] = useState(false);
    const [editName, setEditName] = useState("");
    const [editDesc, setEditDesc] = useState("");
    const [isShareOpen, setIsShareOpen] = useState(false);
    const [isMovingWorkspace, setIsMovingWorkspace] = useState(false);

    useEffect(() => {
        if (!isAuthLoading && !token) router.replace("/auth/login");
    }, [isAuthLoading, token, router]);

    const handleUpdate = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            const updated = await updateProject(token!, project!.id, {
                name: editName,
                description: editDesc
            }, authFetch);
            await mutate(current => current ? { ...current, ...updated, analyses: current.analyses } : updated, { revalidate: true });
            await refreshWorkspaceData();
            setIsEditing(false);
            toast.success("Project updated");
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Failed to update project");
        }
    };

    const handleMoveWorkspace = async (nextTeamId: string | null) => {
        if (!project || !token) return;
        setIsMovingWorkspace(true);
        try {
            const updated = await updateProject(token, project.id, {
                teamId: nextTeamId,
                expectedTeamId: project.teamId ?? null,
            }, authFetch);
            await mutate(current => current ? { ...current, ...updated, analyses: current.analyses } : updated, { revalidate: true });
            await refreshWorkspaceData();
            toast.success(nextTeamId ? "Project moved to team workspace" : "Project moved to Personal workspace");
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Failed to move project");
        } finally {
            setIsMovingWorkspace(false);
        }
    };

    const handleDelete = async () => {
        try {
            await deleteProject(token!, project!.id, authFetch);
            await refreshWorkspaceData();
            toast.success("Project deleted");
            router.push("/projects");
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Failed to delete project");
        }
    };

    if (!project && (isLoading || isAuthLoading)) return (
        <div className={PAGE_CONTAINER}>
            <Skeleton className="h-4 w-24 mb-8" />
            <Skeleton className="h-9 w-1/2" />
            <Skeleton className="mt-3 h-4 w-3/4" />
            <div className="mt-10 grid gap-4 sm:grid-cols-2">
                {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="rounded-xl border border-border p-5 space-y-3">
                        <Skeleton className="h-5 w-1/2" />
                        <Skeleton className="h-4 w-full" />
                        <Skeleton className="h-4 w-4/5" />
                    </div>
                ))}
            </div>
        </div>
    );
    const errorStatus = (error as { status?: number } | undefined)?.status;
    if (error && (errorStatus === 403 || errorStatus === 404)) {
        return (
            <div className="max-w-[640px] mx-auto px-6 py-16 space-y-4" role="alert">
                <h1 className="text-xl font-semibold">Project unavailable</h1>
                <p className="text-sm text-muted-foreground">
                    You no longer have access to this project, or it was moved or removed.
                </p>
                <Button variant="outline" onClick={() => {
                    void globalMutate([`${process.env.NEXT_PUBLIC_BACKEND_URL}/projects`, token]);
                    router.push("/projects");
                }}>
                    Back to projects
                </Button>
            </div>
        );
    }
    if (!project) return error ? (
        <div className="p-8" role="alert">
            <p>Could not load this project.</p>
            <Button variant="outline" onClick={() => void mutate()}>Retry</Button>
        </div>
    ) : null;

    const canEditContent = project.capabilities ? project.capabilities.canEditContent : (!project.myRole || project.myRole !== "VIEWER");
    const canDeleteProject = project.capabilities ? project.capabilities.canDeleteProject : (!project.myRole || project.myRole === "OWNER");
    const canMoveProject = project.capabilities ? project.capabilities.canMoveProject : (!project.myRole || project.myRole === "OWNER");
    const canManageShares = project.capabilities ? project.capabilities.canManageProjectShares : (!project.myRole || project.myRole === "OWNER");
    const writableTeams = teams.filter((t) => t.capabilities?.canAttachProjects);

    return (
        <div className={PAGE_CONTAINER}>
            <Link href="/projects" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground mb-8 transition-colors">
                <ArrowLeft size={14} className="mr-2" /> Back to projects
            </Link>

            {isEditing ? (
                <form onSubmit={handleUpdate} className="border border-foreground/10 p-6 mb-10 space-y-4">
                    <div>
                        <label htmlFor="project-name" className="block text-xs font-mono uppercase tracking-wide text-muted-foreground mb-2">Project name</label>
                        <Input
                            id="project-name"
                            type="text"
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            required
                        />
                    </div>
                    <div>
                        <label htmlFor="project-description" className="block text-xs font-mono uppercase tracking-wide text-muted-foreground mb-2">Description</label>
                        <Textarea
                            id="project-description"
                            value={editDesc}
                            onChange={(e) => setEditDesc(e.target.value)}
                            rows={3}
                        />
                    </div>
                    <div className="flex gap-3">
                        <Button type="submit" className="bg-foreground hover:bg-foreground/90 text-background rounded-full">
                            Save changes
                        </Button>
                        <Button type="button" variant="outline" className="rounded-full" onClick={() => setIsEditing(false)}>
                            Cancel
                        </Button>
                    </div>
                </form>
            ) : (
                <div className="mb-10 flex flex-col gap-4 border-b border-foreground/10 pb-6 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                        <div className="flex items-center gap-2.5 flex-wrap mb-2">
                            <h1 className={PAGE_TITLE}>{project?.name}</h1>
                            {project.team ? (
                                <Link
                                    href={`/teams/${project.team.id}`}
                                    className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary hover:bg-primary/15"
                                >
                                    <Users size={12} /> {project.team.name}
                                </Link>
                            ) : (
                                <span className="inline-flex items-center rounded-full border border-border px-2.5 py-0.5 text-xs text-muted-foreground">
                                    Personal
                                </span>
                            )}
                        </div>
                        <p className="text-muted-foreground">{project?.description}</p>
                        <div className="flex gap-4 mt-4 text-sm text-muted-foreground">
                            <span className="flex items-center gap-1 font-mono text-xs">
                                <Calendar size={13} /> Created {formatAbsolute(project!.createdAt)}
                            </span>
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                        {canMoveProject && (project.team || writableTeams.length > 0) && (
                            <select
                                aria-label="Workspace assignment"
                                disabled={isMovingWorkspace}
                                value={project.teamId || ""}
                                onChange={(e) => void handleMoveWorkspace(e.target.value || null)}
                                className="h-8 rounded-full border border-input bg-background px-3 text-xs text-foreground"
                            >
                                <option value="">Personal Workspace</option>
                                {writableTeams.map((t) => (
                                    <option key={t.id} value={t.id}>
                                        Team: {t.name}
                                    </option>
                                ))}
                                {project.team && !writableTeams.some((t) => t.id === project.team?.id) && (
                                    <option value={project.team.id}>Team: {project.team.name}</option>
                                )}
                            </select>
                        )}
                        <Button
                            variant="outline"
                            size="sm"
                            className="rounded-full gap-1.5 text-xs"
                            onClick={() => setIsShareOpen(true)}
                        >
                            <Users size={14} /> {canManageShares ? "Share" : "Members"}
                        </Button>
                        {canEditContent && (
                            <Button variant="ghost" size="icon" onClick={() => {
                                setEditName(project.name);
                                setEditDesc(project.description || "");
                                setIsEditing(true);
                            }} aria-label="Edit project">
                                <Edit2 size={16} />
                            </Button>
                        )}
                        {canDeleteProject && (
                            <AlertDialog>
                                    <AlertDialogTrigger asChild>
                                        <Button variant="ghost" size="icon" className="text-destructive hover:text-destructive" aria-label="Delete project">
                                            <Trash2 size={16} />
                                        </Button>
                                    </AlertDialogTrigger>
                                    <AlertDialogContent>
                                        <AlertDialogHeader>
                                            <AlertDialogTitle>Are you absolutely sure?</AlertDialogTitle>
                                            <AlertDialogDescription>
                                                This action cannot be undone. This will permanently delete your project and remove all associated analyses.
                                            </AlertDialogDescription>
                                        </AlertDialogHeader>
                                        <AlertDialogFooter>
                                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                                            <AlertDialogAction onClick={handleDelete} className="bg-destructive hover:bg-destructive/90">Delete</AlertDialogAction>
                                        </AlertDialogFooter>
                                    </AlertDialogContent>
                                </AlertDialog>
                        )}
                    </div>
                </div>
            )}

            <div className="space-y-6">
                <div className="flex justify-between items-center">
                    <h2 className="text-xl font-display flex items-center gap-2">
                        <FileText size={20} /> Recent analyses
                    </h2>
                    {canEditContent && (
                        <div className="flex flex-wrap items-center gap-2">
                            <Button asChild variant="outline" className="rounded-full gap-2">
                                <Link href={`/suites/new?projectId=${project?.id}`}>
                                    <GitFork size={15} /> New suite
                                </Link>
                            </Button>
                            <Button
                                asChild
                                className="bg-foreground hover:bg-foreground/90 text-background rounded-full gap-2"
                            >
                                <Link href={`/analysis/new?projectId=${project?.id}`}>
                                    <Plus size={16} /> New analysis
                                </Link>
                            </Button>
                        </div>
                    )}
                </div>

                {project?.analyses && project.analyses.length > 0 ? (
                    <div className="grid gap-3">
                        {project.analyses.map(analysis => {
                            const qualityState = getAnalysisQualityState(analysis);
                            return (
                                <Link key={analysis.id} href={`/analysis/${analysis.id}`}>
                                    <div className="p-4 border border-foreground/10 hover:border-foreground/30 hover:bg-foreground/[0.02] transition-all duration-300">
                                        <div className="flex justify-between items-center mb-1">
                                            <h3 className="font-medium">{analysis.title || `Analysis ${analysis.version}`}</h3>
                                            <span className="text-xs font-mono text-muted-foreground">v{analysis.version}</span>
                                        </div>
                                        <p className="text-sm text-muted-foreground line-clamp-1">
                                            {cleanInputText(analysis.inputText || "")}
                                        </p>
                                        {qualityState.isNeedsWork && qualityState.reasons.length > 0 && (
                                            <p className="text-xs text-amber-700 dark:text-amber-300 line-clamp-2 mt-1.5">
                                                {qualityState.reasons[0]}
                                            </p>
                                        )}
                                        <div className="flex justify-between mt-2 text-xs text-muted-foreground font-mono">
                                            <span>{formatAbsolute(analysis.createdAt)}</span>
                                            <span className={qualityState.isNeedsWork ? "text-amber-600 dark:text-amber-400 font-medium" : undefined}>
                                                {qualityState.label}
                                            </span>
                                        </div>
                                    </div>
                                </Link>
                            );
                        })}
                    </div>
                ) : (
                    <EmptyState
                        icon={FileText}
                        heading="No analyses yet"
                        description="Start a new analysis to turn this project's requirements into a spec."
                        cta={canEditContent ? { label: "New analysis", onClick: () => router.push(`/analysis/new?projectId=${project?.id}`) } : undefined}
                    />
                )}
            </div>

            {token && project && (
                <ShareProjectDialog
                    projectId={project.id}
                    projectName={project.name}
                    token={token}
                    authFetch={authFetch}
                    open={isShareOpen}
                    onOpenChange={setIsShareOpen}
                />
            )}
        </div>
    );
}
