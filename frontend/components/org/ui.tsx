"use client";

/**
 * Layout pieces for the organization pages, built from the same tokens and classes as the
 * rest of the app (Teams, Projects, Settings). Organization mode has no theme of its own:
 * add no colors here that `globals.css` does not already define.
 */
import React from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn, plural } from "@/lib/utils";

export const panelClass = "rounded-2xl border border-border bg-card/40";
export const subtlePanelClass = "rounded-xl border border-border/80 bg-muted/25";
export const primaryActionClass = "gap-2 rounded-lg bg-foreground text-background hover:bg-foreground/90";
export const secondaryActionClass = "gap-2 rounded-lg";
export const subtleLinkClass = "text-xs text-muted-foreground transition-colors hover:text-foreground";

/** The mono section label used on Settings and in the sidebar. */
export function SectionLabel({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
    return (
        <div className="mb-3 flex min-h-6 flex-wrap items-center justify-between gap-3">
            <h2 className="font-mono text-xs uppercase tracking-wide text-muted-foreground">{children}</h2>
            {action}
        </div>
    );
}

export function Section({
    id,
    label,
    action,
    children,
    className,
    bodyClassName = "p-5",
}: {
    id?: string;
    label: React.ReactNode;
    action?: React.ReactNode;
    children: React.ReactNode;
    className?: string;
    /** Pass "" for lists and tables that run edge to edge. */
    bodyClassName?: string;
}) {
    return (
        <section id={id} className={className}>
            <SectionLabel action={action}>{label}</SectionLabel>
            <div className={cn(panelClass, "overflow-hidden", bodyClassName)}>{children}</div>
        </section>
    );
}

export interface Stat {
    label: string;
    value: React.ReactNode;
    caption?: string;
    href?: string;
}

/** Large light numerals with a mono caption, as on the landing page. */
export function StatStrip({ stats }: { stats: Stat[] }) {
    const columns = stats.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-5";
    return (
        <div className={cn("grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border", columns)}>
            {stats.map((stat, index) => {
                const body = (
                    <>
                        <div className="text-4xl font-normal tabular-nums tracking-tight">{stat.value}</div>
                        <div className="mt-2 text-sm">{stat.label}</div>
                        {stat.caption && (
                            <div className="mt-0.5 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
                                {stat.caption}
                            </div>
                        )}
                    </>
                );
                // An odd last tile fills the two-column mobile row instead of leaving a gap.
                const cell = cn(
                    "bg-background p-5",
                    index === stats.length - 1 && stats.length % 2 === 1 && "col-span-2 sm:col-span-1"
                );
                return stat.href ? (
                    <Link key={stat.label} href={stat.href} className={cn(cell, "transition-colors hover:bg-muted/40")}>
                        {body}
                    </Link>
                ) : (
                    <div key={stat.label} className={cell}>{body}</div>
                );
            })}
        </div>
    );
}

export function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
    return (
        <label className={cn("block space-y-1.5", className)}>
            <span className="text-sm font-medium">{label}</span>
            {children}
        </label>
    );
}

/** A native select that matches `Input`. */
export function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
    return (
        <select
            className={cn(
                "h-9 w-full min-w-0 rounded-md border border-input bg-transparent pl-3 pr-10 text-sm shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50",
                className
            )}
            {...props}
        />
    );
}

const TONES = {
    neutral: "text-muted-foreground",
    solid: "border-transparent bg-foreground text-background",
    success: "border-green-500/20 bg-green-500/10 text-green-700",
    warning: "border-transparent bg-amber-500/10 text-amber-600",
} as const;

export function StatusBadge({
    tone = "neutral",
    className,
    children,
}: {
    tone?: keyof typeof TONES;
    className?: string;
    children: React.ReactNode;
}) {
    return (
        <Badge variant="outline" className={cn("text-[10px]", TONES[tone], className)}>
            {children}
        </Badge>
    );
}

export function Notice({
    tone = "error",
    className,
    ...props
}: React.ComponentProps<"div"> & { tone?: "error" | "success" | "warning" }) {
    const tones = {
        error: "border-destructive/30 bg-destructive/5 text-destructive",
        success: "border-green-500/30 bg-green-500/5 text-green-700",
        warning: "border-amber-500/30 bg-amber-500/5 text-amber-700",
    };
    return <div className={cn("rounded-xl border px-4 py-3 text-sm", tones[tone], className)} {...props} />;
}

export function Loading({ label }: { label: string }) {
    return (
        <div role="status" className="space-y-3">
            <span className="sr-only">{label}</span>
            <Skeleton className="h-24 w-full rounded-2xl" />
            <Skeleton className="h-40 w-full rounded-2xl" />
        </div>
    );
}

export { plural };

/** `Demo Member` → `DM`; a bare email gives its first letter. */
export function initials(name?: string | null): string {
    const parts = String(name || "").split(/\s+/).filter(Boolean).slice(0, 2);
    return parts.map((part) => part[0].toUpperCase()).join("") || "U";
}

/** `ORG_SUITE_CREATED` → `Suite created`. Audit tables keep the raw code as a tooltip. */
export function describeAction(action: string): string {
    const words = String(action || "").replace(/^ORG_/, "").replace(/[_.]+/g, " ").trim().toLowerCase()
        // The settings screen calls this "indexing"; the audit trail says the same.
        .replace(/\bembeddings?\b/g, "indexing");
    return words ? words[0].toUpperCase() + words.slice(1) : "Event";
}
