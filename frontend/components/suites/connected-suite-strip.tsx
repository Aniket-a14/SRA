"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, GitFork, Link2, Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { NativeSelect, primaryActionClass } from "@/components/org/ui";
import { useAuthFetch } from "@/lib/hooks";
import { readApiJson, SUITE_ENDPOINTS, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import { cn } from "@/lib/utils";
import type { Analysis } from "@/types/analysis";
import type { BlueprintItem, SuiteDetail, SuiteSummary } from "./types";

interface ConnectedSuiteStripProps {
    analysis: Analysis;
    token: string;
    organizationId?: string | null;
    documentHref?: (analysisId: string) => string;
    suiteHref?: (suiteId: string) => string;
    onSuiteLinked?: () => void;
    onOpenSuiteHref?: (href: string) => void;
}

export function ConnectedSuiteStrip({
    analysis,
    token,
    organizationId = null,
    documentHref = (id) => `/analysis/${id}`,
    suiteHref = (suiteId) => `/suites/${suiteId}`,
    onSuiteLinked,
    onOpenSuiteHref,
}: ConnectedSuiteStripProps) {
    const authFetch = useAuthFetch();
    const [loadedSuite, setLoadedSuite] = useState<SuiteDetail | null>(null);
    const suite = loadedSuite && loadedSuite.id === analysis.suiteId ? loadedSuite : null;

    // Derive modal
    const [deriveOpen, setDeriveOpen] = useState(false);
    const [blueprints, setBlueprints] = useState<BlueprintItem[]>([]);
    const [selectedBlueprint, setSelectedBlueprint] = useState("urs-frs-dsw");
    const [sourceSlotKey, setSourceSlotKey] = useState("");
    const [autoGenerateRemaining, setAutoGenerateRemaining] = useState(true);
    const [deriving, setDeriving] = useState(false);

    // Attach to existing suite modal
    const [attachOpen, setAttachOpen] = useState(false);
    const [existingSuites, setExistingSuites] = useState<SuiteSummary[]>([]);
    const [targetSuiteId, setTargetSuiteId] = useState("");
    const [targetSlotKey, setTargetSlotKey] = useState("");
    const [attaching, setAttaching] = useState(false);

    useEffect(() => {
        if (!token || !analysis.suiteId) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await authFetch(SUITE_ENDPOINTS.detail(analysis.suiteId!));
                if (!res.ok) return;
                const data = await readApiJson<{ suite: SuiteDetail }>(res);
                if (!cancelled) setLoadedSuite(data.suite);
            } catch {
                // Keep quiet if suite lookup fails or mock fetch ignores it
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [token, analysis.suiteId, analysis.id, authFetch]);

    const openDeriveModal = async () => {
        setDeriveOpen(true);
        try {
            const q = organizationId ? `?organizationId=${encodeURIComponent(organizationId)}` : "";
            const res = await authFetch(TEMPLATE_ENDPOINTS.blueprints(q));
            const data = await readApiJson<{ blueprints: BlueprintItem[] }>(res);
            setBlueprints(data.blueprints || []);
        } catch {
            // fallback to default id
        }
    };

    const openAttachModal = async () => {
        setAttachOpen(true);
        try {
            const q = organizationId
                ? `?organizationId=${encodeURIComponent(organizationId)}`
                : "?scope=personal";
            const res = await authFetch(SUITE_ENDPOINTS.list(q));
            const data = await readApiJson<{ suites: SuiteSummary[] }>(res);
            setExistingSuites(data.suites || []);
        } catch {
            setExistingSuites([]);
        }
    };

    const activeBlueprint = blueprints.find((b) => b.id === selectedBlueprint);
    const blueprintNodes = activeBlueprint?.nodes || activeBlueprint?.documentsJson || [];
    const selectedSuiteSummary = existingSuites.find((s) => s.id === targetSuiteId);
    const attachableSlots = selectedSuiteSummary?.nodesJson?.slots || [];

    const handleDeriveSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setDeriving(true);
        try {
            const res = await authFetch(SUITE_ENDPOINTS.fromAnalysis(analysis.id), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    blueprintId: selectedBlueprint,
                    ...(sourceSlotKey ? { sourceSlotKey } : {}),
                    autoGenerateRemaining,
                    mode: "ai",
                }),
            });
            const data = await readApiJson<{ suite: { id: string } }>(res);
            toast.success(
                autoGenerateRemaining
                    ? "Connected suite created and downstream specs queued"
                    : "Connected suite created from specification"
            );
            setDeriveOpen(false);
            const targetUrl = suiteHref(data.suite.id);
            if (onOpenSuiteHref) {
                onOpenSuiteHref(targetUrl);
            } else if (typeof window !== "undefined") {
                window.location.assign(targetUrl);
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to derive connected suite");
        } finally {
            setDeriving(false);
        }
    };

    const handleAttachSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!targetSuiteId || !targetSlotKey) return;
        setAttaching(true);
        try {
            const res = await authFetch(SUITE_ENDPOINTS.attachNode(targetSuiteId, targetSlotKey), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ analysisId: analysis.id }),
            });
            await readApiJson(res);
            toast.success("Document linked to suite");
            setAttachOpen(false);
            onSuiteLinked?.();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to connect document to suite");
        } finally {
            setAttaching(false);
        }
    };

    if (analysis.status !== "COMPLETED") {
        return null;
    }

    if (analysis.suiteId) {
        if (!suite) return null;
        const relatedSuspect = (suite.traces || []).filter(
            (t) => t.isSuspect && (t.upstreamAnalysisId === analysis.id || t.downstreamAnalysisId === analysis.id)
        ).length;

        return (
            <div className="no-print border-b border-foreground/10 bg-muted/15 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Link
                        href={suiteHref(suite.id)}
                        className="inline-flex items-center gap-1.5 font-medium text-foreground hover:underline"
                    >
                        <GitFork className="h-3.5 w-3.5 text-muted-foreground" />
                        <span className="truncate max-w-[200px]">{suite.name}</span>
                    </Link>
                    <span className="text-muted-foreground">/</span>
                    <div className="flex flex-wrap items-center gap-1">
                        {suite.slots.map((slot) => {
                            const isCurrent = slot.slotKey === analysis.suiteSlotKey || slot.analysisId === analysis.id;
                            const hasDoc = Boolean(slot.analysisId) && !["QUEUED", "PENDING"].includes(slot.status);
                            if (hasDoc && slot.analysisId) {
                                return (
                                    <Link
                                        key={slot.slotKey}
                                        href={documentHref(slot.analysisId)}
                                        className={cn(
                                            "inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[11px] border transition-colors",
                                            isCurrent
                                                ? "bg-foreground text-background border-foreground font-medium"
                                                : "border-border bg-background hover:border-foreground/30 text-foreground"
                                        )}
                                    >
                                        {slot.category}
                                    </Link>
                                );
                            }
                            return (
                                <span
                                    key={slot.slotKey}
                                    className="inline-flex items-center rounded px-2 py-0.5 font-mono text-[11px] border border-dashed border-border text-muted-foreground"
                                >
                                    {slot.category}
                                </span>
                            );
                        })}
                    </div>
                </div>

                <div className="flex items-center gap-2">
                    {relatedSuspect > 0 && (
                        <Link
                            href={suiteHref(suite.id)}
                            className="inline-flex items-center gap-1 text-amber-600 hover:underline font-medium"
                        >
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {relatedSuspect} suspect {relatedSuspect === 1 ? "link" : "links"}
                        </Link>
                    )}
                    <Link
                        href={suiteHref(suite.id)}
                        className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground font-medium"
                    >
                        Suite cockpit <ArrowUpRight className="h-3 w-3" />
                    </Link>
                </div>
            </div>
        );
    }

    return (
        <>
            <div className="no-print border-b border-foreground/10 bg-muted/10 px-4 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-muted-foreground">
                    Standalone specification · Connect to derive linked docs or maintain cross-doc traceability.
                </span>
                <div className="flex items-center gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={openAttachModal}
                    >
                        <Link2 className="h-3 w-3 mr-1" /> Attach to suite
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={openDeriveModal}
                    >
                        <Sparkles className="h-3 w-3 mr-1" /> Derive connected docs
                    </Button>
                </div>
            </div>

            <Dialog open={deriveOpen} onOpenChange={setDeriveOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Derive connected specifications</DialogTitle>
                        <DialogDescription>
                            Turn this document into a connected suite (e.g. URS → FRS → DSW) so downstream specifications preserve its requirement IDs.
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleDeriveSubmit} className="space-y-4">
                        <div className="space-y-1.5">
                            <Label className="text-xs">Suite blueprint</Label>
                            <NativeSelect
                                value={selectedBlueprint}
                                onChange={(e) => {
                                    setSelectedBlueprint(e.target.value);
                                    setSourceSlotKey("");
                                }}
                            >
                                {(blueprints.length > 0 ? blueprints : [
                                    { id: "urs-frs-dsw", name: "Core Engineering Suite (URS + FRS + DSW)" },
                                    { id: "gamp5-validation", name: "GxP / GAMP 5 Validation Suite" },
                                    { id: "agile-product-suite", name: "Agile Product Suite (BRD + PRD + Architecture + Test Plan)" },
                                ]).map((bp) => (
                                    <option key={bp.id} value={bp.id}>{bp.name}</option>
                                ))}
                            </NativeSelect>
                        </div>

                        {blueprintNodes.length > 0 && (
                            <div className="space-y-1.5">
                                <Label className="text-xs">Place this document in slot</Label>
                                <NativeSelect value={sourceSlotKey} onChange={(e) => setSourceSlotKey(e.target.value)}>
                                    <option value="">Auto-detect matching slot</option>
                                    {blueprintNodes.map((n) => (
                                        <option key={n.slotKey} value={n.slotKey}>
                                            {n.label || n.title || n.slotKey} ({n.category})
                                        </option>
                                    ))}
                                </NativeSelect>
                            </div>
                        )}

                        <div className="flex items-start gap-2 rounded-lg border border-border p-3">
                            <Checkbox
                                id="auto-gen-downstream"
                                checked={autoGenerateRemaining}
                                onCheckedChange={(checked) => setAutoGenerateRemaining(checked === true)}
                            />
                            <div className="space-y-0.5">
                                <Label htmlFor="auto-gen-downstream" className="text-xs cursor-pointer">
                                    Auto-generate remaining downstream documents with AI
                                </Label>
                                <p className="text-[11px] text-muted-foreground">
                                    Uses this document&apos;s requirements as upstream input to populate the rest of the suite immediately.
                                </p>
                            </div>
                        </div>

                        <div className="flex justify-end gap-2">
                            <Button type="button" variant="outline" size="sm" onClick={() => setDeriveOpen(false)}>
                                Cancel
                            </Button>
                            <Button type="submit" size="sm" className={primaryActionClass} disabled={deriving}>
                                {deriving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                Create connected suite
                            </Button>
                        </div>
                    </form>
                </DialogContent>
            </Dialog>

            <Dialog open={attachOpen} onOpenChange={setAttachOpen}>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Connect to existing suite</DialogTitle>
                        <DialogDescription>
                            Link this specification to an open slot in one of your suites and extract traceability links automatically.
                        </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleAttachSubmit} className="space-y-4">
                        <div className="space-y-1.5">
                            <Label className="text-xs">Destination suite</Label>
                            <NativeSelect
                                value={targetSuiteId}
                                onChange={(e) => {
                                    setTargetSuiteId(e.target.value);
                                    setTargetSlotKey("");
                                }}
                                required
                            >
                                <option value="">Choose a suite...</option>
                                {existingSuites.map((s) => (
                                    <option key={s.id} value={s.id}>{s.name}</option>
                                ))}
                            </NativeSelect>
                        </div>

                        {targetSuiteId && (
                            <div className="space-y-1.5">
                                <Label className="text-xs">Target slot</Label>
                                <NativeSelect
                                    value={targetSlotKey}
                                    onChange={(e) => setTargetSlotKey(e.target.value)}
                                    required
                                >
                                    <option value="">Choose a slot...</option>
                                    {attachableSlots.map((slot) => (
                                        <option key={slot.slotKey} value={slot.slotKey}>
                                            {slot.label} ({slot.category}){slot.analysisId ? " · replace current" : ""}
                                        </option>
                                    ))}
                                </NativeSelect>
                            </div>
                        )}

                        <div className="flex justify-end gap-2">
                            <Button type="button" variant="outline" size="sm" onClick={() => setAttachOpen(false)}>
                                Cancel
                            </Button>
                            <Button type="submit" size="sm" className={primaryActionClass} disabled={attaching || !targetSuiteId || !targetSlotKey}>
                                {attaching && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                Link document
                            </Button>
                        </div>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    );
}
