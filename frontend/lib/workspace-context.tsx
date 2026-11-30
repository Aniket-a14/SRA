"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import useSWR, { useSWRConfig } from "swr";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { createAuthFetcher, swrOptions } from "@/lib/swr-utils";
import type { TeamSummary } from "@/types/team";

export type WorkspaceSelection =
    | { mode: "personal" }
    | { mode: "team"; teamId: string };

interface WorkspaceContextValue {
    workspace: WorkspaceSelection;
    teams: TeamSummary[];
    activeTeam: TeamSummary | null;
    activeTeamId: string | null;
    isTeamsMode: boolean;
    isLoadingTeams: boolean;
    setPersonalWorkspace: () => void;
    selectTeamWorkspace: (teamId: string) => void;
    refreshTeams: () => Promise<void>;
    refreshWorkspaceData: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(undefined);

const STORAGE_PREFIX = "sra:workspace:";

function readStoredSelection(userId: string): WorkspaceSelection {
    if (typeof window === "undefined") return { mode: "personal" };
    try {
        const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
        if (!raw) return { mode: "personal" };
        const parsed = JSON.parse(raw) as Partial<WorkspaceSelection>;
        if (parsed.mode === "team" && typeof parsed.teamId === "string" && parsed.teamId.trim()) {
            return { mode: "team", teamId: parsed.teamId };
        }
    } catch {
        // Ignore storage errors in private mode.
    }
    return { mode: "personal" };
}

function writeStoredSelection(userId: string, selection: WorkspaceSelection) {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(selection));
    } catch {
        // Ignore storage errors.
    }
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
    const { token, user } = useAuth();
    const authFetch = useAuthFetch();
    const { mutate: globalMutate } = useSWRConfig();
    const swrFetcher = useMemo(() => createAuthFetcher(authFetch), [authFetch]);

    const userId = user?.id || null;
    const [storedUserId, setStoredUserId] = useState<string | null>(null);
    const [selection, setSelection] = useState<WorkspaceSelection>({ mode: "personal" });

    // Hydrate workspace choice when signed-in user changes without calling setState inside an effect body synchronously.
    useEffect(() => {
        let active = true;
        Promise.resolve().then(() => {
            if (!active) return;
            if (!userId) {
                setStoredUserId(null);
                setSelection({ mode: "personal" });
                return;
            }
            if (storedUserId !== userId) {
                setStoredUserId(userId);
                setSelection(readStoredSelection(userId));
            }
        });
        return () => {
            active = false;
        };
    }, [userId, storedUserId]);

    const teamsSwrKey = useMemo(() => {
        if (!token) return null;
        return [`${process.env.NEXT_PUBLIC_BACKEND_URL}/teams`, token] as const;
    }, [token]);

    const { data: teamsData, isLoading: isLoadingTeams, mutate: mutateTeams } = useSWR<TeamSummary[]>(
        teamsSwrKey,
        swrFetcher,
        {
            ...swrOptions,
            revalidateOnFocus: true,
        },
    );

    const teams = useMemo(() => (Array.isArray(teamsData) ? teamsData : []), [teamsData]);

    const activeTeam = useMemo(() => {
        if (selection.mode !== "team") return null;
        return teams.find((t) => t.id === selection.teamId) || null;
    }, [selection, teams]);

    // If user left or was removed from the selected team after teams finished loading, revert to Personal cleanly.
    useEffect(() => {
        if (!userId || !token || isLoadingTeams || !teamsData) return;
        if (selection.mode === "team" && !teams.some((t) => t.id === selection.teamId)) {
            Promise.resolve().then(() => {
                setSelection({ mode: "personal" });
                writeStoredSelection(userId, { mode: "personal" });
            });
        }
    }, [userId, token, isLoadingTeams, teamsData, teams, selection]);

    const setPersonalWorkspace = useCallback(() => {
        const next: WorkspaceSelection = { mode: "personal" };
        setSelection(next);
        if (userId) writeStoredSelection(userId, next);
    }, [userId]);

    const selectTeamWorkspace = useCallback(
        (teamId: string) => {
            if (!teamId) return;
            const next: WorkspaceSelection = { mode: "team", teamId };
            setSelection(next);
            if (userId) writeStoredSelection(userId, next);
        },
        [userId],
    );

    const refreshTeams = useCallback(async () => {
        await mutateTeams();
    }, [mutateTeams]);

    const refreshWorkspaceData = useCallback(async () => {
        if (!token) return;
        const base = process.env.NEXT_PUBLIC_BACKEND_URL;
        await Promise.all([
            mutateTeams(),
            globalMutate([`${base}/projects`, token]),
            globalMutate([`${base}/analyze`, token]),
        ]);
    }, [token, mutateTeams, globalMutate]);

    const effectiveWorkspace = useMemo<WorkspaceSelection>(
        () => (activeTeam ? { mode: "team", teamId: activeTeam.id } : { mode: "personal" }),
        [activeTeam],
    );

    const value = useMemo<WorkspaceContextValue>(
        () => ({
            workspace: effectiveWorkspace,
            teams,
            activeTeam,
            activeTeamId: activeTeam?.id || null,
            isTeamsMode: Boolean(activeTeam),
            isLoadingTeams,
            setPersonalWorkspace,
            selectTeamWorkspace,
            refreshTeams,
            refreshWorkspaceData,
        }),
        [
            effectiveWorkspace,
            teams,
            activeTeam,
            isLoadingTeams,
            setPersonalWorkspace,
            selectTeamWorkspace,
            refreshTeams,
            refreshWorkspaceData,
        ],
    );

    return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
    const ctx = useContext(WorkspaceContext);
    if (!ctx) {
        return {
            workspace: { mode: "personal" },
            teams: [],
            activeTeam: null,
            activeTeamId: null,
            isTeamsMode: false,
            isLoadingTeams: false,
            setPersonalWorkspace: () => {},
            selectTeamWorkspace: () => {},
            refreshTeams: async () => {},
            refreshWorkspaceData: async () => {},
        };
    }
    return ctx;
}
