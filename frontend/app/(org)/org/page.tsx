"use client";

import { roleLabel } from "@/lib/utils";
import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Building2, FileCode2, GitFork, Plus, Users, X } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Field, Notice, panelClass, primaryActionClass, StatusBadge, plural } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationsList } from "@/lib/use-org-portal";
import type { OrganizationRecord } from "@/types/organization";

export default function OrganizationsDirectoryPage() {
    const router = useRouter();
    const { refreshProfile } = useAuth();
    const authFetch = useAuthFetch();
    const { organizations, loading, error, refresh } = useOrganizationsList();
    const [showCreate, setShowCreate] = useState(false);
    const [name, setName] = useState("");
    const [slug, setSlug] = useState("");
    const [domain, setDomain] = useState("");
    const [submitting, setSubmitting] = useState(false);

    const handleCreate = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!name.trim()) return;
        setSubmitting(true);
        try {
            const res = await authFetch(ORG_ENDPOINTS.list(), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: name.trim(),
                    ...(slug.trim() ? { slug: slug.trim().toLowerCase() } : {}),
                    ...(domain.trim() ? { domain: domain.trim().toLowerCase() } : {}),
                }),
            });
            const created = await readApiJson<{ organization: OrganizationRecord }>(res);
            toast.success(`Organization "${created.organization.name}" initialized`);
            setShowCreate(false);
            setName("");
            setSlug("");
            setDomain("");
            await Promise.all([refresh(), refreshProfile?.()]);
            router.push(`/org/${created.organization.slug}`);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to create organization");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <OrgPortalShell
            organizations={organizations}
            title="Organizations"
            subtitle="Shared templates, document suites and governance for your company."
            actions={
                <Button type="button" onClick={() => setShowCreate((prev) => !prev)} className={primaryActionClass}>
                    <Plus className="h-4 w-4" /> New organization
                </Button>
            }
        >
            {showCreate && (
                <form onSubmit={handleCreate} className={`${panelClass} mb-6 space-y-4 p-5`}>
                    <div className="flex items-center justify-between">
                        <h2 className="text-sm font-medium">Create an organization</h2>
                        <Button type="button" variant="ghost" size="icon" aria-label="Close create organization form" onClick={() => setShowCreate(false)}>
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                        <Field label="Name">
                            <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Acme BioSystems" />
                        </Field>
                        <Field label="Web address name (optional)">
                            <Input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="acme-biosystems" pattern="[a-z0-9][a-z0-9-]*" className="font-mono" />
                        </Field>
                        <Field label="Company domain (optional)">
                            <Input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="acme-bio.com" className="font-mono" />
                        </Field>
                    </div>
                    <div className="flex justify-end">
                        <Button type="submit" disabled={submitting || !name.trim()}>
                            {submitting ? "Creating..." : "Create organization"}
                        </Button>
                    </div>
                </form>
            )}

            {error && <Notice className="mb-4">{error}</Notice>}

            {loading ? (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {[1, 2, 3].map((idx) => (
                        <Skeleton key={idx} className="h-44 rounded-2xl" />
                    ))}
                </div>
            ) : organizations.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border px-4 py-16 text-center">
                    <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                        <Building2 className="h-5 w-5 text-muted-foreground" />
                    </div>
                    <h2 className="text-lg font-medium">No organizations yet</h2>
                    <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
                        Create one to share company templates, attach teams and run document suites.
                    </p>
                    <Button type="button" onClick={() => setShowCreate(true)} className={`${primaryActionClass} mt-5`}>
                        <Plus className="h-4 w-4" /> New organization
                    </Button>
                </div>
            ) : (
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {organizations.map((org) => (
                        <Link
                            key={org.id}
                            href={`/org/${org.slug}`}
                            className={`${panelClass} group flex flex-col p-5 transition-colors hover:border-foreground/20`}
                        >
                            <div className="flex flex-wrap items-center gap-2">
                                <h2 className="truncate text-lg font-semibold">{org.name}</h2>
                                <StatusBadge>{roleLabel(org.myRole)}</StatusBadge>
                            </div>
                            <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
                                /org/{org.slug}{org.domain ? ` · ${org.domain}` : ""}
                            </p>
                            <div className="mt-6 flex flex-wrap gap-4 text-xs text-muted-foreground">
                                <span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" /> {plural(org._count?.teams, "team")}</span>
                                <span className="flex items-center gap-1"><FileCode2 className="h-3.5 w-3.5" /> {plural(org._count?.templates, "template")}</span>
                                <span className="flex items-center gap-1"><GitFork className="h-3.5 w-3.5" /> {plural(org._count?.suites, "suite")}</span>
                            </div>
                            <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-xs">
                                <span className="text-muted-foreground">{plural(org._count?.analyses, "document")}</span>
                                <span className="flex items-center gap-1 font-medium">Open <ArrowUpRight className="h-3.5 w-3.5" /></span>
                            </div>
                        </Link>
                    ))}
                </div>
            )}
        </OrgPortalShell>
    );
}
