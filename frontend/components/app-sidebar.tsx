"use client"

import Link from "next/link"
import { cn } from "@/lib/utils"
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
    FileText,
    ShieldCheck,
    Bot,
    Sparkles,
    Database,
    Lock,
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
} from "lucide-react"
import { useLayer } from "@/lib/layer-context"
import { useWorkspace } from "@/lib/workspace-context"
import { useRouter, useParams } from "next/navigation"
import { useAuth } from "@/lib/auth-context"
import useSWR from "swr"
import { createAuthFetcher, swrOptions } from "@/lib/swr-utils"
import { useAuthFetch } from "@/lib/hooks"
import { useAnalysesList } from "@/lib/use-analyses-list"
import { useCompletionNotifications } from "@/lib/use-completion-notifications"
import { useMemo } from "react"

type AppSidebarProps = React.HTMLAttributes<HTMLDivElement> & {
    /** Rendered inside the mobile drawer (Sheet) rather than the fixed desktop rail. */
    inSheet?: boolean
    onOpenCommandPalette?: () => void
    onOpenActivityCenter?: () => void
}

interface AnalysisHistoryItem {
    id: string
    createdAt: string
    inputPreview: string
    title?: string
    // Returned by GET /analyze and used to spot a run finishing while the user is
    // elsewhere in the app.
    status?: string
    resultQuality?: string
}

interface ProjectSummary {
    id: string
    name: string
    teamId?: string | null
}

