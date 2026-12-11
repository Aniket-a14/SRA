"use client"

import Link from "next/link"
import { cn, roleLabel } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
    MessageSquare,
    Plus,
    Folder,
    Settings,
    LogOut,
    Search,
    Activity,
    BookOpen,
    Users,
    ChevronsUpDown,
    User as UserIcon,
    Check,
    Building2,
    Shield,
    GitFork,
    KeyRound,
} from "lucide-react"
import { ORG_ENDPOINTS } from "@/lib/org-api"
import { canSwitchToOrganizations, writeAccountMode, writeLastOrgSlug } from "@/lib/account-mode"
import type { OrganizationRecord } from "@/types/organization"
import { PipelineSteps, useOpenDocumentId } from "@/components/pipeline-steps"
import { TeamSidebarSection } from "@/components/team-sidebar-section"
import { analysesInWorkspace, projectsInWorkspace } from "@/lib/workspace-scope"
import { useWorkspace } from "@/lib/workspace-context"
import { usePathname, useRouter } from "next/navigation"
import { useAuth } from "@/lib/auth-context"
import useSWR from "swr"
import { createAuthFetcher, swrOptions } from "@/lib/swr-utils"
import { useAuthFetch } from "@/lib/hooks"
import { useAnalysesList } from "@/lib/use-analyses-list"
import { useCompletionNotifications } from "@/lib/use-completion-notifications"
import { useProviderKeyStatus } from "@/lib/use-provider-key-status"
import { useMemo } from "react"

type AppSidebarProps = React.HTMLAttributes<HTMLDivElement> & {
    /** Rendered inside the mobile drawer (Sheet) rather than the fixed desktop rail. */
    inSheet?: boolean
    onOpenCommandPalette?: () => void
    onOpenActivityCenter?: () => void
    /** Called when a link is followed that may not change the page (a hash-only link). Lets the mobile drawer close. */
    onNavigate?: () => void
}

interface AnalysisHistoryItem {
    id: string
    createdAt: string
    inputPreview: string
    title?: string
    // Returned by GET /analyze and used to spot a run finishing while the user is
    // elsewhere in the app.
    projectId?: string | null
    status?: string
    resultQuality?: string
}

interface ProjectSummary {
    id: string
    name: string
    teamId?: string | null
    organizationId?: string | null
}

function getInitials(name: string) {
    return name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
}

