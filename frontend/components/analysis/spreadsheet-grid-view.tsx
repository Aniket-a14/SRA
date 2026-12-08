"use client";

import React, { useEffect, useMemo, useState } from "react";
import type * as Y from "yjs";
import { Download, Filter, Plus, Search, Table2 } from "lucide-react";
import { toast } from "sonner";
import type { AnalysisResult } from "@/types/analysis";
import type { FormatSection, FormatSpec } from "@/lib/formats/types";
import { resolveFormatSpec } from "@/lib/formats";
import { extractRequirementsSheetRows } from "@/lib/srs-export/excel-export";
import { parseDelimitedTable } from "@/lib/contracts/spreadsheet";
import { COLLAB_LOCAL_ORIGIN } from "@/lib/collab/use-collab-document";
import {
    addCollectionRecord,
    applyTextDiffToYText,
    sortCollectionEntries,
} from "@/lib/contracts/collab";

interface SpreadsheetGridViewProps {
    analysis: AnalysisResult;
    projectTitle: string;
    collabDoc?: Y.Doc | null;
    canEdit?: boolean;
    initialTab?: string;
    matrixOnly?: boolean;
}

function useLiveCollabTick(doc?: Y.Doc | null) {
    const [tick, setTick] = useState(0);
    useEffect(() => {
        if (!doc) return;
        const onUpdate = () => setTick((t) => t + 1);
        doc.on("update", onUpdate);
        return () => {
            doc.off("update", onUpdate);
        };
    }, [doc]);
    return tick;
}

function findRequirementYRecord(doc: Y.Doc, spec: FormatSpec, reqId: string, descFallback: string) {
    const srs = doc.getMap("srs");
    for (const sec of spec.sections) {
        if (sec.kind === "feature-list") {
            const featMap = srs.get(sec.id) as Y.Map<unknown> | undefined;
            if (!featMap) continue;
            for (const fEntry of sortCollectionEntries(featMap)) {
                const frMap = fEntry.record.get("functionalRequirements") as Y.Map<unknown> | undefined;
                if (!frMap) continue;
                for (const rEntry of sortCollectionEntries(frMap)) {
                    const idVal = rEntry.record.get("id");
                    const dVal = rEntry.record.get("description")?.toString?.() || "";
                    if ((reqId && idVal === reqId) || (descFallback && dVal === descFallback)) {
                        return { sectionId: sec.id, collectionMap: frMap, entry: rEntry };
                    }
                }
            }
        } else if (sec.kind === "requirement-group") {
            const reqMap = srs.get(sec.id) as Y.Map<unknown> | undefined;
            if (!reqMap) continue;
            for (const rEntry of sortCollectionEntries(reqMap)) {
                const idVal = rEntry.record.get("id");
                const dVal = rEntry.record.get("description")?.toString?.() || "";
                if ((reqId && idVal === reqId) || (descFallback && dVal === descFallback)) {
                    return { sectionId: sec.id, collectionMap: reqMap, entry: rEntry };
                }
            }
        }
    }
    return null;
}

