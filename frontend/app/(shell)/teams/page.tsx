"use client";

import { plural, roleLabel } from "@/lib/utils"
import { PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style"
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { ArrowUpRight, Check, Folder, Plus, Users, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { createAuthFetcher, swrOptions } from "@/lib/swr-utils";
import { usePlanUsage } from "@/lib/plan-usage";
import { createTeam } from "@/lib/teams-api";
import { useWorkspace } from "@/lib/workspace-context";
import type { TeamSummary } from "@/types/team";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";

export default function TeamsPage() {
    const { token, isLoading: authLoading } = useAuth();
    const { usage } = usePlanUsage(Boolean(token) && !authLoading);
    const canCreateTeam = usage?.plan === "TEAM";
    const showTeamUpgradeHint = Boolean(usage && usage.plan !== "TEAM");
    const {
        activeTeamId,
        isTeamsMode,
        selectTeamWorkspace,
        setPersonalWorkspace,
        refreshTeams,
    } = useWorkspace();
    const authFetch = useAuthFetch();
    const router = useRouter();
    const swrFetcher = useMemo(() => createAuthFetcher(authFetch), [authFetch]);

    const swrKey = useMemo(() => {
        if (!token) return null;
        return [`${process.env.NEXT_PUBLIC_BACKEND_URL}/teams`, token] as const;
    }, [token]);

    const { data: teamsData, isLoading, mutate } = useSWR<TeamSummary[]>(
        swrKey,
        swrFetcher,
        { ...swrOptions, revalidateOnFocus: true },
    );
    const teams = useMemo(() => (Array.isArray(teamsData) ? teamsData : []), [teamsData]);

    const [isCreating, setIsCreating] = useState(false);
    const [newName, setNewName] = useState("");
    const [newDescription, setNewDescription] = useState("");
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (!authLoading && !token) {
            router.replace("/auth/login");
        }
    }, [authLoading, token, router]);

    const handleCreateTeam = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!token || !newName.trim()) return;
        setSubmitting(true);
        try {
            const created = await createTeam(
                token,
                {
                    name: newName.trim(),
                    description: newDescription.trim() || null,
                },
                authFetch,
            );
            await mutate((prev) => [created, ...(Array.isArray(prev) ? prev : [])], { revalidate: true });
            await refreshTeams();
            selectTeamWorkspace(created.id);
            setNewName("");
            setNewDescription("");
            setIsCreating(false);
            toast.success(`Team "${created.name}" created and activated`);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to create team");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="min-h-screen">
            <div className={PAGE_CONTAINER}>
                <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                        <h1 className={PAGE_TITLE}>Teams</h1>
                        <p className="mt-1 text-sm text-muted-foreground">
                            Shared workspaces for specs, collaborative editing, and team roles.
                        </p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                        {isTeamsMode && (
                            <Button
                                type="button"
                                variant="outline"
                                className="rounded-lg"
                                onClick={() => {
                                    setPersonalWorkspace();
                                    toast.success("Switched to Personal workspace");
                                }}
                            >
                                Switch to Personal
                            </Button>
                        )}
                        {canCreateTeam && (
                            <Button
                                type="button"
                                onClick={() => setIsCreating(true)}
                                className="gap-2 rounded-lg bg-foreground text-background hover:bg-foreground/90"
                            >
                                <Plus className="h-4 w-4" /> New team
                            </Button>
                        )}
                    </div>
                </div>

                {showTeamUpgradeHint && (
                    <p className="mt-4 text-sm text-muted-foreground">
                        Shared workspaces come with the Team plan.{" "}
                        <Link href="/pricing" className="underline underline-offset-4 text-foreground">
                            See pricing
                        </Link>
                    </p>
                )}

                {canCreateTeam && isCreating && (
                    <form
                        onSubmit={handleCreateTeam}
                        className="mt-6 rounded-xl border border-border bg-card/50 p-4 space-y-3"
                    >
                        <div className="flex items-center justify-between">
                            <h2 className="text-sm font-medium">Create a team workspace</h2>
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                aria-label="Close create team form"
                                onClick={() => setIsCreating(false)}
                            >
                                <X className="h-4 w-4" />
                            </Button>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                            <Input
                                value={newName}
                                onChange={(e) => setNewName(e.target.value)}
                                placeholder="Team name (e.g. Platform Architecture)"
                                minLength={2}
                                maxLength={80}
                                required
                                autoFocus
                            />
                            <Input
                                value={newDescription}
                                onChange={(e) => setNewDescription(e.target.value)}
                                placeholder="Optional team description..."
                                maxLength={500}
                            />
                        </div>
                        <div className="flex justify-end gap-2">
                            <Button type="button" variant="ghost" onClick={() => setIsCreating(false)}>
                                Cancel
                            </Button>
                            <Button type="submit" disabled={submitting || newName.trim().length < 2}>
                                {submitting ? "Creating..." : "Create team"}
                            </Button>
                        </div>
                    </form>
                )}

                <section className="mt-8">
                    {isLoading || authLoading ? (
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            {Array.from({ length: 3 }).map((_, idx) => (
                                <div key={idx} className="rounded-2xl border border-border p-5 space-y-3">
                                    <Skeleton className="h-5 w-1/2" />
                                    <Skeleton className="h-4 w-full" />
                                    <Skeleton className="h-8 w-1/3" />
                                </div>
                            ))}
                        </div>
                    ) : teams.length === 0 ? (
                        <div className="rounded-2xl border border-dashed border-border py-16 text-center px-4">
                            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                                <Users className="h-5 w-5 text-muted-foreground" />
                            </div>
                            <h2 className="text-lg font-medium">No teams yet</h2>
                            <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                                Create a team to organize shared projects and invite teammates with granular roles.
                            </p>
                            {canCreateTeam ? (
                                <Button
                                    type="button"
                                    onClick={() => setIsCreating(true)}
                                    className="mt-5 gap-2 rounded-lg bg-foreground text-background hover:bg-foreground/90"
                                >
                                    <Plus className="h-4 w-4" /> New team
                                </Button>
                            ) : showTeamUpgradeHint ? (
                                <p className="mt-4 text-sm text-muted-foreground">
                                    Shared workspaces come with the Team plan.{" "}
                                    <Link href="/pricing" className="underline underline-offset-4 text-foreground">
                                        See pricing
                                    </Link>
                                </p>
                            ) : null}
                        </div>
                    ) : (
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                            {teams.map((team) => {
                                const isActive = activeTeamId === team.id;
                                return (
                                    <div
                                        key={team.id}
                                        data-testid={`team-card-${team.id}`}
                                        className="flex flex-col rounded-2xl border border-border bg-card/40 p-5 transition-colors hover:border-foreground/20"
                                    >
                                        <div className="flex items-start justify-between gap-2">
                                            <div className="min-w-0">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <h2 className="text-lg font-semibold truncate">{team.name}</h2>
                                                    <Badge variant="outline" className="text-[10px]">
                                                        {roleLabel(team.myRole)}
                                                    </Badge>
                                                    {isActive && (
                                                        <Badge className="text-[10px]">Active</Badge>
                                                    )}
                                                </div>
                                                <p className="mt-1 text-sm text-muted-foreground line-clamp-2 min-h-[2.5rem]">
                                                    {team.description || "Shared requirements workspace."}
                                                </p>
                                            </div>
                                        </div>

                                        <div className="mt-4 flex items-center gap-4 text-xs text-muted-foreground">
                                            <span className="flex items-center gap-1">
                                                <Users className="h-3.5 w-3.5" />
                                                {plural(team._count?.members ?? 1, "member")}
                                            </span>
                                            <span className="flex items-center gap-1">
                                                <Folder className="h-3.5 w-3.5" />
                                                {plural(team._count?.projects, "project")}
                                            </span>
                                        </div>

                                        <div className="mt-5 pt-3 border-t border-border/70 flex items-center justify-between gap-2">
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant={isActive ? "secondary" : "outline"}
                                                className="h-8 text-xs"
                                                onClick={() => {
                                                    selectTeamWorkspace(team.id);
                                                    router.push("/projects");
                                                }}
                                            >
                                                {isActive ? (
                                                    <>
                                                        <Check className="h-3.5 w-3.5 mr-1" />
                                                        Open workspace
                                                    </>
                                                ) : (
                                                    "Use workspace"
                                                )}
                                            </Button>
                                            <Button asChild variant="ghost" size="sm" className="h-8 text-xs gap-1">
                                                <Link href={`/teams/${team.id}`}>
                                                    Manage
                                                    <ArrowUpRight className="h-3.5 w-3.5" />
                                                </Link>
                                            </Button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </section>
            </div>
        </div>
    );
}
