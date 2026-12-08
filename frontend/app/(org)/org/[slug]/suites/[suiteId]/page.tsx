"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AlertTriangle, ArrowLeft, ArrowUpRight, CheckCircle2, Download, Loader2 } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import {
    Loading,
    NativeSelect,
    Notice,
    primaryActionClass,
    secondaryActionClass,
    Section,
    StatStrip,
    StatusBadge,
} from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/lib/auth-context";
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
    const { token } = useAuth();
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
        // The session is restored after mount; asking earlier only earns a 401.
        if (!token || !suiteId) return;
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
    }, [token, suiteId, authFetch]);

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
            title={suite?.name || "Document suite"}
            subtitle={suite?.description || "Documents in this suite and the trace links between them."}
            actions={
                organization && (
                    <>
                        <Button asChild variant="outline" className={secondaryActionClass}>
                            <Link href={`/org/${organization.slug}/suites`}>
                                <ArrowLeft className="h-4 w-4" /> All suites
                            </Link>
                        </Button>
                        {suite && (
                            <Button type="button" variant="outline" className={secondaryActionClass} onClick={handleDownloadSuiteWorkbook}>
                                <Download className="h-4 w-4" /> Export suite (.xlsx)
                            </Button>
                        )}
                    </>
                )
            }
        >
            {loading || fetching || !organization ? (
                <Loading label="Loading suite workspace" />
            ) : !suite ? (
                <Notice>{error || "Document suite not found."}</Notice>
            ) : (
                <div className="space-y-8">
                    {error && <Notice>{error}</Notice>}

                    <StatStrip
                        stats={[
                            {
                                label: "Documents created",
                                value: `${suite.slots.filter((s) => Boolean(s.analysisId)).length} / ${suite.slots.length}`,
                            },
                            { label: "Trace links", value: suite.traces.length },
                            {
                                label: "Links to review",
                                value: suite.suspectCount,
                                caption: suite.suspectCount > 0 ? "Upstream changed" : "All in sync",
                            },
                        ]}
                    />

                    <Section label="Documents" bodyClassName="">
                        <p className="border-b border-border px-5 py-3 text-xs text-muted-foreground">
                            A draft scaffold reserves requirement IDs and trace links before the full specification is written.
                        </p>
                        <div className="divide-y divide-border">
                            {suite.slots.map((slot) => {
                                const isGenerating = generatingSlot === slot.slotKey;
                                const isDone = Boolean(slot.analysisId);
                                const slotDoc = latestDocBySlot.get(slot.slotKey)
                                    || (suite.documents || []).find((d) => d.id === slot.analysisId);
                                const isScaffold = isDone && isDraftScaffoldDoc(slotDoc, slot);
                                // Only the next document to write gets the solid button.
                                const isNext = slot.slotKey === suite.slots.find((s) => !s.analysisId)?.slotKey;
                                return (
                                    <div key={slot.slotKey} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                                        <div className="flex min-w-0 items-start gap-3">
                                            <StatusBadge tone={isDone ? "solid" : "neutral"} className="mt-0.5 w-12 font-mono">
                                                {slot.category}
                                            </StatusBadge>
                                            <div className="min-w-0">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="text-sm font-medium">{slot.label}</span>
                                                    <StatusBadge tone={isScaffold ? "warning" : isDone ? "success" : "neutral"}>
                                                        {isScaffold
                                                            ? `Draft scaffold (v${slot.version || 1})`
                                                            : isDone
                                                                ? `Ready (v${slot.version || 1})`
                                                                : "Pending"}
                                                    </StatusBadge>
                                                </div>
                                                <div className="mt-0.5 text-xs text-muted-foreground">
                                                    {slot.upstreamSlots && slot.upstreamSlots.length > 0
                                                        ? `Derives from ${slot.upstreamSlots.map((u) => u.toUpperCase()).join(", ")}`
                                                        : "Starting document"}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2">
                                            {customOrgTemplates.length > 0 && organization.capabilities?.canCreateDocuments && (
                                                <NativeSelect
                                                    value={selectedTemplates[slot.slotKey] || ""}
                                                    onChange={(e) =>
                                                        setSelectedTemplates((prev) => ({
                                                            ...prev,
                                                            [slot.slotKey]: e.target.value,
                                                        }))
                                                    }
                                                    className="h-8 w-48 text-xs"
                                                    aria-label={`Template override for ${slot.label}`}
                                                >
                                                    <option value="">Default ({slot.formatId})</option>
                                                    {customOrgTemplates.map((t) => (
                                                        <option key={t.id} value={t.id}>
                                                            {t.name} ({t.category})
                                                        </option>
                                                    ))}
                                                </NativeSelect>
                                            )}

                                            {slot.analysisId && (
                                                <Button asChild variant="ghost" size="sm">
                                                    <Link href={`/org/${organization.slug}/documents/${slot.analysisId}`}>
                                                        Open <ArrowUpRight className="h-3.5 w-3.5" />
                                                    </Link>
                                                </Button>
                                            )}

                                            {organization.capabilities?.canCreateDocuments && (
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    variant={isNext ? "default" : "outline"}
                                                    disabled={isGenerating}
                                                    onClick={() => handleGenerateNode(slot)}
                                                >
                                                    {isGenerating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                                    {isGenerating
                                                        ? "Creating draft scaffold..."
                                                        : isDone
                                                            ? "Regenerate draft scaffold"
                                                            : "Draft scaffold"}
                                                </Button>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </Section>

                    <Section label={`Trace links (${suite.traces.length})`} bodyClassName="">
                        {suite.traces.length === 0 ? (
                            <p className="p-5 text-sm text-muted-foreground">
                                Create an upstream document (for example URS) and a downstream one (FRS or IQ) to link their requirements.
                            </p>
                        ) : (
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead className="px-5">Source</TableHead>
                                        <TableHead>Relation</TableHead>
                                        <TableHead>Target</TableHead>
                                        <TableHead>Status</TableHead>
                                        <TableHead className="px-5 text-right">Action</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {suite.traces.map((t) => (
                                        <TableRow key={t.id} className={t.isSuspect ? "bg-amber-500/5" : undefined}>
                                            <TableCell className="px-5 font-mono text-xs">{t.upstreamReqId || t.sourceReqId}</TableCell>
                                            <TableCell className="font-mono text-xs text-muted-foreground">{t.relationType}</TableCell>
                                            <TableCell className="font-mono text-xs">{t.downstreamReqId || t.targetReqId}</TableCell>
                                            <TableCell>
                                                {t.isSuspect ? (
                                                    <span className="inline-flex items-center gap-1 text-xs text-amber-600">
                                                        <AlertTriangle className="h-3.5 w-3.5" /> Suspect: upstream changed
                                                    </span>
                                                ) : (
                                                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                                        <CheckCircle2 className="h-3.5 w-3.5" /> In sync
                                                    </span>
                                                )}
                                            </TableCell>
                                            <TableCell className="px-5 text-right">
                                                {t.isSuspect && organization.capabilities?.canCreateDocuments && (
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        className={primaryActionClass}
                                                        disabled={resolvingTraceId === t.id}
                                                        onClick={() => handleResolveTrace(t.id, false)}
                                                    >
                                                        {resolvingTraceId === t.id ? "Resolving..." : "Mark Reviewed"}
                                                    </Button>
                                                )}
                                            </TableCell>
                                        </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                        )}
                    </Section>
                </div>
            )}
        </OrgPortalShell>
    );
}
