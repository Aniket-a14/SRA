"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch, useRevalidateOnRestore } from "@/lib/hooks";
import { createAuthFetcher } from "@/lib/swr-utils";
import useSWR from "swr";
import { updateProject, deleteProject } from "@/lib/projects-api";
import { Project } from "@/types/project";
import { cleanInputText } from "@/lib/utils";

import Link from "next/link";
import { toast } from "sonner";
import { formatAbsolute } from "@/lib/format-date";
import { ArrowLeft, Edit2, Trash2, FileText, Calendar, Plus, Users } from "lucide-react";
import { ShareProjectDialog } from "@/components/collab/share-project-dialog";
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
            await mutate(current => current ? { ...current, ...updated } : updated, { revalidate: true });
            setIsEditing(false);
            toast.success("Project updated");
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Failed to update project");
        }
    };

    const handleDelete = async () => {
        try {
            await deleteProject(token!, project!.id, authFetch);
            toast.success("Project deleted");
            router.push("/projects");
        } catch (e) {
            toast.error(e instanceof Error ? e.message : "Failed to delete project");
        }
    };

    if (isLoading || isAuthLoading) return (
        <div className="max-w-[1000px] mx-auto px-4 sm:px-6 lg:px-10 py-8 sm:py-12">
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
    if (!project) return error ? (
        <div className="p-8" role="alert">
            <p>Could not load this project.</p>
            <Button variant="outline" onClick={() => void mutate()}>Retry</Button>
        </div>
    ) : null;

    return (
        <div className="max-w-[1000px] mx-auto px-4 sm:px-6 lg:px-10 py-8 sm:py-12">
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
                <div className="flex justify-between items-start mb-10 border-b border-foreground/10 pb-6">
                    <div>
                        <h1 className="text-3xl lg:text-4xl font-display tracking-tight mb-2">{project?.name}</h1>
                        <p className="text-muted-foreground">{project?.description}</p>
                        <div className="flex gap-4 mt-4 text-sm text-muted-foreground">
                            <span className="flex items-center gap-1 font-mono text-xs">
                                <Calendar size={13} /> Created {formatAbsolute(project!.createdAt)}
                            </span>
                        </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                        <Button
                            variant="outline"
                            size="sm"
                            className="rounded-full gap-1.5 text-xs"
                            onClick={() => setIsShareOpen(true)}
                        >
                            <Users size={14} /> {!project.myRole || project.myRole === "OWNER" ? "Share" : "Team"}
                        </Button>
                        {(!project.myRole || project.myRole === "OWNER") && (
                            <>
                                <Button variant="ghost" size="icon" onClick={() => {
                                    setEditName(project.name);
                                    setEditDesc(project.description || "");
                                    setIsEditing(true);
                                }} aria-label="Edit project">
                                    <Edit2 size={16} />
                                </Button>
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
                            </>
                        )}
                    </div>
                </div>
            )}

            <div className="space-y-6">
                <div className="flex justify-between items-center">
                    <h2 className="text-xl font-display flex items-center gap-2">
                        <FileText size={20} /> Recent analyses
                    </h2>
                    {project.myRole !== "VIEWER" && (
                        <Button
                            asChild
                            className="bg-foreground hover:bg-foreground/90 text-background rounded-full gap-2"
                        >
                            <Link href={`/analysis/new?projectId=${project?.id}`}>
                                <Plus size={16} /> New analysis
                            </Link>
                        </Button>
                    )}
                </div>

                {project?.analyses && project.analyses.length > 0 ? (
                    <div className="grid gap-3">
                        {project.analyses.map(analysis => (
                            <Link key={analysis.id} href={`/analysis/${analysis.id}`}>
                                <div className="p-4 border border-foreground/10 hover:border-foreground/30 hover:bg-foreground/[0.02] transition-all duration-300">
                                    <div className="flex justify-between items-center mb-1">
                                        <h3 className="font-medium">{analysis.title || `Analysis ${analysis.version}`}</h3>
                                        <span className="text-xs font-mono text-muted-foreground">v{analysis.version}</span>
                                    </div>
                                    <p className="text-sm text-muted-foreground line-clamp-1">
                                        {cleanInputText(analysis.inputText || "")}
                                    </p>
                                    <div className="flex justify-between mt-2 text-xs text-muted-foreground font-mono">
                                        <span>{formatAbsolute(analysis.createdAt)}</span>
                                        <span>{analysis.status === "FAILED" ? (analysis.resultQuality === "PARTIAL" ? "Failed · partial draft" : "Failed") :
                                            ["PENDING", "IN_PROGRESS", "QUEUED"].includes(analysis.status || "") ? "In progress" :
                                                analysis.status === "COMPLETED" ? (analysis.resultQuality === "PARTIAL" ? "Partial" : "Complete") : analysis.status}</span>
                                    </div>
                                </div>
                            </Link>
                        ))}
                    </div>
                ) : (
                    <EmptyState
                        icon={FileText}
                        heading="No analyses yet"
                        description="Start a new analysis to turn this project's requirements into a spec."
                        cta={project.myRole !== "VIEWER" ? { label: "New analysis", onClick: () => router.push(`/analysis/new?projectId=${project?.id}`) } : undefined}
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
