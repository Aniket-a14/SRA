"use client"

/** Who is in the selected team. Personal has no equivalent, so this only shows for a team. */
import { roleLabel } from "@/lib/utils"
import { useMemo } from "react"
import Link from "next/link"
import useSWR from "swr"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { createAuthFetcher, swrOptions } from "@/lib/swr-utils"
import type { TeamDetail } from "@/types/team"

const SHOWN = 5

export function TeamSidebarSection({ teamId }: { teamId: string }) {
    const { token } = useAuth()
    const authFetch = useAuthFetch()
    const fetcher = useMemo(() => createAuthFetcher(authFetch), [authFetch])
    const { data: team } = useSWR<TeamDetail>(
        token ? [`${process.env.NEXT_PUBLIC_BACKEND_URL}/teams/${teamId}`, token] : null,
        fetcher,
        swrOptions
    )
    const members = Array.isArray(team?.members) ? team.members : []

    return (
        <div className="px-4 py-4 border-b border-foreground/10">
            <div className="flex items-center justify-between mb-3">
                <h2 className="text-xs font-mono uppercase tracking-wide text-muted-foreground">
                    Team{members.length > 0 ? ` (${members.length})` : ""}
                </h2>
                <Link href={`/teams/${teamId}`} className="text-xs text-muted-foreground hover:text-foreground">
                    Manage
                </Link>
            </div>
            <ul className="space-y-1">
                {members.slice(0, SHOWN).map((member) => {
                    const name = member.user?.name || member.user?.email || "Member"
                    return (
                        <li key={member.id} className="flex items-center gap-2 px-2 py-1 text-sm text-muted-foreground">
                            <Avatar className="h-5 w-5">
                                <AvatarImage src={member.user?.image ?? undefined} alt="" />
                                <AvatarFallback className="text-[9px]">{name.slice(0, 2).toUpperCase()}</AvatarFallback>
                            </Avatar>
                            <span className="truncate">{name}</span>
                            <span className="ml-auto shrink-0 text-[10px]">{roleLabel(member.role)}</span>
                        </li>
                    )
                })}
            </ul>
            {members.length > SHOWN && (
                <p className="px-2 pt-1 text-xs text-muted-foreground">+{members.length - SHOWN} more</p>
            )}
        </div>
    )
}
