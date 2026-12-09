"use client";

import React, { useEffect, useMemo, useState } from "react";
import type * as Y from "yjs";
import { Download, Filter, Plus, Search, Table2 } from "lucide-react";
import { toast } from "sonner";
import type { AnalysisResult } from "@/types/analysis";
import type { FormatSection, FormatSpec } from "@/lib/formats/types";
import { resolveFormatSpec } from "@/lib/formats";
import { buildRequirementSheet } from "@/lib/contracts/sheet";
import { deterministicReqId, extractEmbeddedReqId } from "@/lib/contracts/requirements";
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

const TRACEABILITY_MATRIX_COLS: Array<{
    id: string;
    label: string;
    type: "text" | "enum";
    enumValues?: string[];
    aliases?: string[];
}> = [
    { id: "sourceReqId", label: "Source ID", type: "text", aliases: ["Source Req ID"] },
    { id: "targetReqId", label: "Target ID", type: "text", aliases: ["Target Req ID"] },
    { id: "verificationId", label: "Verification ID", type: "text" },
    { id: "coverageStatus", label: "Coverage Status", type: "enum", enumValues: ["Covered", "Partial", "Pending", "Suspect"] },
    { id: "notes", label: "Notes", type: "text" },
];

function readYString(record: Y.Map<unknown>, key: string): string {
    const val = record.get(key);
    if (typeof val === "string") return val;
    if (val && typeof (val as Y.Text).toString === "function") return (val as Y.Text).toString();
    return "";
}

/**
 * Number records the way `extractCanonicalRequirements` numbers the rows on screen (stored,
 * embedded or text-derived ID, with -2, -3 for repeats), so an edit reaches the row shown.
 * Records must be offered in the same order the extractor reads them.
 */
function requirementMatcher(targetReqId: string) {
    const used = new Set<string>();
    return (record: Y.Map<unknown>, fallbackPrefix: string, scopeKey: string): boolean => {
        const description = readYString(record, "description").trim();
        const stored = readYString(record, "reqId").trim();
        if (!stored && !description) return false;
        const raw = stored || extractEmbeddedReqId(description) || "";
        let clean = raw.slice(0, 128).replace(/[^A-Za-z0-9._-]+/g, "-");
        while (clean.startsWith("-")) clean = clean.slice(1);
        while (clean.endsWith("-")) clean = clean.slice(0, -1);
        const base = clean.slice(0, 64) || deterministicReqId(fallbackPrefix, description, scopeKey);
        let id = base;
        for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
        used.add(id);
        return id === targetReqId;
    };
}

function findRequirementYRecord(doc: Y.Doc, spec: FormatSpec, reqId: string) {
    const targetReqId = String(reqId || "").trim();
    if (!targetReqId) return null;
    const matches = requirementMatcher(targetReqId);
    const srs = doc.getMap("srs");
    for (const sec of spec.sections) {
        if (sec.kind === "feature-list") {
            const featMap = srs.get(sec.id) as Y.Map<unknown> | undefined;
            if (!featMap) continue;
            const feats = sortCollectionEntries(featMap);
            for (let fIdx = 0; fIdx < feats.length; fIdx += 1) {
                const fEntry = feats[fIdx];
                const groupName = readYString(fEntry.record, "name").trim() || `${sec.title} ${fIdx + 1}`;
                const frMap = fEntry.record.get("functionalRequirements") as Y.Map<unknown> | undefined;
                if (!frMap) continue;
                const prefix = sec.idPrefix || spec.idPrefix || "FR";
                for (const rEntry of sortCollectionEntries(frMap)) {
                    if (matches(rEntry.record, prefix, `${sec.id}:${groupName}`)) {
                        return { sectionId: sec.id, collectionMap: frMap, entry: rEntry };
                    }
                }
            }
        } else if (sec.kind === "requirement-group") {
            const reqMap = srs.get(sec.id) as Y.Map<unknown> | undefined;
            if (!reqMap) continue;
            const prefix = sec.idPrefix || spec.idPrefix || "FR";
            for (const rEntry of sortCollectionEntries(reqMap)) {
                if (matches(rEntry.record, prefix, `${sec.id}:${sec.title}`)) {
                    return { sectionId: sec.id, collectionMap: reqMap, entry: rEntry };
                }
            }
        } else if (sec.kind === "group") {
            const grpMap = srs.get(sec.id) as Y.Map<unknown> | undefined;
            if (!grpMap) continue;
            for (const field of sec.fields || []) {
                if (field.kind !== "shell-list") continue;
                const shellMap = grpMap.get(field.id) as Y.Map<unknown> | undefined;
                if (!shellMap) continue;
                const scopeKey = `${sec.id}.${field.id}:${field.label || field.id}`;
                for (const rEntry of sortCollectionEntries(shellMap)) {
                    if (matches(rEntry.record, "NFR", scopeKey)) {
                        return { sectionId: `${sec.id}.${field.id}`, collectionMap: shellMap, entry: rEntry };
                    }
                }
            }
        }
    }
    return null;
}

