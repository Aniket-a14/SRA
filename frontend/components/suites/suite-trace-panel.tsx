"use client";

import React, { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NativeSelect, primaryActionClass, secondaryActionClass, Section } from "@/components/org/ui";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { extractCanonicalRequirements } from "@/lib/contracts/requirements";
import { resolveFormatSpec, type FormatSpec } from "@/lib/formats";
import type { SuiteDocumentRecord, SuiteSlotState, SuiteTraceLink } from "./types";

const RELATION_TYPES = [
    "DERIVES",
    "DESIGNED_BY",
    "VERIFIED_BY_IQ",
    "VERIFIED_BY_OQ",
    "VERIFIED_BY_PQ",
    "CONSOLIDATES",
    "RELATED",
] as const;

interface SuiteTracePanelProps {
    traces: SuiteTraceLink[];
    slots: SuiteSlotState[];
    latestDocuments: SuiteDocumentRecord[];
    canEdit: boolean;
    resolvingTraceId: string | null;
    onResolveTrace: (traceId: string, isSuspect: boolean) => Promise<void>;
    onCreateTrace?: (payload: {
        upstreamAnalysisId: string;
        upstreamReqId: string;
        downstreamAnalysisId: string;
        downstreamReqId: string;
        relationType: string;
    }) => Promise<void>;
    onDeleteTrace?: (traceId: string) => Promise<void>;
    onSyncSuspectSlot?: (slotKey: string) => Promise<void>;
    syncingSlot?: string | null;
}