export function AppSidebar({
    className,
    inSheet = false,
    onNavigate,
    onOpenCommandPalette,
    onOpenActivityCenter
}: AppSidebarProps) {
    const router = useRouter()
    const { status: keyStatus } = useProviderKeyStatus()
    const pathname = usePathname()
    const { token, user, logout } = useAuth()
    const {
        teams,
        activeTeam,
        activeTeamId,
        isTeamsMode,
        setPersonalWorkspace,
        selectTeamWorkspace,
    } = useWorkspace()
    const isTeamsRoute = pathname === "/teams" || Boolean(pathname?.startsWith("/teams/"))
    const showingTeams = isTeamsMode || isTeamsRoute
    const authFetch = useAuthFetch()
    const swrFetcher = useMemo(() => createAuthFetcher(authFetch), [authFetch])

    const analysisId = useOpenDocumentId()

    // Live conversation/analysis history rail. Uses adaptive polling (only while runs are active).
    const { items: history } = useAnalysesList<AnalysisHistoryItem>({ activePollIntervalMs: 5000 })

    const runningCount = useMemo(() => {
        return history.filter(item => {
            const s = (item.status || "").toUpperCase()
            return s === "PENDING" || s === "IN_PROGRESS" || s === "QUEUED"
        }).length
    }, [history])

    // Analyses finish server-side minutes after they are started, often while the user is
    // on another page. This watches the list already being polled above and announces the
    // transition — no extra requests, since SWR serves both from one cache entry.
    const { unreadIds, clearUnread, markRead } = useCompletionNotifications(
        history,
        (id) => router.push(`/analysis/${id}`)
    )

    const projectsSwrKey = useMemo(() => {
        if (!token) return null
        return [`${process.env.NEXT_PUBLIC_BACKEND_URL}/projects`, token] as const
    }, [token])
    const sidebarListSwrOptions = useMemo(
        () => ({ ...swrOptions, keepPreviousData: true, dedupingInterval: 10_000 }),
        []
    )
    const { data: projectsData } = useSWR<ProjectSummary[]>(projectsSwrKey, swrFetcher, sidebarListSwrOptions)
    const allProjects = useMemo(() => (Array.isArray(projectsData) ? projectsData : []), [projectsData])
    const { data: orgsPayload } = useSWR<{ data?: { organizations?: OrganizationRecord[] }; organizations?: OrganizationRecord[] }>(
        token && canSwitchToOrganizations(user?.capabilities) ? [ORG_ENDPOINTS.list(), token] : null,
        swrFetcher,
        sidebarListSwrOptions
    )

    const organizations = useMemo(() => {
        const list = orgsPayload?.data?.organizations ?? orgsPayload?.organizations
        return Array.isArray(list) ? list : []
    }, [orgsPayload])

    const projects = useMemo(() => projectsInWorkspace(allProjects, activeTeamId), [allProjects, activeTeamId])
    // Notifications above watch every run; the list below shows this workspace's.
    const recent = useMemo(
        () => analysesInWorkspace(history, allProjects, activeTeamId),
        [history, allProjects, activeTeamId]
    )
    const recentUnread = recent.filter((item) => unreadIds.includes(item.id)).length

    const handleLogout = () => {
        logout()
    }

    return (
        <div className={cn(
            "w-64 border-r border-foreground/10 bg-background flex flex-col",
            inSheet ? "h-full w-full border-r-0" : "h-screen fixed left-0 top-0 z-30",
            className
        )}>
            {/* Room for the drawer's close button, which overlays this corner. */}
            <div className={cn("px-4 py-4 border-b border-foreground/10 shrink-0", inSheet && "pr-14")}>
                <Link href="/" className="flex items-center gap-2 mb-3">
                    <span className="text-xl font-display">SRA</span>
                    <span className="text-[10px] text-muted-foreground font-mono mt-1">MULTI-FORMAT</span>
                </Link>

                {/* Personal / Team Workspace Switcher */}
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button
                            type="button"
                            variant="outline"
                            aria-label="Workspace switcher"
                            data-testid="workspace-switcher"
                            className="w-full justify-between px-2.5 h-8 mb-2.5 text-xs border-foreground/15 bg-muted/20 hover:bg-foreground/5"
                        >
                            <span className="flex items-center gap-1.5 truncate">
                                {showingTeams ? (
                                    <Users className="h-3.5 w-3.5 shrink-0 text-primary" />
                                ) : (
                                    <UserIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                )}
                                <span className="truncate font-medium">
                                    {activeTeam ? activeTeam.name : isTeamsRoute ? "Teams" : "Personal"}
                                </span>
                            </span>
                            <ChevronsUpDown className="h-3 w-3 shrink-0 opacity-60" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-56" align="start">
                        <DropdownMenuLabel className="text-[11px] font-mono uppercase text-muted-foreground">
                            Workspace Mode
                        </DropdownMenuLabel>
                        <DropdownMenuItem
                            onClick={() => {
                                setPersonalWorkspace()
                                if (isTeamsRoute) router.push("/projects")
                            }}
                        >
                            <UserIcon className="mr-2 h-3.5 w-3.5" />
                            <span className="flex-1 truncate">Personal Workspace</span>
                            {!showingTeams && <Check className="h-3.5 w-3.5 ml-2" />}
                        </DropdownMenuItem>
                        {teams.length > 0 && <DropdownMenuSeparator />}
                        {teams.length > 0 && (
                            <DropdownMenuLabel className="text-[11px] font-mono uppercase text-muted-foreground">
                                Teams
                            </DropdownMenuLabel>
                        )}
                        {teams.map((team) => (
                            <DropdownMenuItem
                                key={team.id}
                                onClick={() => selectTeamWorkspace(team.id)}
                            >
                                <Users className="mr-2 h-3.5 w-3.5 text-primary" />
                                <span className="flex-1 truncate">{team.name}</span>
                                <span className="ml-2 text-[10px] text-muted-foreground">{roleLabel(team.myRole)}</span>
                                {activeTeamId === team.id && <Check className="h-3.5 w-3.5 ml-1" />}
                            </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => router.push("/teams")}>
                            <Users className="mr-2 h-3.5 w-3.5" />
                            <span className="flex-1 truncate">Manage teams</span>
                            {isTeamsRoute && !activeTeam && <Check className="h-3.5 w-3.5 ml-2" />}
                        </DropdownMenuItem>
                        {(organizations.length > 0 || user?.capabilities?.isSuperAdmin) && (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuLabel className="text-[11px] font-mono uppercase text-muted-foreground">
                                    Organizations
                                </DropdownMenuLabel>
                                {organizations.map((org) => (
                                    <DropdownMenuItem
                                        key={org.id}
                                        onClick={() => {
                                            writeLastOrgSlug(org.slug)
                                            writeAccountMode("organization")
                                            router.push(`/org/${org.slug}`)
                                        }}
                                    >
                                        <Building2 className="mr-2 h-3.5 w-3.5" />
                                        <span className="flex-1 truncate">{org.name}</span>
                                    </DropdownMenuItem>
                                ))}
                                <DropdownMenuItem
                                    onClick={() => {
                                        writeAccountMode("organization")
                                        router.push("/org")
                                    }}
                                >
                                    <Building2 className="mr-2 h-3.5 w-3.5 text-muted-foreground" />
                                    <span className="flex-1 truncate">
                                        {organizations.length > 0 ? "All organizations" : "Create or open organization"}
                                    </span>
                                </DropdownMenuItem>
                            </>
                        )}
                        {user?.capabilities?.isSuperAdmin && (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuLabel className="text-[11px] font-mono uppercase text-muted-foreground">
                                    Platform Ops
                                </DropdownMenuLabel>
                                <DropdownMenuItem onClick={() => router.push("/admin")}>
                                    <Shield className="mr-2 h-3.5 w-3.5 text-amber-500" />
                                    <span className="flex-1 truncate">Super Admin Portal</span>
                                </DropdownMenuItem>
                            </>
                        )}
                    </DropdownMenuContent>
                </DropdownMenu>

                <div className="flex flex-col gap-1.5">
                    <Button
                        asChild
                        variant="outline"
                        className="w-full justify-start gap-2 rounded-full border-foreground/20 hover:bg-foreground/5"
                    >
                        <Link href={activeTeamId ? `/analysis/new?teamId=${activeTeamId}` : "/analysis/new"}>
                            <Plus className="h-4 w-4" />
                            New analysis
                        </Link>
                    </Button>
                    <Link
                        href="/suites"
                        className={cn(
                            "flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                            pathname === "/suites" || pathname?.startsWith("/suites/")
                                ? "bg-foreground/10 text-foreground"
                                : "text-muted-foreground hover:text-foreground hover:bg-foreground/5"
                        )}
                    >
                        <GitFork className="h-3.5 w-3.5" />
                        Document suites
                    </Link>
                    <Link
                        href="/settings#ai-providers"
                        onClick={() => onNavigate?.()}
                        className={cn(
                            "flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                            keyStatus === "none"
                                ? "bg-amber-500/10 text-amber-700 hover:bg-amber-500/15"
                                : "text-muted-foreground hover:text-foreground hover:bg-foreground/5"
                        )}
                    >
                        <KeyRound className={cn("h-3.5 w-3.5", keyStatus === "none" && "text-amber-600")} />
                        AI keys
                        {keyStatus === "none" && (
                            <span className="ml-auto text-[10px] font-bold uppercase tracking-wide text-amber-700">Add one</span>
                        )}
                    </Link>
                    <Link
                        href="/settings"
                        className={cn(
                            "flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors",
                            pathname === "/settings" || pathname?.startsWith("/settings/")
                                ? "bg-foreground/10 text-foreground"
                                : "text-muted-foreground hover:text-foreground hover:bg-foreground/5"
                        )}
                    >
                        <Settings className="h-3.5 w-3.5" />
                        Settings
                    </Link>
                </div>

                {/* Quick Search, Docs & Activity Center Launcher */}
                <div className="flex items-center gap-1.5 mt-2">
                    <Button
                        variant="ghost"
                        size="sm"
                        className="flex-1 justify-between px-2.5 h-8 text-xs text-muted-foreground hover:text-foreground border border-foreground/10"
                        onClick={() => onOpenCommandPalette && onOpenCommandPalette()}
                    >
                        <span className="flex items-center gap-1.5">
                            <Search className="h-3.5 w-3.5" />
                            Search
                        </span>
                        <kbd className="pointer-events-none inline-flex h-4 select-none items-center gap-0.5 rounded border bg-muted px-1 font-mono text-[9px] font-medium text-muted-foreground opacity-100">
                            ⌘K
                        </kbd>
                    </Button>
                    <Button
                        asChild
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground border border-foreground/10"
                        title="Documentation"
                        aria-label="Documentation"
                    >
                        <Link href="/docs">
                            <BookOpen className="h-3.5 w-3.5" />
                        </Link>
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground border border-foreground/10 relative"
                        title="Activity & Tasks"
                        aria-label="Activity and tasks"
                        onClick={() => onOpenActivityCenter && onOpenActivityCenter()}
                    >
                        <Activity className="h-3.5 w-3.5" />
                        {runningCount > 0 && (
                            <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                        )}
                    </Button>
                </div>
            </div>

            <ScrollArea className="flex-1 min-h-0">
                <PipelineSteps />
                {activeTeamId && <TeamSidebarSection teamId={activeTeamId} />}

                {/* Projects */}
                <div className="px-4 py-4 border-b border-foreground/10">
                    <div className="flex items-center justify-between mb-3">
                        <h2 className="text-xs font-mono uppercase tracking-wide text-muted-foreground">
                            Projects
                        </h2>
                        <Link
                            href="/projects"
                            className="text-xs text-muted-foreground hover:text-foreground"
                        >
                            View all
                        </Link>
                    </div>
                    <div className="space-y-1">
                        {projects.length === 0 && (
                            <p className="text-xs text-muted-foreground/60 px-2 py-1">No projects yet</p>
                        )}
                        {projects.slice(0, 5).map((project) => (
                            <Link
                                key={project.id}
                                href={`/projects/${project.id}`}
                                className="w-full flex items-center gap-2 px-2 py-2 text-sm text-left truncate text-muted-foreground hover:text-foreground hover:bg-foreground/5 transition-colors"
                            >
                                <Folder className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">{project.name}</span>
                            </Link>
                        ))}
                    </div>
                </div>

                {/* Recent analyses */}
                <div className="px-4 py-4">
                    <div className="flex items-center justify-between mb-3">
                        <h2 className="text-xs font-mono uppercase tracking-wide text-muted-foreground flex items-center gap-2">
                            Recent analyses
                            {recentUnread > 0 && (
                                <span
                                    aria-label={`${recentUnread} analysis${recentUnread === 1 ? "" : "es"} finished`}
                                    className="inline-flex items-center justify-center min-w-4 h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-semibold tabular-nums"
                                >
                                    {recentUnread}
                                </span>
                            )}
                        </h2>
                        <Link
                            href="/analysis"
                            onClick={() => clearUnread()}
                            className="text-xs text-muted-foreground hover:text-foreground"
                        >
                            View all
                        </Link>
                    </div>
                    <div className="space-y-1">
                        {recent.length === 0 && (
                            <p className="text-xs text-muted-foreground/60 px-2 py-1">No analyses yet</p>
                        )}
                        {recent.slice(0, 15).map((item) => (
                            <Link
                                key={item.id}
                                href={`/analysis/${item.id}`}
                                onClick={() => markRead(item.id)}
                                className={cn(
                                    "w-full flex items-center gap-2 px-2 py-2 text-sm text-left truncate transition-colors",
                                    item.id === analysisId ? "bg-foreground/5 text-foreground" : "text-muted-foreground hover:text-foreground hover:bg-foreground/5"
                                )}
                            >
                                <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">{item.title || item.inputPreview || "Untitled"}</span>
                                {unreadIds.includes(item.id) && (
                                    <span className="ml-auto h-1.5 w-1.5 rounded-full bg-primary shrink-0" aria-label="Finished" />
                                )}
                            </Link>
                        ))}
                    </div>
                </div>
            </ScrollArea>

            {/* User menu */}
            <div className="border-t border-foreground/10 p-3 shrink-0">
                {user && (
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button className="w-full flex items-center gap-2 px-2 py-2 hover:bg-foreground/5 transition-colors" aria-label="User menu">
                                <Avatar className="h-7 w-7">
                                    <AvatarImage src={user.image} alt={user.name} />
                                    <AvatarFallback className="text-xs">{getInitials(user.name)}</AvatarFallback>
                                </Avatar>
                                <span className="text-sm truncate">{user.name}</span>
                            </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent className="w-56" align="start">
                            <DropdownMenuLabel className="font-normal">
                                <div className="flex flex-col space-y-1">
                                    <p className="text-sm font-medium leading-none">{user.name}</p>
                                    <p className="text-xs leading-none text-muted-foreground">{user.email}</p>
                                </div>
                            </DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => router.push("/projects")}>
                                <Folder className="mr-2 h-4 w-4" />
                                Projects
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => router.push("/teams")}>
                                <Users className="mr-2 h-4 w-4" />
                                Teams
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => router.push("/settings")}>
                                <Settings className="mr-2 h-4 w-4" />
                                Settings
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => router.push("/docs")}>
                                <BookOpen className="mr-2 h-4 w-4" />
                                Documentation
                            </DropdownMenuItem>
                            {user?.capabilities?.isSuperAdmin && (
                                <DropdownMenuItem onClick={() => router.push("/admin")}>
                                    <Shield className="mr-2 h-4 w-4 text-amber-500" />
                                    Super Admin Portal
                                </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive">
                                <LogOut className="mr-2 h-4 w-4" />
                                Log out
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            </div>
        </div>
    )
}
