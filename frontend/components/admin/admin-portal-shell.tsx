"use client";

import React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import {
    Activity,
    AlertTriangle,
    Building2,
    Check,
    ChevronsUpDown,
    Cloud,
    Database,
    GitBranch,
    Lock,
    LogOut,
    Menu,
    Settings,
    Shield,
    User as UserIcon,
    UserPlus,
    Users,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style";
import { canSwitchToOrganizations, writeAccountMode, writeLastOrgSlug } from "@/lib/account-mode";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { createAuthFetcher, swrOptions } from "@/lib/swr-utils";
import { ORG_ENDPOINTS } from "@/lib/org-api";
import { cn } from "@/lib/utils";
import type { OrganizationRecord } from "@/types/organization";
import type { PlatformAdminRole } from "@/lib/admin-api";

export type AdminTabKey = "attention" | "orgs" | "setup" | "vercel" | "github" | "database" | "admins";

interface AdminPortalShellProps {
    activeTab: AdminTabKey;
    onSelectTab: (tab: AdminTabKey) => void;
    callerRole?: PlatformAdminRole | null;
    alertCount?: number;
    actions?: React.ReactNode;
    children: React.ReactNode;
}

const NAV_GROUPS: Array<{
    label: string;
    items: Array<{ id: AdminTabKey; label: string; icon: React.ComponentType<{ className?: string }> }>;
}> = [
    {
        label: "Triage & Infra",
        items: [
            { id: "attention", label: "Attention needed", icon: AlertTriangle },
            { id: "vercel", label: "Vercel", icon: Cloud },
            { id: "github", label: "GitHub", icon: GitBranch },
            { id: "database", label: "Database & queues", icon: Database },
        ],
    },
    {
        label: "Governance",
        items: [
            { id: "orgs", label: "Org setups", icon: Building2 },
            { id: "setup", label: "Set up customer", icon: UserPlus },
            { id: "admins", label: "Admins & invites", icon: Shield },
        ],
    },
];

function initials(name?: string | null) {
    if (!name) return "SA";
    return name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2);
}

