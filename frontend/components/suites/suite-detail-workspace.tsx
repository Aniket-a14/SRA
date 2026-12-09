"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Download, FileText, Link2, Loader2, Package, Play, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    NativeSelect,
    Notice,
    primaryActionClass,
    secondaryActionClass,
    Section,
    StatStrip,
    StatusBadge,
} from "@/components/org/ui";
import { buildXlsxWorkbook, type XlsxSheetInput } from "@/lib/contracts/xlsx";
import { buildSpecSheets } from "@/lib/contracts/sheet";
import { resolveFormatSpec, type FormatSpec } from "@/lib/formats";
import { useAuthFetch } from "@/lib/hooks";
import { apiUrl, readApiJson, SUITE_ENDPOINTS } from "@/lib/org-api";
import { SuiteTracePanel } from "./suite-trace-panel";
import type { SuiteDetail, SuiteDocumentRecord, SuiteSlotState } from "./types";
import type { DocumentTemplateRecord } from "@/types/organization";

function docCreatedTimestamp(doc: SuiteDocumentRecord): number {
    const created = doc.createdAt ? Date.parse(doc.createdAt) : Number.NaN;
    if (Number.isFinite(created)) return created;
    const updated = doc.updatedAt ? Date.parse(doc.updatedAt) : Number.NaN;
    if (Number.isFinite(updated)) return updated;
    return 0;
}

