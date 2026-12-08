"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Building2, CheckCircle2, FileCode2, GitFork, Plus, ShieldCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import { useOrganizationsList } from "@/lib/use-org-portal";
import type { OrganizationRecord } from "@/types/organization";

export default function OrganizationsDirectoryPage() {
    const router = useRouter();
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
            await refresh();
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
            title="Organization Governance Portal"
            subtitle="Separate enterprise control plane for custom document templates (URS, FRS, DS, IQ, OQ, PQ), multi-doc suites, attached teams, and baseline compliance."
            actions={
                <button
                    type="button"
                    onClick={() => setShowCreate((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-xs font-semibold bg-[var(--org-accent)] text-[var(--org-accent-ink)] hover:opacity-95"
                >
                    <Plus className="w-3.5 h-3.5" />
                    New Organization
                </button>
            }
        >
            {/* Enterprise Value Banner */}
            <div className="org-card p-5 mb-6 grid grid-cols-1 lg:grid-cols-4 gap-4 bg-gradient-to-r from-[#0b1220] to-[#132238] text-white border-[#1e293b]">
                <div className="lg:col-span-2">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-blue-300 mb-2">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Enterprise Control Plane
                    </div>
                    <h2 className="text-base font-semibold tracking-tight">
                        Standardize how every product &amp; compliance team authors requirements
                    </h2>
                    <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                        Upload your company templates, connect standalone engineering Teams under one governance umbrella, enforce baseline approvers by document category, and export unified multi-sheet Excel workbooks or ReqIF bundles.
                    </p>
                </div>
                <div className="flex flex-col justify-center gap-2 text-xs text-slate-200 border-t lg:border-t-0 lg:border-l border-white/10 pt-3 lg:pt-0 lg:pl-4">
                    <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                        <span>URS / FRS / DS / IQ / OQ / PQ Suites</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                        <span>Attach Existing Teams Cleanly</span>
                    </div>
                </div>
                <div className="flex flex-col justify-center gap-2 text-xs text-slate-200 border-t lg:border-t-0 lg:border-l border-white/10 pt-3 lg:pt-0 lg:pl-4">
                    <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                        <span>Round-Trip Excel, CSV &amp; ReqIF</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                        <span>Org AI Keys &amp; Immutable Audit Trail</span>
                    </div>
                </div>
            </div>

            {showCreate && (
                <form onSubmit={handleCreate} className="org-card p-5 mb-6 space-y-4">
                    <div className="flex items-center justify-between border-b border-[var(--org-border)] pb-3">
                        <h3 className="text-sm font-semibold">Initialize Organization</h3>
                        <button
                            type="button"
                            onClick={() => setShowCreate(false)}
                            className="text-xs text-[var(--org-ink-muted)] hover:text-[var(--org-ink)]"
                        >
                            Cancel
                        </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <label className="block space-y-1">
                            <span className="text-xs font-medium text-[var(--org-ink)]">Organization Name *</span>
                            <input
                                required
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                placeholder="e.g. Acme BioSystems Corp"
                                className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                            />
                        </label>
                        <label className="block space-y-1">
                            <span className="text-xs font-medium text-[var(--org-ink)]">URL Slug (optional)</span>
                            <input
                                value={slug}
                                onChange={(e) => setSlug(e.target.value)}
                                placeholder="acme-biosystems"
                                pattern="[a-z0-9][a-z0-9-]*"
                                className="w-full px-3 py-2 text-xs font-mono rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                            />
                        </label>
                        <label className="block space-y-1">
                            <span className="text-xs font-medium text-[var(--org-ink)]">Corporate Domain (optional)</span>
                            <input
                                value={domain}
                                onChange={(e) => setDomain(e.target.value)}
                                placeholder="acme-bio.com"
                                className="w-full px-3 py-2 text-xs font-mono rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                            />
                        </label>
                    </div>
                    <div className="flex justify-end">
                        <button
                            type="submit"
                            disabled={submitting || !name.trim()}
                            className="px-4 py-2 rounded text-xs font-semibold bg-[var(--org-accent)] text-white disabled:opacity-50"
                        >
                            {submitting ? "Creating..." : "Create Organization"}
                        </button>
                    </div>
                </form>
            )}

            {error && (
                <div className="org-card p-4 mb-4 border-[var(--org-danger)] bg-[var(--org-danger-soft)] text-xs text-[var(--org-danger)]">
                    {error}
                </div>
            )}

            {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {[1, 2, 3].map((idx) => (
                        <div key={idx} className="org-card p-5 h-36 animate-pulse bg-[var(--org-surface-muted)]" />
                    ))}
                </div>
            ) : organizations.length === 0 ? (
                <div className="org-card p-10 text-center space-y-3">
                    <Building2 className="w-8 h-8 mx-auto text-[var(--org-ink-muted)]" />
                    <h3 className="text-sm font-semibold">No organizations yet</h3>
                    <p className="text-xs text-[var(--org-ink-muted)] max-w-md mx-auto">
                        Create your organization workspace to upload custom SRS/URS/FRS/IQ/OQ/PQ templates, attach existing engineering teams, and govern multi-document requirements suites.
                    </p>
                    <button
                        type="button"
                        onClick={() => setShowCreate(true)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded text-xs font-semibold bg-[var(--org-accent)] text-white"
                    >
                        <Plus className="w-3.5 h-3.5" />
                        Create First Organization
                    </button>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {organizations.map((org) => (
                        <Link
                            key={org.id}
                            href={`/org/${org.slug}`}
                            className="org-card p-5 flex flex-col justify-between gap-4 hover:border-[var(--org-accent)] transition-colors group"
                        >
                            <div>
                                <div className="flex items-start justify-between gap-2">
                                    <div>
                                        <h3 className="text-sm font-semibold text-[var(--org-ink)] group-hover:text-[var(--org-accent)]">
                                            {org.name}
                                        </h3>
                                        <p className="text-[11px] font-mono text-[var(--org-ink-muted)] mt-0.5">
                                            /org/{org.slug}{org.domain ? ` · ${org.domain}` : ""}
                                        </p>
                                    </div>
                                    <span className="org-badge text-[10px]">{org.myRole}</span>
                                </div>
                            </div>

                            <div className="grid grid-cols-4 gap-2 pt-3 border-t border-[var(--org-border)] text-center org-tabular">
                                <div>
                                    <div className="text-xs font-semibold">{org._count?.teams ?? 0}</div>
                                    <div className="text-[10px] text-[var(--org-ink-muted)] flex items-center justify-center gap-0.5">
                                        <Users className="w-2.5 h-2.5" /> Teams
                                    </div>
                                </div>
                                <div>
                                    <div className="text-xs font-semibold">{org._count?.templates ?? 0}</div>
                                    <div className="text-[10px] text-[var(--org-ink-muted)] flex items-center justify-center gap-0.5">
                                        <FileCode2 className="w-2.5 h-2.5" /> Tpls
                                    </div>
                                </div>
                                <div>
                                    <div className="text-xs font-semibold">{org._count?.suites ?? 0}</div>
                                    <div className="text-[10px] text-[var(--org-ink-muted)] flex items-center justify-center gap-0.5">
                                        <GitFork className="w-2.5 h-2.5" /> Suites
                                    </div>
                                </div>
                                <div>
                                    <div className="text-xs font-semibold">{org._count?.analyses ?? 0}</div>
                                    <div className="text-[10px] text-[var(--org-ink-muted)]">Docs</div>
                                </div>
                            </div>

                            <div className="flex items-center justify-end text-xs font-medium text-[var(--org-accent)]">
                                Open Control Plane <ArrowRight className="w-3.5 h-3.5 ml-1" />
                            </div>
                        </Link>
                    ))}
                </div>
            )}
        </OrgPortalShell>
    );
}
