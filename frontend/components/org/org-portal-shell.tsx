"use client";

import React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
    Building2,
    FileCode2,
    FileSpreadsheet,
    FileText,
    FolderKanban,
    GitFork,
    LayoutDashboard,
    LogOut,
    Settings,
    ShieldCheck,
    UploadCloud,
    Users,
    ArrowLeft,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import type { OrganizationRecord } from "@/types/organization";

interface OrgPortalShellProps {
    children: React.ReactNode;
    organization?: OrganizationRecord | null;
    organizations?: OrganizationRecord[];
    title?: string;
    subtitle?: string;
    actions?: React.ReactNode;
}

export function OrgPortalShell({
    children,
    organization = null,
    organizations = [],
    title,
    subtitle,
    actions,
}: OrgPortalShellProps) {
    const pathname = usePathname();
    const router = useRouter();
    const { user, logout } = useAuth();
    const slug = organization?.slug;

    const navItems = slug
        ? [
            { href: `/org/${slug}`, label: "Governance Cockpit", icon: LayoutDashboard, exact: true },
            { href: `/org/${slug}/teams`, label: "Teams & Projects", icon: FolderKanban },
            { href: `/org/${slug}/templates`, label: "Templates Studio", icon: FileCode2 },
            { href: `/org/${slug}/suites`, label: "Document Suites", icon: GitFork },
            { href: `/org/${slug}/documents`, label: "Document Registry", icon: FileText },
            { href: `/org/${slug}/import`, label: "Import Existing SRS", icon: UploadCloud },
            { href: `/org/${slug}/members`, label: "Members & Roles", icon: Users },
            { href: `/org/${slug}/policies`, label: "Policies, Keys & Audit", icon: Settings },
        ]
        : [
            { href: `/org`, label: "Organizations Directory", icon: Building2, exact: true },
        ];

    return (
        <div data-org-portal="true" className="min-h-screen flex flex-col bg-[var(--org-bg)] text-[var(--org-ink)]">
            {/* Standalone Top Enterprise Governance Bar */}
            <header className="h-12 border-b border-[var(--org-border)] bg-[var(--org-surface)] px-4 flex items-center justify-between gap-4 sticky top-0 z-40">
                <div className="flex items-center gap-3 min-w-0">
                    <Link
                        href="/org"
                        className="flex items-center gap-2 font-semibold tracking-tight text-sm text-[var(--org-ink)] hover:opacity-80"
                    >
                        <span className="h-6 w-6 rounded bg-[#0b1220] text-white flex items-center justify-center text-[11px] font-mono font-bold">
                            SRA
                        </span>
                        <span>Enterprise Control Plane</span>
                    </Link>

                    <span className="text-[var(--org-border-strong)]">/</span>

                    {organization ? (
                        <div className="flex items-center gap-2 min-w-0">
                            {organizations.length > 1 ? (
                                <select
                                    aria-label="Switch organization"
                                    value={organization.slug}
                                    onChange={(e) => router.push(`/org/${e.target.value}`)}
                                    className="text-xs font-medium bg-[var(--org-surface-muted)] border border-[var(--org-border)] rounded px-2 py-1 text-[var(--org-ink)] max-w-[200px]"
                                >
                                    {organizations.map((o) => (
                                        <option key={o.id} value={o.slug}>
                                            {o.name}
                                        </option>
                                    ))}
                                </select>
                            ) : (
                                <span className="text-xs font-semibold truncate max-w-[200px]">{organization.name}</span>
                            )}
                            <span className="org-badge hidden sm:inline-flex text-[10px]">
                                <ShieldCheck className="w-3 h-3 text-[var(--org-accent)]" />
                                {organization.myRole}
                            </span>
                        </div>
                    ) : (
                        <span className="text-xs text-[var(--org-ink-muted)]">All Organizations</span>
                    )}
                </div>

                <div className="flex items-center gap-3">
                    <Link
                        href="/projects"
                        className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded border border-[var(--org-border)] bg-[var(--org-surface-muted)] hover:bg-[var(--org-accent-soft)] hover:border-[var(--org-accent)] transition-colors"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Personal &amp; Team Studio</span>
                        <span className="sm:hidden">Studio</span>
                    </Link>

                    {user && (
                        <div className="flex items-center gap-2 pl-2 border-l border-[var(--org-border)]">
                            <div className="hidden md:flex flex-col text-right leading-tight">
                                <span className="text-xs font-medium">{user.name || user.email}</span>
                                <span className="text-[10px] font-mono text-[var(--org-ink-muted)]">{user.email}</span>
                            </div>
                            <button
                                type="button"
                                onClick={logout}
                                title="Sign out"
                                className="p-1.5 rounded border border-transparent hover:border-[var(--org-border)] text-[var(--org-ink-muted)] hover:text-[var(--org-ink)]"
                            >
                                <LogOut className="w-3.5 h-3.5" />
                            </button>
                        </div>
                    )}
                </div>
            </header>

            <div className="flex-1 flex min-h-0">
                {/* Dark Slate Regulatory Rail — Completely separate layout from Personal Studio */}
                <aside className="hidden md:flex w-60 shrink-0 flex-col bg-[var(--org-rail-bg)] text-[var(--org-rail-ink)] border-r border-[var(--org-rail-border)]">
                    <div className="px-4 py-3 border-b border-[var(--org-rail-border)]">
                        <p className="text-[10px] font-mono uppercase tracking-wider text-[var(--org-rail-muted)]">
                            {organization ? "Organization Governance" : "Control Plane"}
                        </p>
                        {organization && (
                            <p className="text-xs font-mono text-slate-300 mt-1 truncate">
                                /{organization.slug}
                            </p>
                        )}
                    </div>

                    <nav className="flex-1 p-2.5 space-y-0.5 overflow-y-auto">
                        {navItems.map((item) => {
                            const Icon = item.icon;
                            const isActive = item.exact
                                ? pathname === item.href
                                : pathname === item.href || pathname.startsWith(`${item.href}/`);
                            return (
                                <Link
                                    key={item.href}
                                    href={item.href}
                                    className={`flex items-center gap-2.5 px-3 py-2 rounded text-xs font-medium transition-colors ${
                                        isActive
                                            ? "bg-blue-600/20 text-white border border-blue-400/30"
                                            : "text-slate-300 hover:bg-white/5 hover:text-white border border-transparent"
                                    }`}
                                >
                                    <Icon className="w-4 h-4 shrink-0 opacity-85" />
                                    <span className="truncate">{item.label}</span>
                                </Link>
                            );
                        })}
                    </nav>

                    <div className="p-3 border-t border-[var(--org-rail-border)] text-[11px] text-[var(--org-rail-muted)]">
                        <div className="flex items-center gap-2">
                            <FileSpreadsheet className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                            <span>Multi-format GxP &amp; V-Model Ready</span>
                        </div>
                    </div>
                </aside>

                {/* Mobile Horizontal Strip */}
                <main className="flex-1 min-w-0 flex flex-col">
                    {slug && (
                        <div className="md:hidden flex items-center gap-1 overflow-x-auto px-3 py-2 bg-[var(--org-surface)] border-b border-[var(--org-border)]">
                            {navItems.map((item) => {
                                const isActive = item.exact
                                    ? pathname === item.href
                                    : pathname === item.href || pathname.startsWith(`${item.href}/`);
                                return (
                                    <Link
                                        key={item.href}
                                        href={item.href}
                                        className={`px-2.5 py-1 rounded text-xs whitespace-nowrap border ${
                                            isActive
                                                ? "bg-[var(--org-accent)] text-white border-[var(--org-accent)]"
                                                : "bg-[var(--org-surface-muted)] text-[var(--org-ink-muted)] border-[var(--org-border)]"
                                        }`}
                                    >
                                        {item.label}
                                    </Link>
                                );
                            })}
                        </div>
                    )}

                    {(title || actions) && (
                        <div className="bg-[var(--org-surface)] border-b border-[var(--org-border)] px-6 py-4 flex flex-wrap items-center justify-between gap-4">
                            <div>
                                {title && <h1 className="text-lg font-semibold tracking-tight text-[var(--org-ink)]">{title}</h1>}
                                {subtitle && <p className="text-xs text-[var(--org-ink-muted)] mt-0.5">{subtitle}</p>}
                            </div>
                            {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
                        </div>
                    )}

                    <div className="flex-1 p-4 md:p-6 max-w-[1440px] w-full mx-auto">
                        {children}
                    </div>
                </main>
            </div>
        </div>
    );
}