export function SuiteTracePanel({
    traces,
    slots,
    latestDocuments,
    canEdit,
    resolvingTraceId,
    onResolveTrace,
    onCreateTrace,
    onDeleteTrace,
    onSyncSuspectSlot,
    syncingSlot = null,
}: SuiteTracePanelProps) {
    const [showAddForm, setShowAddForm] = useState(false);
    const [upstreamAnalysisId, setUpstreamAnalysisId] = useState("");
    const [upstreamReqId, setUpstreamReqId] = useState("");
    const [downstreamAnalysisId, setDownstreamAnalysisId] = useState("");
    const [downstreamReqId, setDownstreamReqId] = useState("");
    const [relationType, setRelationType] = useState<string>("DERIVES");
    const [creating, setCreating] = useState(false);
    const [deletingId, setDeletingId] = useState<string | null>(null);

    const reqsByDocId = useMemo(() => {
        const map = new Map<string, Array<{ reqId: string; text: string }>>();
        for (const doc of latestDocuments) {
            if (!doc.resultJson) {
                map.set(doc.id, []);
                continue;
            }
            const spec = resolveFormatSpec(doc.resultJson as { formatId?: string; formatSpecSnapshot?: FormatSpec });
            const extracted = extractCanonicalRequirements(doc.resultJson, spec).map((r) => ({
                reqId: r.reqId,
                text: r.text,
            }));
            map.set(doc.id, extracted);
        }
        return map;
    }, [latestDocuments]);

    const docLabelById = useMemo(() => {
        const m = new Map<string, string>();
        for (const doc of latestDocuments) {
            const slotLabel = doc.suiteSlotKey?.toUpperCase() || doc.documentCategory || "DOC";
            m.set(doc.id, `${slotLabel} · ${doc.title}`);
        }
        return m;
    }, [latestDocuments]);

    const slotByDocId = useMemo(() => {
        const m = new Map<string, SuiteSlotState>();
        for (const slot of slots) {
            if (slot.analysisId) m.set(slot.analysisId, slot);
        }
        return m;
    }, [slots]);

    const suspectSlotKeys = useMemo(() => {
        const keys = new Set<string>();
        for (const t of traces) {
            if (!t.isSuspect) continue;
            const downSlot = slotByDocId.get(t.downstreamAnalysisId);
            if (downSlot) keys.add(downSlot.slotKey);
        }
        return [...keys];
    }, [traces, slotByDocId]);

    const upstreamReqs = upstreamAnalysisId ? (reqsByDocId.get(upstreamAnalysisId) || []) : [];
    const downstreamReqs = downstreamAnalysisId ? (reqsByDocId.get(downstreamAnalysisId) || []) : [];

    const handleAddSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!onCreateTrace || !upstreamAnalysisId || !downstreamAnalysisId || !upstreamReqId || !downstreamReqId) return;
        setCreating(true);
        try {
            await onCreateTrace({
                upstreamAnalysisId,
                upstreamReqId,
                downstreamAnalysisId,
                downstreamReqId,
                relationType,
            });
            setShowAddForm(false);
            setUpstreamReqId("");
            setDownstreamReqId("");
        } finally {
            setCreating(false);
        }
    };

    return (
        <Section
            label={`Trace links (${traces.length})`}
            bodyClassName=""
            action={
                canEdit && (
                    <div className="flex flex-wrap items-center gap-2">
                        {onSyncSuspectSlot && suspectSlotKeys.map((key) => (
                            <Button
                                key={key}
                                type="button"
                                size="sm"
                                variant="outline"
                                className={secondaryActionClass}
                                disabled={syncingSlot === key}
                                onClick={() => onSyncSuspectSlot(key)}
                            >
                                {syncingSlot === key ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                    <RefreshCw className="h-3.5 w-3.5" />
                                )}
                                AI sync {key.toUpperCase()} drift
                            </Button>
                        ))}
                        {onCreateTrace && latestDocuments.length >= 2 && (
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className={secondaryActionClass}
                                onClick={() => {
                                    if (!showAddForm && latestDocuments.length >= 2) {
                                        setUpstreamAnalysisId((prev) => prev || latestDocuments[0].id);
                                        setDownstreamAnalysisId((prev) => prev || latestDocuments[1].id);
                                    }
                                    setShowAddForm((prev) => !prev);
                                }}
                            >
                                <Plus className="h-3.5 w-3.5" /> Add trace link
                            </Button>
                        )}
                    </div>
                )
            }
        >
            {showAddForm && canEdit && (
                <form onSubmit={handleAddSubmit} className="border-b border-border bg-muted/20 p-4 space-y-3">
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
                        <NativeSelect
                            value={upstreamAnalysisId}
                            onChange={(e) => {
                                setUpstreamAnalysisId(e.target.value);
                                setUpstreamReqId("");
                            }}
                            aria-label="Upstream document"
                            className="h-9 text-xs"
                        >
                            <option value="">Upstream doc...</option>
                            {latestDocuments.map((d) => (
                                <option key={d.id} value={d.id}>
                                    {docLabelById.get(d.id) || d.title}
                                </option>
                            ))}
                        </NativeSelect>

                        <NativeSelect
                            value={upstreamReqId}
                            onChange={(e) => setUpstreamReqId(e.target.value)}
                            aria-label="Upstream requirement"
                            className="h-9 text-xs font-mono"
                        >
                            <option value="">Source req ID...</option>
                            {upstreamReqs.map((r) => (
                                <option key={r.reqId} value={r.reqId}>
                                    {r.reqId}: {r.text.slice(0, 42)}
                                </option>
                            ))}
                        </NativeSelect>

                        <NativeSelect
                            value={relationType}
                            onChange={(e) => setRelationType(e.target.value)}
                            aria-label="Relation type"
                            className="h-9 text-xs font-mono"
                        >
                            {RELATION_TYPES.map((rel) => (
                                <option key={rel} value={rel}>{rel}</option>
                            ))}
                        </NativeSelect>

                        <NativeSelect
                            value={downstreamAnalysisId}
                            onChange={(e) => {
                                setDownstreamAnalysisId(e.target.value);
                                setDownstreamReqId("");
                            }}
                            aria-label="Downstream document"
                            className="h-9 text-xs"
                        >
                            <option value="">Downstream doc...</option>
                            {latestDocuments.map((d) => (
                                <option key={d.id} value={d.id}>
                                    {docLabelById.get(d.id) || d.title}
                                </option>
                            ))}
                        </NativeSelect>

                        <NativeSelect
                            value={downstreamReqId}
                            onChange={(e) => setDownstreamReqId(e.target.value)}
                            aria-label="Downstream requirement"
                            className="h-9 text-xs font-mono"
                        >
                            <option value="">Target req ID...</option>
                            {downstreamReqs.map((r) => (
                                <option key={r.reqId} value={r.reqId}>
                                    {r.reqId}: {r.text.slice(0, 42)}
                                </option>
                            ))}
                        </NativeSelect>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                        <Button type="button" size="sm" variant="ghost" onClick={() => setShowAddForm(false)}>
                            Cancel
                        </Button>
                        <Button
                            type="submit"
                            size="sm"
                            className={primaryActionClass}
                            disabled={creating || !upstreamAnalysisId || !downstreamAnalysisId || !upstreamReqId || !downstreamReqId}
                        >
                            {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                            Save trace link
                        </Button>
                    </div>
                </form>
            )}

            {traces.length === 0 ? (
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
                        {traces.map((t) => (
                            <TableRow key={t.id} className={t.isSuspect ? "bg-amber-500/5" : undefined}>
                                <TableCell className="px-5 font-mono text-xs">{t.upstreamReqId || t.sourceReqId}</TableCell>
                                <TableCell className="font-mono text-xs text-muted-foreground">{t.relationType}</TableCell>
                                <TableCell className="font-mono text-xs">{t.downstreamReqId || t.targetReqId}</TableCell>
                                <TableCell>
                                    {t.isSuspect ? (
                                        <span className="inline-flex items-center gap-1 text-xs text-amber-600" title={t.suspectReason || undefined}>
                                            <AlertTriangle className="h-3.5 w-3.5" /> Suspect: upstream changed
                                        </span>
                                    ) : (
                                        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                            <CheckCircle2 className="h-3.5 w-3.5" /> In sync
                                        </span>
                                    )}
                                </TableCell>
                                <TableCell className="px-5 text-right">
                                    <div className="inline-flex items-center gap-1.5">
                                        {t.isSuspect && canEdit && (
                                            <Button
                                                type="button"
                                                size="sm"
                                                className={primaryActionClass}
                                                disabled={resolvingTraceId === t.id}
                                                onClick={() => onResolveTrace(t.id, false)}
                                            >
                                                {resolvingTraceId === t.id ? "Resolving..." : "Mark Reviewed"}
                                            </Button>
                                        )}
                                        {canEdit && onDeleteTrace && (
                                            <Button
                                                type="button"
                                                size="icon"
                                                variant="ghost"
                                                className="h-8 w-8 text-muted-foreground hover:text-destructive"
                                                aria-label={`Delete trace ${t.upstreamReqId} to ${t.downstreamReqId}`}
                                                disabled={deletingId === t.id}
                                                onClick={async () => {
                                                    setDeletingId(t.id);
                                                    try {
                                                        await onDeleteTrace(t.id);
                                                    } finally {
                                                        setDeletingId(null);
                                                    }
                                                }}
                                            >
                                                {deletingId === t.id ? (
                                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                                ) : (
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                )}
                                            </Button>
                                        )}
                                    </div>
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            )}
        </Section>
    );
}
