"use client";

/**
 * The organization workspace frame. It follows `AppShell` / `AppSidebar` line for line (rail,
 * wordmark, switcher, pill action, mono section labels, top bar) so organization mode reads as
 * the same product with different navigation.
 */
import { PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style";
import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
    BookOpen,
    Building2,
    Check,
    ChevronsUpDown,
    FileCode2,
    FileText,
    FolderKanban,
    GitFork,
    LayoutDashboard,
    LogOut,
    Menu,
    Plus,
    Settings,
    Shield,
    UploadCloud,
    User as UserIcon,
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
import { initials, StatusBadge } from "@/components/org/ui";
import { writeAccountMode, writeLastOrgSlug } from "@/lib/account-mode";
import { useAuth } from "@/lib/auth-context";
import { cn, roleLabel } from "@/lib/utils";
import type { OrganizationRecord } from "@/types/organization";

interface OrgPortalShellProps {
    children: React.ReactNode;
    organization?: OrganizationRecord | null;
    organizations?: OrganizationRecord[];
    title?: string;
    subtitle?: string;
    actions?: React.ReactNode;
    /** For document canvases and spreadsheets that need more than the reading width. */
    wide?: boolean;
    /** For shared pages that bring their own width and padding. */
    bare?: boolean;
    /** Extra sidebar section above the navigation. */
    sidebarExtra?: React.ReactNode;
}

const navigationFor = (slug?: string) =>
    slug
        ? [
            {
                label: "Workspace",
                items: [
                    { href: `/org/${slug}`, label: "Overview", icon: LayoutDashboard, exact: true },
                    { href: `/org/${slug}/documents`, label: "Documents", icon: FileText },
                    { href: `/org/${slug}/suites`, label: "Document suites", icon: GitFork },
                    { href: `/org/${slug}/templates`, label: "Templates", icon: FileCode2 },
                    { href: `/org/${slug}/import`, label: "Import", icon: UploadCloud },
                ],
            },
            {
                label: "Governance",
                items: [
                    { href: `/org/${slug}/teams`, label: "Teams & projects", icon: FolderKanban },
                    { href: `/org/${slug}/members`, label: "Members", icon: Users },
                    { href: `/org/${slug}/settings`, label: "Settings", icon: Settings },
                ],
            },
        ]
        : [{ label: "Organizations", items: [{ href: "/org", label: "All organizations", icon: Building2, exact: true }] }];

function Wordmark() {
    return (
        <Link href="/" className="flex items-center gap-2">
            <span className="text-xl font-display">SRA</span>
            <span className="mt-1 font-mono text-[10px] text-muted-foreground">ORGANIZATION</span>
        </Link>
    );
}

function Sidebar({
    organization,
    organizations,
    inSheet = false,
    extra,
}: {
    organization: OrganizationRecord | null;
    organizations: OrganizationRecord[];
    inSheet?: boolean;
    extra?: React.ReactNode;
}) {
    const pathname = usePathname();
    const router = useRouter();
    const { user, logout } = useAuth();
    const canSwitchToStudio = Boolean(user?.capabilities && user.capabilities.hasPersonalWorkspace !== false);
    const isSuperAdmin = Boolean(user?.capabilities?.isSuperAdmin);

    return (
        <div
            className={cn(
                "flex w-64 flex-col border-r border-foreground/10 bg-background",
                inSheet ? "h-full w-full border-r-0" : "fixed left-0 top-0 z-30 hidden h-screen md:flex"
            )}
        >
            <div className={cn("shrink-0 border-b border-foreground/10 px-4 py-4", inSheet && "pr-14")}>
                <div className="mb-3">
                    <Wordmark />
                </div>

                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <Button
                            type="button"
                            variant="outline"
                            aria-label="Switch organization"
                            className="h-8 w-full justify-between border-foreground/15 bg-muted/20 px-2.5 text-xs hover:bg-foreground/5"
                        >
                            <span className="flex items-center gap-1.5 truncate">
                                <Building2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                <span className="truncate font-medium">{organization?.name || "All organizations"}</span>
                            </span>
                            <ChevronsUpDown className="h-3 w-3 shrink-0 opacity-60" />
                        </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent className="w-56" align="start">
                        <DropdownMenuLabel className="font-mono text-[11px] uppercase text-muted-foreground">
                            Organizations
                        </DropdownMenuLabel>
                        {organizations.map((item) => (
                            <DropdownMenuItem key={item.id} onClick={() => router.push(`/org/${item.slug}`)}>
                                <Building2 className="mr-2 h-3.5 w-3.5" />
                                <span className="flex-1 truncate">{item.name}</span>
                                {organization?.id === item.id && <Check className="ml-2 h-3.5 w-3.5" />}
                            </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => router.push("/org")}>
                            <Plus className="mr-2 h-3.5 w-3.5" />
                            All organizations
                        </DropdownMenuItem>
                        {canSwitchToStudio && (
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
                        {isSuperAdmin && (
                            <>
                                <DropdownMenuSeparator />
                                <DropdownMenuLabel className="font-mono text-[11px] uppercase text-muted-foreground">
                                    Platform Ops
                                </DropdownMenuLabel>
                                <DropdownMenuItem onClick={() => router.push("/admin")}>
                                    <Shield className="mr-2 h-3.5 w-3.5 text-amber-500" />
                                    Super Admin Portal
                                </DropdownMenuItem>
                            </>
                        )}
                    </DropdownMenuContent>
                </DropdownMenu>

                {organization?.capabilities?.canCreateDocuments && (
                    <Button
                        variant="outline"
                        className="mt-2.5 w-full justify-start gap-2 rounded-full border-foreground/20 hover:bg-foreground/5"
                        onClick={() => router.push(`/org/${organization.slug}/suites/new`)}
                    >
                        <Plus className="h-4 w-4" />
                        New suite
                    </Button>
                )}
            </div>

            <ScrollArea className="min-h-0 flex-1">
                {extra}
                {navigationFor(organization?.slug).map((group) => (
                    <nav key={group.label} aria-label={group.label} className="border-b border-foreground/10 px-4 py-4 last:border-b-0">
                        <h2 className="mb-3 font-mono text-xs uppercase tracking-wide text-muted-foreground">{group.label}</h2>
                        <div className="space-y-1">
                            {group.items.map((item) => {
                                const Icon = item.icon;
                                const isSettingsAlias = item.href.endsWith("/settings") && (
                                    pathname.includes("/settings") || pathname.includes("/onboarding") || pathname.includes("/policies")
                                );
                                const isActive = isSettingsAlias || ("exact" in item && item.exact
                                    ? pathname === item.href
                                    : pathname === item.href || pathname.startsWith(`${item.href}/`));
                                return (
                                    <Link
                                        key={item.href}
                                        href={item.href}
                                        aria-current={isActive ? "page" : undefined}
                                        className={cn(
                                            "flex w-full items-center gap-2 px-2 py-2 text-sm transition-colors",
                                            isActive
                                                ? "bg-foreground text-background"
                                                : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
                                        )}
                                    >
                                        <Icon className="h-3.5 w-3.5 shrink-0" />
                                        <span className="truncate">{item.label}</span>
                                    </Link>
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
                                aria-label="User menu"
                                className="flex w-full items-center gap-2 px-2 py-2 transition-colors hover:bg-foreground/5"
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
                            <DropdownMenuItem onClick={() => router.push("/docs")}>
                                <BookOpen className="mr-2 h-4 w-4" />
                                Documentation
                            </DropdownMenuItem>
                            {isSuperAdmin && (
                                <DropdownMenuItem onClick={() => router.push("/admin")}>
                                    <Shield className="mr-2 h-4 w-4 text-amber-500" />
                                    Super Admin Portal
                                </DropdownMenuItem>
                            )}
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

interface OrgPortalLayoutContextValue {
    insideOrgLayout: boolean;
    setSidebarExtra: (node: React.ReactNode) => void;
}

const OrgPortalLayoutContext = React.createContext<OrgPortalLayoutContextValue | null>(null);

function OrgPortalChrome({
    organization = null,
    organizations = [],
    sidebarExtra,
    children,
}: {
    organization?: OrganizationRecord | null;
    organizations?: OrganizationRecord[];
    sidebarExtra?: React.ReactNode;
    children: React.ReactNode;
}) {
    const pathname = usePathname();

    return (
        <div data-org-portal="true" className="flex min-h-screen flex-col bg-background">
            <Sidebar organization={organization} organizations={organizations} extra={sidebarExtra} />

            <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-foreground/10 bg-background/80 px-4 backdrop-blur md:z-20 md:ml-64 md:h-12 md:px-6">
                <div className="flex min-w-0 items-center gap-3">
                    <Sheet key={pathname}>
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
                            <Sidebar inSheet organization={organization} organizations={organizations} extra={sidebarExtra} />
                        </SheetContent>
                    </Sheet>
                    <span className="truncate font-mono text-xs uppercase tracking-wide text-muted-foreground">
                        {organization?.name || "Organizations"}
                    </span>
                </div>
                {organization?.myRole && <StatusBadge>{roleLabel(organization.myRole)}</StatusBadge>}
            </header>

            <main className="flex min-h-0 flex-1 flex-col md:pl-64">{children}</main>
        </div>
    );
}

export function OrgPortalLayoutFrame({
    organization = null,
    organizations = [],
    children,
}: {
    organization?: OrganizationRecord | null;
    organizations?: OrganizationRecord[];
    children: React.ReactNode;
}) {
    const [sidebarExtra, setSidebarExtra] = React.useState<React.ReactNode>(null);
    const slug = organization?.slug;

    React.useEffect(() => {
        if (slug) writeLastOrgSlug(slug);
    }, [slug]);

    const contextValue = React.useMemo(
        () => ({ insideOrgLayout: true, setSidebarExtra }),
        []
    );

    return (
        <OrgPortalLayoutContext.Provider value={contextValue}>
            <OrgPortalChrome organization={organization} organizations={organizations} sidebarExtra={sidebarExtra}>
                {children}
            </OrgPortalChrome>
        </OrgPortalLayoutContext.Provider>
    );
}

export function OrgPortalShell({
    children,
    organization = null,
    organizations = [],
    title,
    subtitle,
    actions,
    bare = false,
    sidebarExtra,
}: OrgPortalShellProps) {
    const layoutCtx = React.useContext(OrgPortalLayoutContext);
    const slug = organization?.slug;

    // Shared pages (documents, settings) return to the organization last looked at.
    React.useEffect(() => {
        if (slug) writeLastOrgSlug(slug);
    }, [slug]);

    React.useEffect(() => {
        if (!layoutCtx || sidebarExtra === undefined) return;
        layoutCtx.setSidebarExtra(sidebarExtra);
        return () => layoutCtx.setSidebarExtra(null);
    }, [layoutCtx, sidebarExtra]);

    const body = bare ? children : (
        <div className={PAGE_CONTAINER}>
            {(title || actions) && (
                <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
                    <div className="min-w-0">
                        {title && <h1 className={PAGE_TITLE}>{title}</h1>}
                        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
                    </div>
                    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
                </div>
            )}
            {children}
        </div>
    );

    if (layoutCtx?.insideOrgLayout) {
        return <>{body}</>;
    }

    return (
        <OrgPortalChrome organization={organization} organizations={organizations} sidebarExtra={sidebarExtra}>
            {body}
        </OrgPortalChrome>
    );
}
