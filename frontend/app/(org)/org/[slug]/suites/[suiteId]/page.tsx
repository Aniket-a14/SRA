"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
    AlertTriangle,
    ArrowLeft,
    CheckCircle2,
    Download,
    ExternalLink,
    GitFork,
    Loader2,
    Play,
} from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { useAuthFetch } from "@/lib/hooks";
import { buildXlsxWorkbook, type XlsxSheetInput } from "@/lib/contracts/xlsx";
import { buildSpecSheets } from "@/lib/contracts/sheet";
import { resolveFormatSpec, type FormatSpec } from "@/lib/formats";
import { readApiJson, SUITE_ENDPOINTS, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { useOrganizationDetail } from "@/lib/use-org-portal";
import type { DocumentTemplateRecord } from "@/types/organization";

interface SuiteSlotState {
    slotKey: string;
    label: string;
    category: string;
    formatId: string;
    templateId?: string | null;
    upstreamSlots?: string[];
    traceRelation?: string;
    status: string;
    analysisId: string | null;
    analysisTitle?: string | null;
    version?: number | null;
    resultQuality?: string | null;
    metadata?: { scaffold?: boolean; [key: string]: unknown } | null;
}

interface SuiteTraceLink {
    id: string;
    upstreamAnalysisId: string;
    upstreamReqId: string;
    downstreamAnalysisId: string;
    downstreamReqId: string;
    sourceReqId?: string;
    targetReqId?: string;
    relationType: string;
    isSuspect: boolean;
}

interface SuiteDocumentRecord {
    id: string;
    title: string;
    suiteSlotKey: string | null;
    documentCategory: string | null;
    version: number;
    createdAt?: string | null;
    updatedAt?: string | null;
    resultQuality?: string | null;
    metadata?: { scaffold?: boolean; [key: string]: unknown } | null;
    resultJson: Record<string, unknown> | null;
}

function docCreatedTimestamp(doc: SuiteDocumentRecord): number {
    const created = doc.createdAt ? Date.parse(doc.createdAt) : Number.NaN;
    if (Number.isFinite(created)) return created;
    const updated = doc.updatedAt ? Date.parse(doc.updatedAt) : Number.NaN;
    if (Number.isFinite(updated)) return updated;
    return 0;
}

function selectLatestDocumentsPerSlot(documents: SuiteDocumentRecord[]): SuiteDocumentRecord[] {
    const bySlot = new Map<string, SuiteDocumentRecord>();
    for (const doc of documents) {
        const key = doc.suiteSlotKey || doc.id;
        const current = bySlot.get(key);
        if (!current) {
            bySlot.set(key, doc);
            continue;
        }
        const nextTs = docCreatedTimestamp(doc);
        const currTs = docCreatedTimestamp(current);
        if (nextTs > currTs || (nextTs === currTs && (doc.version || 0) > (current.version || 0))) {
            bySlot.set(key, doc);
        }
    }
    return Array.from(bySlot.values());
}

function isDraftScaffoldDoc(doc?: SuiteDocumentRecord | null, slot?: SuiteSlotState): boolean {
    if (doc?.metadata?.scaffold === true || doc?.resultQuality === "PARTIAL") return true;
    if (slot?.metadata?.scaffold === true || slot?.resultQuality === "PARTIAL") return true;
    return false;
}

interface SuiteDetail {
    id: string;
    name: string;
    description: string | null;
    project?: { id: string; name: string } | null;
    slots: SuiteSlotState[];
    documents: SuiteDocumentRecord[];
    traces: SuiteTraceLink[];
    suspectCount: number;
}

export default function OrgSuiteDetailPage() {
    const params = useParams<{ slug: string; suiteId: string }>();
    const slug = params?.slug;
    const suiteId = params?.suiteId;
    const authFetch = useAuthFetch();
    const { organization, organizations, loading } = useOrganizationDetail(slug);

    const [suite, setSuite] = useState<SuiteDetail | null>(null);
    const [templates, setTemplates] = useState<DocumentTemplateRecord[]>([]);
    const [selectedTemplates, setSelectedTemplates] = useState<Record<string, string>>({});
    const [fetching, setFetching] = useState(true);
    const [generatingSlot, setGeneratingSlot] = useState<string | null>(null);
    const [resolvingTraceId, setResolvingTraceId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const loadSuite = useCallback(async () => {
        if (!suiteId) return;
        setFetching(true);
        try {
            const res = await authFetch(SUITE_ENDPOINTS.detail(suiteId));
            const data = await readApiJson<{ suite: SuiteDetail }>(res);
            setSuite(data.suite);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to load suite.");
        } finally {
            setFetching(false);
        }
    }, [suiteId, authFetch]);

    useEffect(() => {
        void Promise.resolve().then(() => loadSuite());
    }, [loadSuite]);

    useEffect(() => {
        if (!organization?.id) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await authFetch(
                    TEMPLATE_ENDPOINTS.list(`?organizationId=${encodeURIComponent(organization.id)}&includeSystem=true`)
                );
                const data = await readApiJson<{ templates: DocumentTemplateRecord[] }>(res);
                if (!cancelled) setTemplates(data.templates || []);
            } catch {
                // ignore
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [organization?.id, authFetch]);

    const handleGenerateNode = async (slot: SuiteSlotState) => {
        if (!suite) return;
        setError(null);
        setGeneratingSlot(slot.slotKey);
        try {
            const pickedTpl = selectedTemplates[slot.slotKey];
            const res = await authFetch(SUITE_ENDPOINTS.generateNode(suite.id, slot.slotKey), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...(pickedTpl ? { templateId: pickedTpl } : {}),
                }),
            });
            await readApiJson(res);
            await loadSuite();
        } catch (err) {
            setError(err instanceof Error ? err.message : `Failed to generate ${slot.label}.`);
        } finally {
            setGeneratingSlot(null);
        }
    };

    const handleResolveTrace = async (traceId: string, isSuspect: boolean) => {
        if (!suite) return;
        setError(null);
        setResolvingTraceId(traceId);
        try {
            const res = await authFetch(SUITE_ENDPOINTS.resolveSuspect(suite.id, traceId), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ isSuspect }),
            });
            await readApiJson(res);
            await loadSuite();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to update trace link.");
        } finally {
            setResolvingTraceId(null);
        }
    };

    const latestDocuments = selectLatestDocumentsPerSlot(suite?.documents || []);
    const latestDocBySlot = new Map<string, SuiteDocumentRecord>();
    for (const doc of latestDocuments) {
        if (doc.suiteSlotKey) latestDocBySlot.set(doc.suiteSlotKey, doc);
    }

    const handleDownloadSuiteWorkbook = () => {
        if (!suite) return;
        const sheets: XlsxSheetInput[] = [
            {
                name: "Suite Overview",
                columns: [
                    { key: "slot", header: "Slot" },
                    { key: "category", header: "Category" },
                    { key: "status", header: "Status" },
                    { key: "title", header: "Document Title" },
                    { key: "version", header: "Version" },
                ],
                rows: suite.slots.map((s) => {
                    const slotDoc = latestDocBySlot.get(s.slotKey);
                    const scaffold = isDraftScaffoldDoc(slotDoc, s);
                    return {
                        slot: s.label,
                        category: s.category,
                        status: scaffold ? "Draft scaffold" : s.status,
                        title: s.analysisTitle || "Not Generated",
                        version: s.version ? `v${s.version}` : "",
                    };
                }),
            },
        ];

        for (const doc of latestDocuments) {
            if (!doc.resultJson) continue;
            const spec = resolveFormatSpec(doc.resultJson as { formatId?: string; formatSpecSnapshot?: FormatSpec });
            const slotPrefix = (doc.suiteSlotKey || doc.documentCategory || "Doc").toUpperCase();
            const docSheets = buildSpecSheets(doc.resultJson, spec);
            for (const sheet of docSheets) {
                if (!sheet.rows || sheet.rows.length === 0) continue;
                sheets.push({
                    ...sheet,
                    name: sheet.name === "Requirements" ? slotPrefix : `${slotPrefix} - ${sheet.name}`,
                });
            }
        }

        if ((suite.traces || []).length > 0) {
            sheets.push({
                name: "Cross-Doc RTM",
                columns: [
                    { key: "sourceReqId", header: "Source Req ID" },
                    { key: "relationType", header: "Relation" },
                    { key: "targetReqId", header: "Target Req ID" },
                    { key: "suspect", header: "Suspect Flag" },
                ],
                rows: suite.traces.map((t) => ({
                    sourceReqId: t.upstreamReqId || t.sourceReqId || "",
                    relationType: t.relationType,
                    targetReqId: t.downstreamReqId || t.targetReqId || "",
                    suspect: t.isSuspect ? "SUSPECT" : "OK",
                })),
            });
        }

        const bytes = buildXlsxWorkbook(sheets);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy.buffer], {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${suite.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-suite.xlsx`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    };

    const customOrgTemplates = templates.filter((t) => !t.isSystem);

    return (
        <OrgPortalShell
            organization={organization}
            organizations={organizations}
            title={suite?.name || "Document Suite"}
            subtitle={suite?.description || "Multi-document lifecycle DAG and cross-document traceability matrix."}
            actions={
                organization && (
                    <div className="flex items-center gap-2">
                        {suite && (
                            <button
                                type="button"
                                onClick={handleDownloadSuiteWorkbook}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold border border-[var(--org-border)] bg-[var(--org-surface)] hover:border-[var(--org-accent)]"
                            >
                                <Download className="w-3.5 h-3.5" /> Export Suite .xlsx
                            </button>
                        )}
                        <Link
                            href={`/org/${organization.slug}/suites`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-[var(--org-border)]"
                        >
                            <ArrowLeft className="w-3.5 h-3.5" /> All Suites
                        </Link>
                    </div>
                )
            }
        >
            {loading || fetching || !organization ? (
                <div className="org-card p-6 text-xs text-[var(--org-ink-muted)]">Loading suite workspace...</div>
            ) : !suite ? (
                <div className="org-card p-6 text-xs text-red-700">{error || "Document suite not found."}</div>
            ) : (
                <div className="space-y-6">
                    {error && (
                        <div className="p-3 rounded border border-red-300 bg-red-50 text-xs text-red-700">{error}</div>
                    )}

                    {/* Summary Strip */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div className="org-card p-4">
                            <div className="text-[11px] uppercase text-[var(--org-ink-muted)]">Deliverables Completed</div>
                            <div className="text-xl font-bold mt-1">
                                {suite.slots.filter((s) => Boolean(s.analysisId)).length} / {suite.slots.length}
                            </div>
                        </div>
                        <div className="org-card p-4">
                            <div className="text-[11px] uppercase text-[var(--org-ink-muted)]">Cross-Document Trace Links</div>
                            <div className="text-xl font-bold mt-1">{suite.traces.length}</div>
                        </div>
                        <div className="org-card p-4">
                            <div className="text-[11px] uppercase text-[var(--org-ink-muted)]">Suspect Links Needing Review</div>
                            <div className={`text-xl font-bold mt-1 ${suite.suspectCount > 0 ? "text-amber-700" : "text-emerald-700"}`}>
                                {suite.suspectCount}
                            </div>
                        </div>
                    </div>

                    {/* Suite Nodes DAG */}
                    <div className="org-card overflow-hidden">
                        <div className="px-4 py-3 border-b border-[var(--org-border)] bg-[var(--org-surface-muted)] flex items-center justify-between">
                            <h2 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                                <GitFork className="w-3.5 h-3.5" /> Suite Deliverable Nodes
                            </h2>
                            <span className="text-[11px] text-[var(--org-ink-muted)]">
                                Draft scaffolds seed derived IDs &amp; trace links downstream before full specification authoring.
                            </span>
                        </div>
                        <div className="divide-y divide-[var(--org-border)]">
                            {suite.slots.map((slot) => {
                                const isGenerating = generatingSlot === slot.slotKey;
                                const isDone = Boolean(slot.analysisId);
                                const slotDoc = latestDocBySlot.get(slot.slotKey)
                                    || (suite.documents || []).find((d) => d.id === slot.analysisId);
                                const isScaffold = isDone && isDraftScaffoldDoc(slotDoc, slot);
                                return (
                                    <div key={slot.slotKey} className="p-4 flex flex-wrap items-center justify-between gap-4">
                                        <div className="space-y-1">
                                            <div className="flex items-center gap-2">
                                                <span className="org-badge text-[10px] font-mono">{slot.category}</span>
                                                <span className="text-xs font-semibold">{slot.label}</span>
                                                <span
                                                    className={`px-2 py-0.5 rounded text-[10px] font-medium ${
                                                        isScaffold
                                                            ? "bg-amber-50 text-amber-800 border border-amber-200"
                                                            : isDone
                                                                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                                                : "bg-slate-100 text-slate-700"
                                                    }`}
                                                >
                                                    {isScaffold
                                                        ? `Draft scaffold (v${slot.version || 1})`
                                                        : isDone
                                                            ? `Ready (v${slot.version || 1})`
                                                            : "Pending"}
                                                </span>
                                            </div>
                                            <div className="text-[11px] text-[var(--org-ink-muted)]">
                                                {slot.upstreamSlots && slot.upstreamSlots.length > 0
                                                    ? `Derives from: ${slot.upstreamSlots.map((u) => u.toUpperCase()).join(", ")}`
                                                    : "Root Upstream Deliverable"}
                                                {slot.analysisTitle ? ` · Linked: ${slot.analysisTitle}` : ""}
                                                {isScaffold ? " · Draft scaffold" : ""}
                                            </div>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2">
                                            {customOrgTemplates.length > 0 && organization.capabilities?.canCreateDocuments && (
                                                <select
                                                    value={selectedTemplates[slot.slotKey] || ""}
                                                    onChange={(e) =>
                                                        setSelectedTemplates((prev) => ({
                                                            ...prev,
                                                            [slot.slotKey]: e.target.value,
                                                        }))
                                                    }
                                                    className="px-2 py-1.5 text-[11px] rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                                                    aria-label={`Template override for ${slot.label}`}
                                                >
                                                    <option value="">Default ({slot.formatId})</option>
                                                    {customOrgTemplates.map((t) => (
                                                        <option key={t.id} value={t.id}>
                                                            {t.name} ({t.category})
                                                        </option>
                                                    ))}
                                                </select>
                                            )}

                                            {slot.analysisId && (
                                                <Link
                                                    href={`/org/${organization.slug}/documents/${slot.analysisId}`}
                                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-medium border border-[var(--org-border)] hover:border-[var(--org-accent)]"
                                                >
                                                    {isScaffold ? "Open Draft scaffold" : "Open Document"} <ExternalLink className="w-3 h-3" />
                                                </Link>
                                            )}

                                            {organization.capabilities?.canCreateDocuments && (
                                                <button
                                                    type="button"
                                                    disabled={isGenerating}
                                                    onClick={() => handleGenerateNode(slot)}
                                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold bg-[var(--org-accent)] text-white disabled:opacity-50"
                                                >
                                                    {isGenerating ? (
                                                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                                    ) : (
                                                        <Play className="w-3 h-3" />
                                                    )}
                                                    {isGenerating
                                                        ? "Creating Draft scaffold..."
                                                        : isDone
                                                            ? "Regenerate Draft scaffold"
                                                            : "Draft scaffold"}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Cross-Document Traceability Matrix */}
                    <div className="org-card overflow-hidden">
                        <div className="px-4 py-3 border-b border-[var(--org-border)] bg-[var(--org-surface-muted)]">
                            <h2 className="text-xs font-semibold uppercase tracking-wide">
                                Cross-Document Traceability Links ({suite.traces.length})
                            </h2>
                        </div>
                        {suite.traces.length === 0 ? (
                            <div className="p-6 text-xs text-[var(--org-ink-muted)]">
                                Generate both an upstream deliverable (e.g. URS) and a downstream deliverable (e.g. FRS or IQ) to populate cross-document traceability links automatically.
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                    <thead className="bg-[var(--org-surface-muted)] text-[11px] uppercase text-[var(--org-ink-muted)]">
                                        <tr>
                                            <th className="px-4 py-2.5">Source ID</th>
                                            <th className="px-4 py-2.5">Relation</th>
                                            <th className="px-4 py-2.5">Target ID</th>
                                            <th className="px-4 py-2.5">Trace Status</th>
                                            <th className="px-4 py-2.5 text-right">Action</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--org-border)]">
                                        {suite.traces.map((t) => (
                                            <tr key={t.id} className={t.isSuspect ? "bg-amber-50/70" : ""}>
                                                <td className="px-4 py-2.5 font-mono font-semibold">{t.upstreamReqId || t.sourceReqId}</td>
                                                <td className="px-4 py-2.5 text-[11px]">{t.relationType}</td>
                                                <td className="px-4 py-2.5 font-mono font-semibold">{t.downstreamReqId || t.targetReqId}</td>
                                                <td className="px-4 py-2.5">
                                                    {t.isSuspect ? (
                                                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800">
                                                            <AlertTriangle className="w-3.5 h-3.5" /> Suspect (Upstream Changed)
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                                                            <CheckCircle2 className="w-3.5 h-3.5" /> Synchronized
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-2.5 text-right">
                                                    {t.isSuspect && organization.capabilities?.canCreateDocuments && (
                                                        <button
                                                            type="button"
                                                            disabled={resolvingTraceId === t.id}
                                                            onClick={() => handleResolveTrace(t.id, false)}
                                                            className="px-2.5 py-1 rounded text-[11px] font-semibold bg-amber-700 text-white disabled:opacity-50"
                                                        >
                                                            {resolvingTraceId === t.id ? "Resolving..." : "Mark Reviewed"}
                                                        </button>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </OrgPortalShell>
    );
}