export function selectLatestDocumentsPerSlot(documents: SuiteDocumentRecord[]): SuiteDocumentRecord[] {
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

export function isDraftScaffoldDoc(doc?: SuiteDocumentRecord | null, slot?: SuiteSlotState): boolean {
    if (doc?.metadata?.scaffold === true || doc?.resultQuality === "PARTIAL") return true;
    if (slot?.metadata?.scaffold === true || slot?.resultQuality === "PARTIAL") return true;
    return false;
}

export function downloadSuiteWorkbook(suite: SuiteDetail) {
    const latestDocuments = selectLatestDocumentsPerSlot(suite.documents || []);
    const latestDocBySlot = new Map<string, SuiteDocumentRecord>();
    for (const doc of latestDocuments) {
        if (doc.suiteSlotKey) latestDocBySlot.set(doc.suiteSlotKey, doc);
    }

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
}

export function SuiteExportActions({
    suite,
    organizationName,
}: {
    suite: SuiteDetail;
    organizationName?: string;
}) {
    const { token } = useAuth();
    const authFetch = useAuthFetch();
    const [busyMode, setBusyMode] = useState<"zip" | "dossier" | null>(null);
    const hasDocs = (suite.slots || []).some((s) => Boolean(s.analysisId));

    const handleDownloadAllPdfsZip = async () => {
        if (!token || !hasDocs || busyMode) return;
        setBusyMode("zip");
        const loadingId = toast.loading("Compiling individual suite PDFs into ZIP...");
        try {
            const [{ saveAs }, { exportSuiteAllPdfsZip }] = await Promise.all([
                import("file-saver"),
                import("@/lib/srs-export/suite-pdf-export"),
            ]);
            const { blob, filename, fileCount } = await exportSuiteAllPdfsZip(suite, {
                token,
                authFetch,
                organizationName,
            });
            saveAs(blob, filename);
            toast.success(`Exported ${fileCount} synchronized PDF${fileCount === 1 ? "" : "s"} + Cross-Doc RTM`, { id: loadingId });
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to export suite PDF archive", { id: loadingId });
        } finally {
            setBusyMode(null);
        }
    };

    const handleDownloadMasterDossier = async () => {
        if (!token || !hasDocs || busyMode) return;
        setBusyMode("dossier");
        const loadingId = toast.loading("Compiling hyperlinked Master PDF Dossier...");
        try {
            const [{ saveAs }, { exportCombinedSuiteDossierPdf }] = await Promise.all([
                import("file-saver"),
                import("@/lib/srs-export/suite-pdf-export"),
            ]);
            const { blob, filename } = await exportCombinedSuiteDossierPdf(suite, {
                token,
                authFetch,
                organizationName,
            });
            saveAs(blob, filename);
            toast.success("Master PDF Dossier downloaded", { id: loadingId });
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to compile Master PDF Dossier", { id: loadingId });
        } finally {
            setBusyMode(null);
        }
    };

    return (
        <>
            <Button
                type="button"
                variant="outline"
                className={secondaryActionClass}
                onClick={() => downloadSuiteWorkbook(suite)}
            >
                <Download className="h-4 w-4" /> Export suite (.xlsx)
            </Button>
            {hasDocs && (
                <>
                    <Button
                        type="button"
                        variant="outline"
                        className={secondaryActionClass}
                        disabled={!token || busyMode !== null}
                        onClick={handleDownloadAllPdfsZip}
                    >
                        {busyMode === "zip" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Package className="h-4 w-4" />}
                        Download all PDFs (.zip)
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        className={secondaryActionClass}
                        disabled={!token || busyMode !== null}
                        onClick={handleDownloadMasterDossier}
                    >
                        {busyMode === "dossier" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}
                        Master Dossier (.pdf)
                    </Button>
                </>
            )}
        </>
    );
}

interface AttachCandidate {
    id: string;
    title: string | null;
    status: string;
    documentCategory?: string | null;
    projectId?: string | null;
}

interface SuiteDetailWorkspaceProps {
    suite: SuiteDetail;
    templates?: DocumentTemplateRecord[];
    canCreate: boolean;
    documentHref: (analysisId: string) => string;
    onReload: () => Promise<void>;
    externalError?: string | null;
}

export function SuiteDetailWorkspace({
    suite,
    templates = [],
    canCreate,
    documentHref,
    onReload,
    externalError = null,
}: SuiteDetailWorkspaceProps) {
    const authFetch = useAuthFetch();
    const [selectedTemplates, setSelectedTemplates] = useState<Record<string, string>>({});
    const [generatingSlot, setGeneratingSlot] = useState<string | null>(null);
    const [generatingAll, setGeneratingAll] = useState(false);
    const [syncingSlot, setSyncingSlot] = useState<string | null>(null);
    const [resolvingTraceId, setResolvingTraceId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    // Attach existing specification modal state
    const [attachTargetSlot, setAttachTargetSlot] = useState<SuiteSlotState | null>(null);
    const [attachCandidates, setAttachCandidates] = useState<AttachCandidate[]>([]);
    const [loadingCandidates, setLoadingCandidates] = useState(false);
    const [selectedAttachId, setSelectedAttachId] = useState("");
    const [attaching, setAttaching] = useState(false);

    const latestDocuments = useMemo(
        () => selectLatestDocumentsPerSlot(suite.documents || []),
        [suite.documents]
    );
    const latestDocBySlot = useMemo(() => {
        const map = new Map<string, SuiteDocumentRecord>();
        for (const doc of latestDocuments) {
            if (doc.suiteSlotKey) map.set(doc.suiteSlotKey, doc);
        }
        return map;
    }, [latestDocuments]);

    const customTemplates = templates.filter((t) => !t.isSystem);
    const hasPendingOrScaffoldSlots = suite.slots.some((s) => !s.analysisId || isDraftScaffoldDoc(latestDocBySlot.get(s.slotKey), s));
    const chainIsRunning = suite.chainRun?.status === "RUNNING"
        || suite.slots.some((s) => s.status === "IN_PROGRESS" || s.status === "QUEUED");

    const runGenerateNode = async (slot: SuiteSlotState, mode: "scaffold" | "ai") => {
        setError(null);
        setGeneratingSlot(`${slot.slotKey}:${mode}`);
        try {
            const pickedTpl = selectedTemplates[slot.slotKey];
            const res = await authFetch(SUITE_ENDPOINTS.generateNode(suite.id, slot.slotKey), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    ...(mode === "ai" ? { mode: "ai" } : {}),
                    ...(pickedTpl ? { templateId: pickedTpl } : {}),
                }),
            });
            await readApiJson(res);
            await onReload();
        } catch (err) {
            setError(err instanceof Error ? err.message : `Failed to generate ${slot.label}.`);
        } finally {
            setGeneratingSlot(null);
        }
    };

    const handleGenerateRemainingAi = async () => {
        setError(null);
        setGeneratingAll(true);
        try {
            const res = await authFetch(SUITE_ENDPOINTS.generateAll(suite.id), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ mode: "ai" }),
            });
            await readApiJson(res);
            await onReload();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to start AI generation chain.");
        } finally {
            setGeneratingAll(false);
        }
    };

    const handleOpenAttachDialog = async (slot: SuiteSlotState) => {
        setAttachTargetSlot(slot);
        setSelectedAttachId("");
        setLoadingCandidates(true);
        try {
            const url = suite.organizationId
                ? apiUrl(`/api/v1/organizations/${encodeURIComponent(suite.organizationId)}/documents?status=COMPLETED&limit=50`)
                : apiUrl("/api/v1/analyze");
            const res = await authFetch(url);
            const raw = await res.json().catch(() => ({}));
            const list: AttachCandidate[] = raw?.data?.documents || raw?.data?.analyses || raw?.analyses || raw?.documents || [];
            setAttachCandidates(
                list.filter((d) => d.status === "COMPLETED" && d.id !== slot.analysisId)
            );
        } catch {
            setAttachCandidates([]);
        } finally {
            setLoadingCandidates(false);
        }
    };

    const handleConfirmAttach = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!attachTargetSlot || !selectedAttachId) return;
        setError(null);
        setAttaching(true);
        try {
            const res = await authFetch(SUITE_ENDPOINTS.attachNode(suite.id, attachTargetSlot.slotKey), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ analysisId: selectedAttachId }),
            });
            await readApiJson(res);
            setAttachTargetSlot(null);
            await onReload();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to link specification.");
        } finally {
            setAttaching(false);
        }
    };

    const handleResolveTrace = async (traceId: string, isSuspect: boolean) => {
        setError(null);
        setResolvingTraceId(traceId);
        try {
            const res = await authFetch(SUITE_ENDPOINTS.resolveSuspect(suite.id, traceId), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ isSuspect }),
            });
            await readApiJson(res);
            await onReload();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to update trace link.");
        } finally {
            setResolvingTraceId(null);
        }
    };

    const handleCreateTrace = async (payload: {
        upstreamAnalysisId: string;
        upstreamReqId: string;
        downstreamAnalysisId: string;
        downstreamReqId: string;
        relationType: string;
    }) => {
        setError(null);
        const res = await authFetch(SUITE_ENDPOINTS.createTrace(suite.id), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        await readApiJson(res);
        await onReload();
    };

    const handleDeleteTrace = async (traceId: string) => {
        setError(null);
        const res = await authFetch(SUITE_ENDPOINTS.deleteTrace(suite.id, traceId), {
            method: "DELETE",
        });
        await readApiJson(res);
        await onReload();
    };

    const handleSyncSuspectSlot = async (slotKey: string) => {
        setError(null);
        setSyncingSlot(slotKey);
        try {
            const res = await authFetch(SUITE_ENDPOINTS.syncSuspects(suite.id, slotKey), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ mode: "ai" }),
            });
            await readApiJson(res);
            await onReload();
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to start suspect drift sync.");
        } finally {
            setSyncingSlot(null);
        }
    };

    return (
        <div className="space-y-8">
            {(error || externalError) && <Notice>{error || externalError}</Notice>}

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

            <Section
                label="Documents"
                bodyClassName=""
                action={
                    canCreate && hasPendingOrScaffoldSlots && !chainIsRunning ? (
                        <Button
                            type="button"
                            size="sm"
                            className={primaryActionClass}
                            disabled={generatingAll}
                            onClick={handleGenerateRemainingAi}
                        >
                            {generatingAll ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                            Generate remaining with AI
                        </Button>
                    ) : chainIsRunning ? (
                        <StatusBadge tone="warning" className="gap-1.5">
                            <Loader2 className="h-3 w-3 animate-spin" /> AI wave running
                        </StatusBadge>
                    ) : null
                }
            >
                <p className="border-b border-border px-5 py-3 text-xs text-muted-foreground">
                    Upstream requirements flow automatically into downstream AI generation and trace links. Draft scaffolds reserve IDs before full authoring.
                </p>
                <div className="divide-y divide-border">
                    {suite.slots.map((slot) => {
                        const isGeneratingScaffold = generatingSlot === `${slot.slotKey}:scaffold`;
                        const isGeneratingAi = generatingSlot === `${slot.slotKey}:ai` || slot.status === "IN_PROGRESS" || slot.status === "QUEUED";
                        const isBusy = isGeneratingScaffold || isGeneratingAi;
                        const isDone = Boolean(slot.analysisId) && !["QUEUED", "IN_PROGRESS"].includes(slot.status);
                        const slotDoc = latestDocBySlot.get(slot.slotKey)
                            || (suite.documents || []).find((d) => d.id === slot.analysisId);
                        const isScaffold = isDone && isDraftScaffoldDoc(slotDoc, slot);
                        const isNext = slot.slotKey === suite.slots.find((s) => !s.analysisId)?.slotKey;

                        const statusLabel = slot.status === "IN_PROGRESS"
                            ? "Generating with AI"
                            : slot.status === "QUEUED"
                                ? "Queued behind upstream"
                                : slot.status === "FAILED"
                                    ? "Generation failed"
                                    : slot.status === "BLOCKED"
                                        ? "Blocked by upstream"
                                        : isScaffold
                                            ? `Draft scaffold (v${slot.version || 1})`
                                            : isDone
                                                ? `Ready (v${slot.version || 1})`
                                                : "Pending";

                        const statusTone: "warning" | "neutral" | "solid" | "success" =
                            slot.status === "FAILED" || slot.status === "BLOCKED" || isScaffold || slot.status === "IN_PROGRESS" || slot.status === "QUEUED"
                                ? "warning"
                                : isDone
                                    ? "success"
                                    : "neutral";

                        return (
                            <div key={slot.slotKey} className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
                                <div className="flex min-w-0 items-start gap-3">
                                    <StatusBadge tone={isDone ? "solid" : "neutral"} className="mt-0.5 w-14 justify-center font-mono">
                                        {slot.category}
                                    </StatusBadge>
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="text-sm font-medium">{slot.label}</span>
                                            <StatusBadge tone={statusTone}>
                                                {statusLabel}
                                            </StatusBadge>
                                        </div>
                                        <div className="mt-0.5 text-xs text-muted-foreground">
                                            {slot.upstreamSlots && slot.upstreamSlots.length > 0
                                                ? `Derives from ${slot.upstreamSlots.map((u) => u.toUpperCase()).join(", ")}`
                                                : "Starting document"}
                                            {slot.error ? ` · ${slot.error}` : ""}
                                        </div>
                                    </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                    {customTemplates.length > 0 && canCreate && (
                                        <NativeSelect
                                            value={selectedTemplates[slot.slotKey] || ""}
                                            onChange={(e) =>
                                                setSelectedTemplates((prev) => ({
                                                    ...prev,
                                                    [slot.slotKey]: e.target.value,
                                                }))
                                            }
                                            className="h-8 w-44 text-xs"
                                            aria-label={`Template override for ${slot.label}`}
                                        >
                                            <option value="">Default ({slot.formatId})</option>
                                            {customTemplates.map((t) => (
                                                <option key={t.id} value={t.id}>
                                                    {t.name} ({t.category})
                                                </option>
                                            ))}
                                        </NativeSelect>
                                    )}

                                    {slot.analysisId && !["QUEUED", "PENDING"].includes(slot.status) && (
                                        <Button asChild variant="ghost" size="sm">
                                            <Link href={documentHref(slot.analysisId)}>
                                                Open <ArrowUpRight className="h-3.5 w-3.5" />
                                            </Link>
                                        </Button>
                                    )}

                                    {canCreate && (
                                        <>
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className={secondaryActionClass}
                                                disabled={isBusy}
                                                onClick={() => handleOpenAttachDialog(slot)}
                                                title="Link an existing completed specification"
                                            >
                                                <Link2 className="h-3.5 w-3.5" /> Link existing
                                            </Button>

                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                disabled={isBusy}
                                                onClick={() => runGenerateNode(slot, "ai")}
                                            >
                                                {isGeneratingAi ? (
                                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                ) : (
                                                    <Sparkles className="h-3.5 w-3.5" />
                                                )}
                                                {slot.status === "IN_PROGRESS" ? "Running AI..." : "Generate with AI"}
                                            </Button>

                                            <Button
                                                type="button"
                                                size="sm"
                                                variant={isNext ? "default" : "outline"}
                                                disabled={isBusy}
                                                onClick={() => runGenerateNode(slot, "scaffold")}
                                            >
                                                {isGeneratingScaffold && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                                {isGeneratingScaffold
                                                    ? "Creating draft scaffold..."
                                                    : isDone
                                                        ? "Regenerate draft scaffold"
                                                        : "Draft scaffold"}
                                            </Button>
                                        </>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </Section>

            <SuiteTracePanel
                traces={suite.traces}
                slots={suite.slots}
                latestDocuments={latestDocuments}
                canEdit={canCreate}
                resolvingTraceId={resolvingTraceId}
                onResolveTrace={handleResolveTrace}
                onCreateTrace={handleCreateTrace}
                onDeleteTrace={handleDeleteTrace}
                onSyncSuspectSlot={handleSyncSuspectSlot}
                syncingSlot={syncingSlot}
            />

            <Dialog open={Boolean(attachTargetSlot)} onOpenChange={(open) => { if (!open) setAttachTargetSlot(null); }}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Link existing specification to {attachTargetSlot?.label}</DialogTitle>
                        <DialogDescription>
                            Attach a completed specification from this workspace to extract cross-document traceability automatically.
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleConfirmAttach} className="space-y-4">
                        {loadingCandidates ? (
                            <div className="py-4 text-center text-xs text-muted-foreground">Loading specifications...</div>
                        ) : attachCandidates.length === 0 ? (
                            <p className="py-2 text-xs text-muted-foreground">No completed specifications available to attach in this workspace.</p>
                        ) : (
                            <NativeSelect
                                value={selectedAttachId}
                                onChange={(e) => setSelectedAttachId(e.target.value)}
                                required
                            >
                                <option value="">Choose a specification...</option>
                                {attachCandidates.map((doc) => (
                                    <option key={doc.id} value={doc.id}>
                                        {doc.title || doc.id} ({doc.documentCategory || "SRS"})
                                    </option>
                                ))}
                            </NativeSelect>
                        )}
                        <div className="flex justify-end gap-2">
                            <Button type="button" variant="outline" size="sm" onClick={() => setAttachTargetSlot(null)}>
                                Cancel
                            </Button>
                            <Button type="submit" size="sm" className={primaryActionClass} disabled={attaching || !selectedAttachId}>
                                {attaching && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                Attach to slot
                            </Button>
                        </div>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    );
}