function AdminSidebar({
    activeTab,
    onSelectTab,
    alertCount = 0,
    inSheet = false,
}: {
    activeTab: AdminTabKey;
    onSelectTab: (tab: AdminTabKey) => void;
    alertCount?: number;
    inSheet?: boolean;
}) {
    const router = useRouter();
    const { token, user, logout } = useAuth();
    const authFetch = useAuthFetch();
    const swrFetcher = React.useMemo(() => createAuthFetcher(authFetch), [authFetch]);

    const { data: orgsPayload } = useSWR<{ data?: { organizations?: OrganizationRecord[] }; organizations?: OrganizationRecord[] }>(
        token && canSwitchToOrganizations(user?.capabilities) ? [ORG_ENDPOINTS.list(), token] : null,
        swrFetcher,
        swrOptions
    );
    const organizations = React.useMemo(() => {
        const list = orgsPayload?.data?.organizations ?? orgsPayload?.organizations;
        return Array.isArray(list) ? list : [];
    }, [orgsPayload]);

    const hasPersonal = user?.capabilities?.hasPersonalWorkspace !== false;

    return (
        <div
            className={cn(
                "flex w-64 flex-col border-r border-foreground/10 bg-background",
                inSheet ? "h-full w-full border-r-0" : "fixed left-0 top-0 z-30 hidden h-screen md:flex"
            )}
        >
            <div className={cn("shrink-0 border-b border-foreground/10 px-4 py-4", inSheet && "pr-14")}>
                <Link href="/admin" className="mb-3 flex items-center gap-2">
                    <span className="text-xl font-display">SRA</span>
                    <span className="mt-1 font-mono text-[10px] text-amber-600 dark:text-amber-400">SUPER ADMIN</span>
                </Link>

                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button
                            type="button"
                            variant="outline"
                            aria-label="Switch workspace"
                            className="h-8 w-full justify-between border-foreground/15 bg-muted/20 px-2.5 text-xs hover:bg-foreground/5"
                        >
                            <span className="flex items-center gap-1.5 truncate">
                                <Shield className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                                <span className="truncate font-medium">Super Admin Portal</span>
                            </span>
                            <ChevronsUpDown className="h-3 w-3 shrink-0 opacity-60" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-56" align="start">
                        <DropdownMenuLabel className="font-mono text-[11px] uppercase text-muted-foreground">
                            Platform Ops
                        </DropdownMenuLabel>
                        <DropdownMenuItem onClick={() => router.push("/admin")}>
                            <Shield className="mr-2 h-3.5 w-3.5 text-amber-500" />
                            <span className="flex-1 truncate">Super Admin Portal</span>
                            <Check className="ml-2 h-3.5 w-3.5" />
                        </DropdownMenuItem>
                        {hasPersonal && (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuLabel className="font-mono text-[11px] uppercase text-muted-foreground">
                                    Personal & Teams
                                </DropdownMenuLabel>
                                <DropdownMenuItem
                                    onClick={() => {
                                        writeAccountMode("studio");
                                        router.push("/projects");
                                    }}
                                >
                                    <UserIcon className="mr-2 h-3.5 w-3.5" />
                                    Personal Workspace
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    onClick={() => {
                                        writeAccountMode("studio");
                                        router.push("/teams");
                                    }}
                                >
                                    <Users className="mr-2 h-3.5 w-3.5" />
                                    Teams
                                </DropdownMenuItem>
                            </>
                        )}
                        {(organizations.length > 0 || user?.capabilities?.isSuperAdmin) && (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuLabel className="font-mono text-[11px] uppercase text-muted-foreground">
                                    Organizations
                                </DropdownMenuLabel>
                                {organizations.map((org) => (
                                    <DropdownMenuItem
                                        key={org.id}
                                        onClick={() => {
                                            writeLastOrgSlug(org.slug);
                                            writeAccountMode("organization");
                                            router.push(`/org/${org.slug}`);
                                        }}
                                    >
                                        <Building2 className="mr-2 h-3.5 w-3.5" />
                                        <span className="flex-1 truncate">{org.name}</span>
                                    </DropdownMenuItem>
                                ))}
                                <DropdownMenuItem
                                    onClick={() => {
                                        writeAccountMode("organization");
                                        router.push("/org");
                                    }}
                                >
                                    <Building2 className="mr-2 h-3.5 w-3.5 text-muted-foreground" />
                                    <span className="flex-1 truncate">
                                        {organizations.length > 0 ? "All organizations" : "Create or open organization"}
                                    </span>
                                </DropdownMenuItem>
                            </>
                        )}
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>

            <ScrollArea className="min-h-0 flex-1">
                {NAV_GROUPS.map((group) => (
                    <nav key={group.label} aria-label={group.label} className="border-b border-foreground/10 px-4 py-4 last:border-b-0">
                        <h2 className="mb-3 font-mono text-xs uppercase tracking-wide text-muted-foreground">{group.label}</h2>
                        <div className="space-y-1">
                            {group.items.map((item) => {
                                const Icon = item.icon;
                                const isActive = activeTab === item.id;
                                return (
                                    <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => onSelectTab(item.id)}
                                        aria-current={isActive ? "page" : undefined}
                                        className={cn(
                                            "flex w-full items-center gap-2 px-2 py-2 text-left text-sm transition-colors",
                                            isActive
                                                ? "bg-foreground text-background"
                                                : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
                                        )}
                                    >
                                        <Icon className="h-3.5 w-3.5 shrink-0" />
                                        <span className="flex-1 truncate">{item.label}</span>
                                        {item.id === "attention" && alertCount > 0 && (
                                            <span
                                                className={cn(
                                                    "inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums",
                                                    isActive
                                                        ? "bg-background text-foreground"
                                                        : "bg-destructive/15 text-destructive"
                                                )}
                                            >
                                                {alertCount}
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </nav>
                ))}
            </ScrollArea>

            <div className="shrink-0 border-t border-foreground/10 p-3">
                {user && (
                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <button
                                type="button"
                                className="flex w-full items-center gap-2 px-2 py-2 transition-colors hover:bg-foreground/5"
                                aria-label="User menu"
                            >
                                <Avatar className="h-7 w-7">
                                    <AvatarImage src={user.image} alt={user.name} />
                                    <AvatarFallback className="text-xs">{initials(user.name)}</AvatarFallback>
                                </Avatar>
                                <span className="truncate text-sm">{user.name || user.email}</span>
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
                            <DropdownMenuItem onClick={() => router.push("/settings")}>
                                <Settings className="mr-2 h-4 w-4" />
                                Settings
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => logout()} className="text-destructive focus:text-destructive">
                                <LogOut className="mr-2 h-4 w-4" />
                                Log out
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                )}
            </div>
        </div>
    );
}

export function AdminPortalShell({
    activeTab,
    onSelectTab,
    callerRole,
    alertCount = 0,
    actions,
    children,
}: AdminPortalShellProps) {
    return (
        <div data-admin-portal="true" className="flex min-h-screen flex-col bg-background">
            <AdminSidebar activeTab={activeTab} onSelectTab={onSelectTab} alertCount={alertCount} />

            <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-foreground/10 bg-background/80 px-4 backdrop-blur md:z-20 md:ml-64 md:h-12 md:px-6">
                <div className="flex min-w-0 items-center gap-3">
                    <Sheet key={activeTab}>
                        <SheetTrigger asChild>
                            <button
                                type="button"
                                aria-label="Open navigation menu"
                                className="-ml-1 flex h-9 w-9 items-center justify-center rounded-md hover:bg-foreground/5 md:hidden"
                            >
                                <Menu className="h-5 w-5" />
                            </button>
                        </SheetTrigger>
                        <SheetContent side="left" className="w-72 max-w-[85vw] p-0">
                            <SheetTitle className="sr-only">Navigation</SheetTitle>
                            <AdminSidebar inSheet activeTab={activeTab} onSelectTab={onSelectTab} alertCount={alertCount} />
                        </SheetContent>
                    </Sheet>
                    <span className="truncate font-mono text-xs uppercase tracking-wide text-muted-foreground">
                        Platform Operations
                    </span>
                </div>

                <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                        <Lock className="h-2.5 w-2.5" />
                        Zero-PII Enforced
                    </span>
                    {callerRole && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-foreground/15 bg-muted/40 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-foreground">
                            <Activity className="h-2.5 w-2.5 text-amber-500" />
                            {callerRole === "FULL_ADMIN" ? "Full Admin" : "Viewer"}
                        </span>
                    )}
                </div>
            </header>

            <main className="flex min-h-0 flex-1 flex-col md:pl-64">
                <div className={PAGE_CONTAINER}>
                    <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
                        <div className="min-w-0">
                            <h1 className={PAGE_TITLE}>Super Admin Portal</h1>
                            <p className="mt-1 text-sm text-muted-foreground">
                                High-signal operational triage across Vercel, GitHub, and platform queues with strict user data isolation.
                            </p>
                        </div>
                        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
                    </div>
                    {children}
                </div>
            </main>
        </div>
    );
}
