"use client"

import { useMemo } from "react"
import useSWR from "swr"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { createAuthFetcher, swrOptions } from "@/lib/swr-utils"
import { useWorkspace } from "@/lib/workspace-context"
import { analysesInWorkspace, type ScopedProject } from "@/lib/workspace-scope"

/** The analyses that belong to the selected workspace. Shares the project list's cache entry. */
export function useWorkspaceAnalyses<A extends { projectId?: string | null }>(analyses: A[]): A[] {
    const { token } = useAuth()
    const authFetch = useAuthFetch()
    const fetcher = useMemo(() => createAuthFetcher(authFetch), [authFetch])
    const { activeTeamId } = useWorkspace()
    const { data } = useSWR<ScopedProject[]>(
        token ? [`${process.env.NEXT_PUBLIC_BACKEND_URL}/projects`, token] : null,
        fetcher,
        swrOptions
    )
    return useMemo(
        () => analysesInWorkspace(analyses, Array.isArray(data) ? data : [], activeTeamId),
        [analyses, data, activeTeamId]
    )
}