export function SpreadsheetGridView({
    analysis,
    projectTitle,
    collabDoc = null,
    canEdit = false,
    initialTab,
    matrixOnly = false,
}: SpreadsheetGridViewProps) {
    useLiveCollabTick(collabDoc);
    const spec = useMemo(
        () => resolveFormatSpec(analysis as unknown as { formatId?: string; formatSpecSnapshot?: FormatSpec }),
        [analysis],
    );

    const sheetTabs = useMemo(() => {
        const tabs: Array<{ id: string; label: string; kind: "requirements" | "table" | "traceability-matrix"; section?: FormatSection }> = [];
        if (!matrixOnly) {
            tabs.push({ id: "__requirements__", label: "All Requirements", kind: "requirements" });
        }
        for (const sec of spec.sections) {
            if (sec.kind === "traceability-matrix") {
                tabs.push({ id: sec.id, label: sec.title, kind: "traceability-matrix", section: sec });
            } else if (!matrixOnly && sec.kind === "table") {
                tabs.push({ id: sec.id, label: sec.title, kind: "table", section: sec });
            }
        }
        if (matrixOnly && tabs.length === 0) {
            tabs.push({ id: "__matrix_fallback__", label: "Traceability Matrix", kind: "traceability-matrix" });
        }
        return tabs;
    }, [spec.sections, matrixOnly]);

    const [activeTabId, setActiveTabId] = useState<string>(() => initialTab || sheetTabs[0]?.id || "__requirements__");
    const [searchQuery, setSearchQuery] = useState("");
    const [methodFilter, setMethodFilter] = useState("ALL");

    const activeTab = sheetTabs.find((t) => t.id === activeTabId) || sheetTabs[0];
    const anyData = analysis as unknown as Record<string, unknown>;

    const reqModel = useMemo(
        () => extractRequirementsSheetRows(analysis, spec),
        [analysis, spec],
    );

    const handleDownload = async (kind: "xlsx" | "csv" | "tsv" | "reqif") => {
        try {
            const { saveAs } = await import("file-saver");
            const exporters = await import("@/lib/srs-export");
            if (kind === "xlsx") {
                const { blob, filename } = exporters.exportSrsToExcel(analysis, projectTitle, spec.id);
                saveAs(blob, filename);
                toast.success("Downloaded multi-sheet Excel workbook (.xlsx)");
            } else if (kind === "csv" || kind === "tsv") {
                const { text, filename } = exporters.exportSrsToCsv(
                    analysis,
                    projectTitle,
                    spec.id,
                    { delimiter: kind === "tsv" ? "\t" : "," },
                );
                saveAs(new Blob([text], { type: "text/csv;charset=utf-8" }), filename);
                toast.success(`Downloaded ${kind.toUpperCase()} file`);
            } else {
                const { xml, filename } = exporters.exportSrsToReqIf(analysis, projectTitle, spec.id);
                saveAs(new Blob([xml], { type: "application/xml;charset=utf-8" }), filename);
                toast.success("Downloaded ReqIF 1.2 XML");
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Export failed");
        }
    };

    const updateRequirementCell = (row: Record<string, unknown>, colKey: string, nextVal: string) => {
        if (!collabDoc || !canEdit) return;
        const found = findRequirementYRecord(collabDoc, spec, String(row.reqId || ""), String(row.description || ""));
        if (!found) return;
        const { record } = found.entry;

        if (colKey.startsWith("attr:")) {
            const attrKey = colKey.slice(5);
            let existing: Record<string, unknown> = {};
            try {
                const raw = record.get("customAttrsJson");
                if (typeof raw === "string" && raw) existing = JSON.parse(raw);
            } catch {
                existing = {};
            }
            collabDoc.transact(() => {
                record.set("customAttrsJson", JSON.stringify({ ...existing, [attrKey]: nextVal }));
            }, COLLAB_LOCAL_ORIGIN);
            return;
        }

        if (colKey === "priority") {
            let existing: Record<string, unknown> = {};
            try {
                const raw = record.get("customAttrsJson");
                if (typeof raw === "string" && raw) existing = JSON.parse(raw);
            } catch {
                existing = {};
            }
            collabDoc.transact(() => {
                record.set("customAttrsJson", JSON.stringify({ ...existing, priority: nextVal }));
            }, COLLAB_LOCAL_ORIGIN);
            return;
        }

        const existingY = record.get(colKey);
        if (existingY && typeof (existingY as Y.Text).toString === "function" && typeof (existingY as Y.Text).insert === "function") {
            applyTextDiffToYText(collabDoc, existingY as Y.Text, nextVal, COLLAB_LOCAL_ORIGIN);
        }
    };

    const updateStructuredCell = (sectionId: string, rowIdx: number, fieldName: string, nextVal: string) => {
        if (!collabDoc || !canEdit) return;
        const srs = collabDoc.getMap("srs");
        const coll = srs.get(sectionId) as Y.Map<unknown> | undefined;
        if (!coll) return;
        const entries = sortCollectionEntries(coll);
        const target = entries[rowIdx];
        if (!target) return;
        const existingY = target.record.get(fieldName);
        if (existingY && typeof (existingY as Y.Text).insert === "function") {
            applyTextDiffToYText(collabDoc, existingY as Y.Text, nextVal, COLLAB_LOCAL_ORIGIN);
        } else {
            collabDoc.transact(() => {
                target.record.set(fieldName, nextVal);
            }, COLLAB_LOCAL_ORIGIN);
        }
    };

    const handleAddRow = () => {
        if (!collabDoc || !canEdit || !activeTab) return;
        const srs = collabDoc.getMap("srs");
        if (activeTab.kind === "requirements") {
            const targetSec = spec.sections.find((s) => s.kind === "feature-list" || s.kind === "requirement-group");
            if (!targetSec) return;
            if (targetSec.kind === "feature-list") {
                const featMap = srs.get(targetSec.id) as Y.Map<unknown> | undefined;
                if (!featMap) return;
                const feats = sortCollectionEntries(featMap);
                const firstFeat = feats[0];
                const frMap = firstFeat?.record.get("functionalRequirements") as Y.Map<unknown> | undefined;
                if (frMap) {
                    const nextNum = sortCollectionEntries(frMap).length + 1;
                    addCollectionRecord(
                        collabDoc,
                        frMap,
                        "requirement",
                        {
                            id: `${spec.idPrefix || "REQ"}-${nextNum}`,
                            description: "The system shall ...",
                            verificationMethod: "Test",
                            priority: "Medium",
                        },
                        COLLAB_LOCAL_ORIGIN,
                    );
                    toast.success("Added requirement row");
                }
            } else {
                const reqMap = srs.get(targetSec.id) as Y.Map<unknown> | undefined;
                if (reqMap) {
                    const nextNum = sortCollectionEntries(reqMap).length + 1;
                    addCollectionRecord(
                        collabDoc,
                        reqMap,
                        "requirement",
                        {
                            id: `${spec.idPrefix || "REQ"}-${nextNum}`,
                            description: "The system shall ...",
                            verificationMethod: "Test",
                        },
                        COLLAB_LOCAL_ORIGIN,
                    );
                    toast.success("Added requirement row");
                }
            }
            return;
        }

        if (activeTab.section) {
            const map = srs.get(activeTab.section.id) as Y.Map<unknown> | undefined;
            if (!map) return;
            if (activeTab.kind === "traceability-matrix") {
                addCollectionRecord(
                    collabDoc,
                    map,
                    "traceability-matrix",
                    { sourceReqId: "REQ-1", targetReqId: "TC-1", coverageStatus: "Pending", notes: "" },
                    COLLAB_LOCAL_ORIGIN,
                );
            } else {
                const blank: Record<string, string> = {};
                for (const col of activeTab.section.columns || []) {
                    blank[col.id] = col.enumValues?.[0] || "";
                }
                addCollectionRecord(collabDoc, map, "table", blank, COLLAB_LOCAL_ORIGIN);
            }
            toast.success("Added row");
        }
    };

    const handleSpreadsheetPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
        if (!collabDoc || !canEdit || !activeTab) return;
        const pasted = e.clipboardData?.getData("text/plain") || "";
        if (!pasted.includes("\t") || !pasted.includes("\n")) return;
        const parsed = parseDelimitedTable(pasted, { delimiter: "\t" });
        if (parsed.records.length === 0) return;

        if (activeTab.section && (activeTab.kind === "table" || activeTab.kind === "traceability-matrix")) {
            e.preventDefault();
            const map = collabDoc.getMap("srs").get(activeTab.section.id) as Y.Map<unknown> | undefined;
            if (!map) return;
            for (const rec of parsed.records.slice(0, 50)) {
                addCollectionRecord(collabDoc, map, activeTab.kind, rec, COLLAB_LOCAL_ORIGIN);
            }
            toast.success(`Imported ${Math.min(parsed.records.length, 50)} pasted rows`);
        }
    };

    const filteredReqRows = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return reqModel.rows.filter((r) => {
            if (methodFilter !== "ALL" && String(r.verificationMethod || "") !== methodFilter) return false;
            if (!q) return true;
            return Object.values(r).some((v) => String(v ?? "").toLowerCase().includes(q));
        });
    }, [reqModel.rows, searchQuery, methodFilter]);

    const structuredRows = useMemo(() => {
        if (!activeTab?.section) return [];
        const raw = anyData[activeTab.section.id];
        return Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
    }, [activeTab, anyData]);

    return (
        <div className="px-4 sm:px-6 pb-10 space-y-4" onPaste={handleSpreadsheetPaste} data-testid="spreadsheet-grid-view">
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-foreground/15 bg-muted/20 p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                    {sheetTabs.map((tab) => (
                        <button
                            key={tab.id}
                            type="button"
                            onClick={() => setActiveTabId(tab.id)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                                activeTab?.id === tab.id
                                    ? "bg-foreground text-background border-foreground"
                                    : "bg-background text-muted-foreground border-foreground/15 hover:text-foreground"
                            }`}
                        >
                            <Table2 className="w-3.5 h-3.5" />
                            {tab.label}
                        </button>
                    ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                        <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-muted-foreground" />
                        <input
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Filter rows..."
                            aria-label="Filter spreadsheet rows"
                            className="pl-8 pr-3 py-1 text-xs rounded border border-foreground/15 bg-background w-44"
                        />
                    </div>

                    {activeTab?.kind === "requirements" && (
                        <div className="flex items-center gap-1">
                            <Filter className="w-3.5 h-3.5 text-muted-foreground" />
                            <select
                                aria-label="Filter by verification method"
                                value={methodFilter}
                                onChange={(e) => setMethodFilter(e.target.value)}
                                className="px-2 py-1 text-xs rounded border border-foreground/15 bg-background"
                            >
                                <option value="ALL">All Methods</option>
                                <option value="Test">Test</option>
                                <option value="Inspection">Inspection</option>
                                <option value="Analysis">Analysis</option>
                                <option value="Demonstration">Demonstration</option>
                            </select>
                        </div>
                    )}

                    {canEdit && collabDoc && (
                        <button
                            type="button"
                            onClick={handleAddRow}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border border-foreground/20 bg-background hover:bg-muted/40"
                        >
                            <Plus className="w-3.5 h-3.5" /> Add Row
                        </button>
                    )}

                    <div className="h-4 w-px bg-foreground/15 mx-1" />

                    <button
                        type="button"
                        onClick={() => handleDownload("xlsx")}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                        <Download className="w-3.5 h-3.5" /> Excel (.xlsx)
                    </button>
                    <button
                        type="button"
                        onClick={() => handleDownload("csv")}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border border-foreground/15 bg-background hover:bg-muted/40"
                    >
                        CSV
                    </button>
                    <button
                        type="button"
                        onClick={() => handleDownload("reqif")}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium border border-foreground/15 bg-background hover:bg-muted/40"
                    >
                        ReqIF
                    </button>
                </div>
            </div>

            {/* Grid Surface */}
            {activeTab?.kind === "requirements" ? (
                <div className="rounded-lg border border-foreground/15 overflow-x-auto bg-background">
                    <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-muted/40 border-b border-foreground/15 sticky top-0">
                            <tr>
                                <th className="px-3 py-2 font-mono font-semibold text-[11px] text-muted-foreground">#</th>
                                {reqModel.columns.map((col) => (
                                    <th key={col.key} className="px-3 py-2 font-semibold whitespace-nowrap border-l border-foreground/10">
                                        {col.header || col.key}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-foreground/10">
                            {filteredReqRows.length === 0 ? (
                                <tr>
                                    <td colSpan={reqModel.columns.length + 1} className="px-4 py-8 text-center text-muted-foreground italic">
                                        No requirements match your filter.
                                    </td>
                                </tr>
                            ) : (
                                filteredReqRows.map((row, idx) => (
                                    <tr key={`${String(row.reqId)}-${idx}`} className="hover:bg-muted/15 align-top">
                                        <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">{idx + 1}</td>
                                        {reqModel.columns.map((col) => {
                                            const rawVal = String(row[col.key] ?? "");
                                            const isReadOnlyCol = col.key === "reqId" || col.key === "section";
                                            if (!canEdit || !collabDoc || isReadOnlyCol) {
                                                return (
                                                    <td
                                                        key={col.key}
                                                        className={`px-3 py-2 border-l border-foreground/10 ${col.key === "reqId" ? "font-mono font-semibold whitespace-nowrap text-primary" : "min-w-[140px] max-w-[360px]"}`}
                                                    >
                                                        {rawVal || "—"}
                                                    </td>
                                                );
                                            }
                                            if (Array.isArray(col.enumValues) && col.enumValues.length > 0) {
                                                return (
                                                    <td key={col.key} className="px-2 py-1.5 border-l border-foreground/10">
                                                        <select
                                                            aria-label={`${String(row.reqId)} ${col.header}`}
                                                            value={rawVal}
                                                            onChange={(e) => updateRequirementCell(row, col.key, e.target.value)}
                                                            className="w-full px-2 py-1 rounded border border-foreground/15 bg-background text-xs"
                                                        >
                                                            <option value="">—</option>
                                                            {col.enumValues.map((opt) => (
                                                                <option key={opt} value={opt}>{opt}</option>
                                                            ))}
                                                        </select>
                                                    </td>
                                                );
                                            }
                                            return (
                                                <td key={col.key} className="px-2 py-1.5 border-l border-foreground/10 min-w-[180px]">
                                                    <textarea
                                                        aria-label={`${String(row.reqId)} ${col.header}`}
                                                        value={rawVal}
                                                        rows={rawVal.length > 90 ? 3 : 2}
                                                        onChange={(e) => updateRequirementCell(row, col.key, e.target.value)}
                                                        className="w-full px-2 py-1 rounded border border-transparent hover:border-foreground/15 focus:border-primary focus:outline-none bg-transparent text-xs resize-y"
                                                    />
                                                </td>
                                            );
                                        })}
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            ) : (
                <div className="rounded-lg border border-foreground/15 overflow-x-auto bg-background">
                    {(() => {
                        const sec = activeTab?.section;
                        const cols = activeTab?.kind === "traceability-matrix"
                            ? [
                                { id: "sourceReqId", label: "Source ID", type: "text" as const },
                                { id: "targetReqId", label: "Target ID", type: "text" as const },
                                { id: "verificationId", label: "Verification ID", type: "text" as const },
                                { id: "coverageStatus", label: "Coverage Status", type: "enum" as const, enumValues: ["Covered", "Partial", "Pending", "Suspect"] },
                                { id: "notes", label: "Notes", type: "text" as const },
                            ]
                            : (sec?.columns || []);

                        if (cols.length === 0) {
                            return <div className="p-8 text-center text-xs text-muted-foreground">No structured columns defined for this section.</div>;
                        }

                        const filtered = structuredRows.filter((row) => {
                            const q = searchQuery.trim().toLowerCase();
                            if (!q) return true;
                            return Object.values(row).some((v) => String(v ?? "").toLowerCase().includes(q));
                        });

                        return (
                            <table className="w-full text-left text-xs border-collapse">
                                <thead className="bg-muted/40 border-b border-foreground/15">
                                    <tr>
                                        <th className="px-3 py-2 font-mono text-[11px] text-muted-foreground">#</th>
                                        {cols.map((col) => (
                                            <th key={col.id} className="px-3 py-2 font-semibold border-l border-foreground/10 whitespace-nowrap">
                                                {col.label}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-foreground/10">
                                    {filtered.length === 0 ? (
                                        <tr>
                                            <td colSpan={cols.length + 1} className="px-4 py-8 text-center text-muted-foreground italic">
                                                No rows yet.{canEdit && collabDoc ? " Click Add Row or paste Excel/TSV rows here." : ""}
                                            </td>
                                        </tr>
                                    ) : (
                                        filtered.map((row, rIdx) => (
                                            <tr key={rIdx} className="hover:bg-muted/15 align-top">
                                                <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">{rIdx + 1}</td>
                                                {cols.map((col) => {
                                                    const val = String(row[col.id] ?? "");
                                                    if (!canEdit || !collabDoc || !sec) {
                                                        return (
                                                            <td key={col.id} className="px-3 py-2 border-l border-foreground/10">
                                                                {val || "—"}
                                                            </td>
                                                        );
                                                    }
                                                    if (col.type === "enum" && Array.isArray(col.enumValues) && col.enumValues.length > 0) {
                                                        return (
                                                            <td key={col.id} className="px-2 py-1.5 border-l border-foreground/10">
                                                                <select
                                                                    value={val}
                                                                    onChange={(e) => updateStructuredCell(sec.id, rIdx, col.id, e.target.value)}
                                                                    className="w-full px-2 py-1 rounded border border-foreground/15 bg-background text-xs"
                                                                >
                                                                    <option value="">—</option>
                                                                    {col.enumValues.map((opt) => (
                                                                        <option key={opt} value={opt}>{opt}</option>
                                                                    ))}
                                                                </select>
                                                            </td>
                                                        );
                                                    }
                                                    return (
                                                        <td key={col.id} className="px-2 py-1.5 border-l border-foreground/10 min-w-[140px]">
                                                            <input
                                                                value={val}
                                                                onChange={(e) => updateStructuredCell(sec.id, rIdx, col.id, e.target.value)}
                                                                className="w-full px-2 py-1 rounded border border-transparent hover:border-foreground/15 focus:border-primary focus:outline-none bg-transparent text-xs"
                                                            />
                                                        </td>
                                                    );
                                                })}
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        );
                    })()}
                </div>
            )}
        </div>
    );
}