const layers = [
    { id: 1, label: "Structured Input", icon: FileText },
    { id: 2, label: "Validation Gate", icon: ShieldCheck },
    { id: 3, label: "Drafting", icon: Bot },
    { id: 4, label: "Refinement", icon: Sparkles },
    { id: 5, label: "Knowledge Base", icon: Database },
] as const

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
    onOpenCommandPalette,
    onOpenActivityCenter
}: AppSidebarProps) {
    const { currentLayer, setLayer, isLayerLocked, maxAllowedLayer, isFinalized } = useLayer()
    const router = useRouter()
    const params = useParams()
    const { token, user, logout } = useAuth()
    const {
        teams,
        activeTeam,
        activeTeamId,
        isTeamsMode,
        setPersonalWorkspace,
        selectTeamWorkspace,
    } = useWorkspace()
    const authFetch = useAuthFetch()
    const swrFetcher = useMemo(() => createAuthFetcher(authFetch), [authFetch])

    const analysisId = params?.id as string | undefined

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
    const { unreadCount, unreadIds, clearUnread, markRead } = useCompletionNotifications(
        history,
        (id) => router.push(`/analysis/${id}`)
    )

    const projectsSwrKey = useMemo(() => {
        if (!token) return null
        return [`${process.env.NEXT_PUBLIC_BACKEND_URL}/projects`, token] as const
    }, [token])
    const { data: projectsData } = useSWR<ProjectSummary[]>(projectsSwrKey, swrFetcher, swrOptions)
    const projects = useMemo(() => {
        const list = Array.isArray(projectsData) ? projectsData : []
        if (activeTeamId) {
            return list.filter((project) => project.teamId === activeTeamId)
        }
        return list.filter((project) => !project.teamId)
    }, [projectsData, activeTeamId])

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
                                {isTeamsMode ? (
                                    <Users className="h-3.5 w-3.5 shrink-0 text-primary" />
                                ) : (
                                    <UserIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                )}
                                <span className="truncate font-medium">
                                    {activeTeam ? activeTeam.name : "Personal"}
                                </span>
                            </span>
                            <ChevronsUpDown className="h-3 w-3 shrink-0 opacity-60" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-56" align="start">
                        <DropdownMenuLabel className="text-[11px] font-mono uppercase text-muted-foreground">
                            Workspace Mode
                        </DropdownMenuLabel>
                        <DropdownMenuItem onClick={() => setPersonalWorkspace()}>
                            <UserIcon className="mr-2 h-3.5 w-3.5" />
                            <span className="flex-1 truncate">Personal Workspace</span>
                            {!isTeamsMode && <Check className="h-3.5 w-3.5 ml-2" />}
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
                                <span className="ml-2 text-[10px] font-mono text-muted-foreground">{team.myRole}</span>
                                {activeTeamId === team.id && <Check className="h-3.5 w-3.5 ml-1" />}
                            </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => router.push("/teams")}>
                            <Users className="mr-2 h-3.5 w-3.5" />
                            Manage teams
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => router.push("/org")}>
                            <Building2 className="mr-2 h-3.5 w-3.5" />
                            <span className="flex-1">Organization Portal</span>
                            <span className="text-[10px] font-mono text-muted-foreground">↗</span>
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>

                <Button
                    variant="outline"
                    className="w-full justify-start gap-2 rounded-full border-foreground/20 hover:bg-foreground/5"
                    onClick={() => router.push(activeTeamId ? `/analysis/new?teamId=${activeTeamId}` : "/analysis/new")}
                >
                    <Plus className="h-4 w-4" />
                    New analysis
                </Button>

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
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground border border-foreground/10"
                        title="Documentation"
                        aria-label="Documentation"
                        onClick={() => router.push("/docs")}
                    >
                        <BookOpen className="h-3.5 w-3.5" />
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
                {/* Pipeline progress — only inside an in-flight analysis */}
                {analysisId && (
                    <div className="px-4 py-4 border-b border-foreground/10">
                        <h2 className="mb-3 text-xs font-mono uppercase tracking-wide text-muted-foreground">
                            Pipeline progress
                        </h2>
                        <div className="space-y-1">
                            {layers.map((layer) => {
                                const Icon = layer.icon
                                const isLocked = isLayerLocked(layer.id as 1 | 2 | 3 | 4 | 5)
                                const isActive = currentLayer === layer.id
                                const isDone = layer.id < maxAllowedLayer || (layer.id === 5 && isFinalized)

                                return (
                                    <button
                                        key={layer.id}
                                        type="button"
                                        disabled={isLocked}
                                        onClick={() => !isLocked && setLayer(layer.id as 1 | 2 | 3 | 4 | 5)}
                                        className={cn(
                                            "w-full flex items-center gap-2 px-2 py-2 text-sm text-left transition-colors",
                                            isLocked && "opacity-40 cursor-not-allowed",
                                            isActive ? "bg-foreground text-background" : "hover:bg-foreground/5"
                                        )}
                                    >
                                        <span className={cn(
                                            "h-1.5 w-1.5 rounded-full shrink-0",
                                            isActive ? "bg-background" : isDone ? "bg-foreground" : "bg-foreground/20"
                                        )} />
                                        <Icon className="h-3.5 w-3.5 shrink-0" />
                                        <span className="truncate">{layer.label}</span>
                                        {isLocked && <Lock className="ml-auto h-3 w-3 opacity-50 shrink-0" />}
                                    </button>
                                )
                            })}
                        </div>
                    </div>
                )}

                {/* Projects */}
                <div className="px-4 py-4 border-b border-foreground/10">
                    <div className="flex items-center justify-between mb-3">
                        <h2 className="text-xs font-mono uppercase tracking-wide text-muted-foreground">
                            Projects
                        </h2>
                        <button
                            className="text-xs text-muted-foreground hover:text-foreground"
                            onClick={() => router.push("/projects")}
                        >
                            View all
                        </button>
                    </div>
                    <div className="space-y-1">
                        {projects.length === 0 && (
                            <p className="text-xs text-muted-foreground/60 px-2 py-1">No projects yet</p>
                        )}
                        {projects.slice(0, 5).map((project) => (
                            <button
                                key={project.id}
                                type="button"
                                onClick={() => router.push(`/projects/${project.id}`)}
                                className="w-full flex items-center gap-2 px-2 py-2 text-sm text-left truncate text-muted-foreground hover:text-foreground hover:bg-foreground/5 transition-colors"
                            >
                                <Folder className="h-3.5 w-3.5 shrink-0" />
                                <span className="truncate">{project.name}</span>
                            </button>
                        ))}
                    </div>
                </div>

                {/* Recent analyses */}
                <div className="px-4 py-4">
                    <div className="flex items-center justify-between mb-3">
                        <h2 className="text-xs font-mono uppercase tracking-wide text-muted-foreground flex items-center gap-2">
                            Recent analyses
                            {unreadCount > 0 && (
                                <span
                                    aria-label={`${unreadCount} analysis${unreadCount === 1 ? "" : "es"} finished`}
                                    className="inline-flex items-center justify-center min-w-4 h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-semibold tabular-nums"
                                >
                                    {unreadCount}
                                </span>
                            )}
                        </h2>
                        <button
                            className="text-xs text-muted-foreground hover:text-foreground"
                            onClick={() => { clearUnread(); router.push("/analysis") }}
                        >
                            View all
                        </button>
                    </div>
                    <div className="space-y-1">
                        {history.length === 0 && (
                            <p className="text-xs text-muted-foreground/60 px-2 py-1">No analyses yet</p>
                        )}
                        {history.slice(0, 15).map((item) => (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => { markRead(item.id); router.push(`/analysis/${item.id}`) }}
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
                            </button>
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