function mapPastedRecordToColumns(
    record: Record<string, string>,
    columns: Array<{ id: string; label?: string; aliases?: string[] }>,
): Record<string, string> {
    if (columns.length === 0) return record;
    const byLowerHeader = new Map<string, string>();
    for (const [k, v] of Object.entries(record)) {
        byLowerHeader.set(k.trim().toLowerCase(), v);
    }
    const mapped: Record<string, string> = {};
    for (const col of columns) {
        const candidates = [col.id, col.label || "", ...(col.aliases || [])]
            .map((c) => c.trim().toLowerCase())
            .filter(Boolean);
        let value = "";
        for (const candidate of candidates) {
            if (byLowerHeader.has(candidate)) {
                value = byLowerHeader.get(candidate) ?? "";
                break;
            }
        }
        mapped[col.id] = value;
    }
    return mapped;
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
        () => buildRequirementSheet(analysis, spec, { includeTables: false }),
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
        const found = findRequirementYRecord(collabDoc, spec, String(row.reqId || ""));
        if (!found) {
            toast.error(`${String(row.reqId || "This row")} cannot be edited here. Edit it in the document view.`);
            return;
        }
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
                            id: `${targetSec.idPrefix || spec.idPrefix || "FR"}-${nextNum}`,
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
                            id: `${targetSec.idPrefix || spec.idPrefix || "REQ"}-${nextNum}`,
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
            const cols = activeTab.kind === "traceability-matrix"
                ? TRACEABILITY_MATRIX_COLS
                : (activeTab.section.columns || []);
            for (const rec of parsed.records.slice(0, 50)) {
                const mapped = mapPastedRecordToColumns(rec, cols);
                addCollectionRecord(collabDoc, map, activeTab.kind, mapped, COLLAB_LOCAL_ORIGIN);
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
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-border bg-muted/20 p-3">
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm text-xs font-medium bg-foreground text-background hover:bg-foreground/90"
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
                <div className="rounded-sm border border-border overflow-x-auto bg-background">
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
                            ? TRACEABILITY_MATRIX_COLS
                            : (sec?.columns || []);

                        if (cols.length === 0) {
                            return <div className="p-8 text-center text-xs text-muted-foreground">No structured columns defined for this section.</div>;
                        }

                        const filtered = structuredRows
                            .map((row, sourceIdx) => ({ row, sourceIdx }))
                            .filter(({ row }) => {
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
                                        filtered.map(({ row, sourceIdx }, displayIdx) => (
                                            <tr key={sourceIdx} className="hover:bg-muted/15 align-top">
                                                <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">{displayIdx + 1}</td>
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
                                                                    aria-label={`${sec.title} row ${sourceIdx + 1} ${col.label}`}
                                                                    value={val}
                                                                    onChange={(e) => updateStructuredCell(sec.id, sourceIdx, col.id, e.target.value)}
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
                                                                aria-label={`${sec.title} row ${sourceIdx + 1} ${col.label}`}
                                                                value={val}
                                                                onChange={(e) => updateStructuredCell(sec.id, sourceIdx, col.id, e.target.value)}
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
