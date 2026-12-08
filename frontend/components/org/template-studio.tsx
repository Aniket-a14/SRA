"use client";

import React, { useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Code2, FileUp, Loader2, Plus, Save, Sparkles, Trash2 } from "lucide-react";
import { useAuthFetch } from "@/lib/hooks";
import { readApiJson, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import type { FormatField, FormatSection, SectionKind, TableColumnSpec, TableColumnType } from "@/lib/formats/types";
import type { DocumentCategory, DocumentTemplateRecord } from "@/types/organization";

const DOCUMENT_CATEGORIES: DocumentCategory[] = [
    "SRS",
    "URS",
    "FRS",
    "DS",
    "IQ",
    "OQ",
    "PQ",
    "RTM",
    "PRD",
    "CUSTOM",
];

const SECTION_KINDS: Array<{ value: SectionKind; label: string }> = [
    { value: "prose", label: "Narrative / Prose" },
    { value: "group", label: "Grouped Subsections" },
    { value: "requirement-group", label: "Requirements List (ISO 29148)" },
    { value: "feature-list", label: "System Features & Functional Specs" },
    { value: "table", label: "Tabular Grid / Test Script Sheet" },
    { value: "traceability-matrix", label: "Traceability Matrix (RTM)" },
    { value: "user-stories", label: "User Stories" },
    { value: "list", label: "Bullet List" },
    { value: "glossary", label: "Glossary" },
    { value: "diagrams", label: "Architecture Diagrams" },
];

const COLUMN_TYPES: TableColumnType[] = ["text", "enum", "req-ref", "number", "date", "boolean"];

function toSlugId(raw: string, fallback: string): string {
    const cleaned = String(raw || "")
        .replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => String(c).toUpperCase())
        .replace(/[^a-zA-Z0-9_]/g, "");
    if (!cleaned) return fallback;
    return cleaned[0].toLowerCase() + cleaned.slice(1);
}

interface EditorTableColumn extends TableColumnSpec {
    _key: string;
    _enumText?: string;
}

interface EditorFormatField extends FormatField {
    _key: string;
}

interface EditorFormatSection extends Omit<FormatSection, "columns" | "fields"> {
    _key: string;
    columns?: EditorTableColumn[];
    fields?: EditorFormatField[];
}

let editorRowKeySeq = 0;
function createRowKey(prefix: string): string {
    editorRowKeySeq += 1;
    return `${prefix}-${editorRowKeySeq}`;
}

function parseEnumValues(raw: string): string[] {
    return raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
}

function toEditorColumn(col: TableColumnSpec): EditorTableColumn {
    return { ...col, _key: createRowKey("col") };
}

function toEditorField(field: FormatField): EditorFormatField {
    return { ...field, _key: createRowKey("fld") };
}

function toEditorSection(sec: FormatSection): EditorFormatSection {
    const { columns, fields, ...rest } = sec;
    return {
        ...rest,
        _key: createRowKey("sec"),
        ...(columns ? { columns: columns.map(toEditorColumn) } : {}),
        ...(fields ? { fields: fields.map(toEditorField) } : {}),
    };
}

function serializeColumn(col: EditorTableColumn): TableColumnSpec {
    const { _key, _enumText, ...rest } = col;
    void _key;
    if (rest.type === "enum") {
        return {
            ...rest,
            enumValues: _enumText !== undefined ? parseEnumValues(_enumText) : (rest.enumValues || []),
        };
    }
    return rest;
}

function serializeField(field: EditorFormatField): FormatField {
    const { _key, ...rest } = field;
    void _key;
    return rest;
}

function serializeSection(sec: EditorFormatSection, idx: number): FormatSection {
    const { _key, columns, fields, ...rest } = sec;
    void _key;
    return {
        ...rest,
        number: String(idx + 1),
        ...(columns ? { columns: columns.map(serializeColumn) } : {}),
        ...(fields ? { fields: fields.map(serializeField) } : {}),
    };
}

function renumberSections(list: EditorFormatSection[]): EditorFormatSection[] {
    return list.map((sec, idx) => ({ ...sec, number: String(idx + 1) }));
}

function readFileAsBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const raw = String(reader.result || "");
            const comma = raw.indexOf(",");
            resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
        };
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
    });
}

export interface TemplateStudioProps {
    organizationId?: string | null;
    teamId?: string | null;
    scope?: "ORGANIZATION" | "TEAM" | "PERSONAL";
    onCreated?: (template: DocumentTemplateRecord) => void;
}

export function TemplateStudio({
    organizationId = null,
    teamId = null,
    scope = "ORGANIZATION",
    onCreated,
}: TemplateStudioProps) {
    const authFetch = useAuthFetch();
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [name, setName] = useState("Company GAMP 5 URS");
    const [category, setCategory] = useState<DocumentCategory>("URS");
    const [idPrefix, setIdPrefix] = useState("URS");
    const [description, setDescription] = useState("Organization-standard requirements specification format.");
    const [tier, setTier] = useState<"light" | "detailed">("detailed");
    const [isDefault, setIsDefault] = useState(false);

    const [sections, setSections] = useState<EditorFormatSection[]>(() =>
        [
            { id: "purpose", number: "1", title: "Purpose & Intended Use", kind: "prose" as const },
            { id: "userRequirements", number: "2", title: "User Requirements", kind: "requirement-group" as const, requirementModel: "iso-29148" as const },
            {
                id: "verificationSchedule",
                number: "3",
                title: "Verification Table",
                kind: "table" as const,
                columns: [
                    { id: "reqId", label: "Requirement ID", type: "req-ref" as const, required: true },
                    { id: "acceptanceCriteria", label: "Acceptance Criteria", type: "text" as const },
                    { id: "verificationMethod", label: "Method", type: "enum" as const, enumValues: ["Test", "Inspection", "Analysis", "Demonstration"] },
                    { id: "status", label: "Status", type: "enum" as const, enumValues: ["Draft", "Approved", "Verified"] },
                ],
            },
            { id: "traceabilityMatrix", number: "4", title: "Traceability Matrix", kind: "traceability-matrix" as const },
        ].map(toEditorSection)
    );

    const [customAttributes, setCustomAttributes] = useState<EditorTableColumn[]>(() =>
        [
            { id: "gampCategory", label: "GAMP Category", type: "enum" as const, enumValues: ["Cat 1", "Cat 3", "Cat 4", "Cat 5"] },
            { id: "criticality", label: "GxP Criticality", type: "enum" as const, enumValues: ["Direct Impact", "Indirect Impact", "No Impact"] },
        ].map(toEditorColumn)
    );

    const [exportProfile, setExportProfile] = useState<Record<string, unknown>>({
        includeDocumentControlSheet: true,
        defaultIdPrefix: "URS",
    });

    const [showJsonPreview, setShowJsonPreview] = useState(false);
    const [compiling, setCompiling] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [warnings, setWarnings] = useState<string[]>([]);
    const [statusMessage, setStatusMessage] = useState<string | null>(null);

    const formatSpecPreview = useMemo(() => {
        const cleanCustomAttributes = customAttributes.map(serializeColumn);
        return {
            id: toSlugId(name, "custom-template").toLowerCase(),
            name: name.trim() || "Custom Template",
            description: description.trim(),
            category,
            idPrefix: (idPrefix || category || "REQ").trim().toUpperCase(),
            tier,
            coverSubtitle: `${category} Specification`,
            requirementModel: "iso-29148" as const,
            ...(cleanCustomAttributes.length > 0 ? { customAttributes: cleanCustomAttributes } : {}),
            sections: sections.map(serializeSection),
        };
    }, [name, description, category, idPrefix, tier, customAttributes, sections]);

    const handleUploadCompile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setError(null);
        setWarnings([]);
        setStatusMessage(null);
        setCompiling(true);
        try {
            const base64Data = await readFileAsBase64(file);
            const res = await authFetch(TEMPLATE_ENDPOINTS.compileUpload(), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    filename: file.name,
                    mimeType: file.type || undefined,
                    base64Data,
                    category,
                    scope,
                    organizationId: organizationId || undefined,
                    teamId: teamId || undefined,
                    idPrefix: idPrefix.trim() || undefined,
                    save: false,
                }),
            });
            const data = await readApiJson<{
                templateCandidate: {
                    name: string;
                    description?: string;
                    category: DocumentCategory;
                    formatSpecJson: {
                        idPrefix?: string;
                        tier?: "light" | "detailed";
                        sections?: FormatSection[];
                        customAttributes?: TableColumnSpec[];
                    };
                    exportProfileJson?: Record<string, unknown>;
                };
                warnings?: string[];
            }>(res);

            const cand = data.templateCandidate;
            setName(cand.name || name);
            if (cand.description) setDescription(cand.description);
            if (cand.category) setCategory(cand.category);
            if (cand.formatSpecJson?.idPrefix) setIdPrefix(cand.formatSpecJson.idPrefix);
            if (cand.formatSpecJson?.tier) setTier(cand.formatSpecJson.tier);
            if (Array.isArray(cand.formatSpecJson?.sections) && cand.formatSpecJson.sections.length > 0) {
                setSections(renumberSections(cand.formatSpecJson.sections.map(toEditorSection)));
            }
            if (Array.isArray(cand.formatSpecJson?.customAttributes)) {
                setCustomAttributes(cand.formatSpecJson.customAttributes.map(toEditorColumn));
            }
            if (cand.exportProfileJson) setExportProfile(cand.exportProfileJson);
            setWarnings(data.warnings || []);
            setStatusMessage(`Compiled ${cand.formatSpecJson?.sections?.length || 0} sections from "${file.name}". Review or adjust below before saving.`);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to compile uploaded template.");
        } finally {
            setCompiling(false);
            if (fileInputRef.current) fileInputRef.current.value = "";
        }
    };

    const addSection = (kind: SectionKind = "prose") => {
        const idx = sections.length + 1;
        const base: EditorFormatSection = toEditorSection({
            id: `section_${idx}`,
            number: String(idx),
            title: kind === "table" ? "Verification Table" : kind === "traceability-matrix" ? "Traceability Matrix" : `Section ${idx}`,
            kind,
            ...(kind === "requirement-group" ? { requirementModel: "iso-29148" } : {}),
            ...(kind === "table"
                ? {
                    columns: [
                        { id: "itemId", label: "ID", type: "text", required: true },
                        { id: "description", label: "Description", type: "text" },
                        { id: "status", label: "Status", type: "enum", enumValues: ["Pending", "Pass", "Fail"] },
                    ],
                }
                : {}),
            ...(kind === "group"
                ? {
                    fields: [{ id: "overview", label: "Overview", kind: "prose" }],
                }
                : {}),
        });
        setSections(renumberSections([...sections, base]));
    };

    const updateSection = (idx: number, patch: Partial<EditorFormatSection>) => {
        setSections((prev) => renumberSections(prev.map((s, i) => (i === idx ? { ...s, ...patch } : s))));
    };

    const moveSection = (idx: number, dir: -1 | 1) => {
        const target = idx + dir;
        if (target < 0 || target >= sections.length) return;
        const copy = [...sections];
        const [item] = copy.splice(idx, 1);
        copy.splice(target, 0, item);
        setSections(renumberSections(copy));
    };

    const removeSection = (idx: number) => {
        if (sections.length <= 1) return;
        setSections((prev) => renumberSections(prev.filter((_, i) => i !== idx)));
    };

    const updateTableColumn = (secIdx: number, colIdx: number, patch: Partial<EditorTableColumn>) => {
        const cols = [...(sections[secIdx].columns || [])];
        cols[colIdx] = { ...cols[colIdx], ...patch };
        updateSection(secIdx, { columns: cols });
    };

    const addTableColumn = (secIdx: number) => {
        const cols = [...(sections[secIdx].columns || [])];
        cols.push(toEditorColumn({
            id: `col_${cols.length + 1}`,
            label: `Column ${cols.length + 1}`,
            type: "text",
        }));
        updateSection(secIdx, { columns: cols });
    };

    const removeTableColumn = (secIdx: number, colIdx: number) => {
        const cols = (sections[secIdx].columns || []).filter((_, i) => i !== colIdx);
        updateSection(secIdx, { columns: cols });
    };

    const addGroupField = (secIdx: number) => {
        const fields: EditorFormatField[] = [...(sections[secIdx].fields || [])];
        fields.push(toEditorField({
            id: `field_${fields.length + 1}`,
            label: `Field ${fields.length + 1}`,
            kind: "prose",
        }));
        updateSection(secIdx, { fields });
    };

    const updateGroupField = (secIdx: number, fIdx: number, patch: Partial<EditorFormatField>) => {
        const fields = [...(sections[secIdx].fields || [])];
        fields[fIdx] = { ...fields[fIdx], ...patch };
        updateSection(secIdx, { fields });
    };

    const removeGroupField = (secIdx: number, fIdx: number) => {
        const fields = (sections[secIdx].fields || []).filter((_, i) => i !== fIdx);
        updateSection(secIdx, { fields });
    };

    const addCustomAttr = () => {
        setCustomAttributes((prev) => [
            ...prev,
            toEditorColumn({ id: `attr_${prev.length + 1}`, label: `Custom Attribute ${prev.length + 1}`, type: "text" }),
        ]);
    };

    const updateCustomAttr = (idx: number, patch: Partial<EditorTableColumn>) => {
        setCustomAttributes((prev) => prev.map((a, i) => (i === idx ? { ...a, ...patch } : a)));
    };

    const removeCustomAttr = (idx: number) => {
        setCustomAttributes((prev) => prev.filter((_, i) => i !== idx));
    };

    const handleSaveTemplate = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setStatusMessage(null);
        if (!name.trim()) {
            setError("Template name is required.");
            return;
        }
        setSaving(true);
        try {
            const res = await authFetch(TEMPLATE_ENDPOINTS.list(), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: name.trim(),
                    description: description.trim() || undefined,
                    category,
                    scope,
                    organizationId: scope === "ORGANIZATION" ? organizationId : undefined,
                    teamId: scope === "TEAM" ? teamId : undefined,
                    isDefault,
                    formatSpecJson: formatSpecPreview,
                    exportProfileJson: {
                        ...exportProfile,
                        defaultIdPrefix: formatSpecPreview.idPrefix,
                    },
                }),
            });
            const data = await readApiJson<{ template: DocumentTemplateRecord }>(res);
            setStatusMessage(`Saved template "${data.template.name}" (v${data.template.version}).`);
            onCreated?.(data.template);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to save template.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <form onSubmit={handleSaveTemplate} className="space-y-6">
            {/* Upload existing company template compiler */}
            <div className="org-card p-5 space-y-3 bg-[var(--org-surface-muted)]">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h2 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-[var(--org-accent)]" />
                            Compile From Existing Company Template
                        </h2>
                        <p className="text-xs text-[var(--org-ink-muted)] mt-0.5">
                            Upload an `.xlsx`, `.csv`, `.tsv`, `.docx`, `.pdf`, `.md`, or `.reqif` file to auto-extract sheets, columns, dropdown enums, and outline sections into FormatSpecV2.
                        </p>
                    </div>
                    <div>
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept=".xlsx,.csv,.tsv,.docx,.pdf,.md,.txt,.reqif,.xml"
                            className="hidden"
                            onChange={handleUploadCompile}
                            aria-label="Upload company template file"
                        />
                        <button
                            type="button"
                            disabled={compiling}
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-xs font-semibold border border-[var(--org-border)] bg-[var(--org-surface)] hover:border-[var(--org-accent)] disabled:opacity-50"
                        >
                            {compiling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileUp className="w-3.5 h-3.5" />}
                            {compiling ? "Compiling..." : "Upload & Infer Structure"}
                        </button>
                    </div>
                </div>
                {warnings.length > 0 && (
                    <ul className="text-[11px] text-amber-700 list-disc pl-4 space-y-0.5">
                        {warnings.map((w, i) => <li key={i}>{w}</li>)}
                    </ul>
                )}
            </div>

            {error && (
                <div className="p-3 rounded border border-red-300 bg-red-50 text-xs text-red-700">{error}</div>
            )}
            {statusMessage && (
                <div className="p-3 rounded border border-emerald-300 bg-emerald-50 text-xs text-emerald-800">{statusMessage}</div>
            )}

            {/* Template Identity */}
            <div className="org-card p-5 space-y-4">
                <h2 className="text-xs font-semibold uppercase tracking-wide">1. Document Identity &amp; Governance</h2>
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <label className="md:col-span-2 block space-y-1">
                        <span className="text-xs font-medium">Template Name</span>
                        <input
                            type="text"
                            required
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                        />
                    </label>
                    <label className="block space-y-1">
                        <span className="text-xs font-medium">Document Category</span>
                        <select
                            value={category}
                            onChange={(e) => {
                                const nextCat = e.target.value as DocumentCategory;
                                setCategory(nextCat);
                                if (nextCat !== "CUSTOM" && idPrefix === category) {
                                    setIdPrefix(nextCat);
                                }
                            }}
                            className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                        >
                            {DOCUMENT_CATEGORIES.map((c) => (
                                <option key={c} value={c}>{c}</option>
                            ))}
                        </select>
                    </label>
                    <label className="block space-y-1">
                        <span className="text-xs font-medium">ID Prefix</span>
                        <input
                            type="text"
                            maxLength={16}
                            value={idPrefix}
                            onChange={(e) => setIdPrefix(e.target.value.toUpperCase())}
                            placeholder="URS"
                            className="w-full px-3 py-2 text-xs font-mono rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                        />
                    </label>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
                    <label className="md:col-span-2 block space-y-1">
                        <span className="text-xs font-medium">Description</span>
                        <input
                            type="text"
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                        />
                    </label>
                    <div className="flex items-center justify-between gap-3">
                        <label className="block space-y-1 flex-1">
                            <span className="text-xs font-medium">Depth Tier</span>
                            <select
                                value={tier}
                                onChange={(e) => setTier(e.target.value as "light" | "detailed")}
                                className="w-full px-3 py-2 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                            >
                                <option value="detailed">Detailed</option>
                                <option value="light">Light</option>
                            </select>
                        </label>
                        <label className="flex items-center gap-2 text-xs font-medium pb-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={isDefault}
                                onChange={(e) => setIsDefault(e.target.checked)}
                            />
                            Default for {category}
                        </label>
                    </div>
                </div>
            </div>

            {/* Sections Composer */}
            <div className="org-card p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wide">
                        2. Document Sections ({sections.length})
                    </h2>
                    <div className="flex flex-wrap gap-1.5">
                        <button
                            type="button"
                            onClick={() => addSection("prose")}
                            className="px-2.5 py-1 rounded text-[11px] font-medium border border-[var(--org-border)] hover:border-[var(--org-accent)]"
                        >
                            + Prose Section
                        </button>
                        <button
                            type="button"
                            onClick={() => addSection("requirement-group")}
                            className="px-2.5 py-1 rounded text-[11px] font-medium border border-[var(--org-border)] hover:border-[var(--org-accent)]"
                        >
                            + Requirements Section
                        </button>
                        <button
                            type="button"
                            onClick={() => addSection("table")}
                            className="px-2.5 py-1 rounded text-[11px] font-medium border border-[var(--org-border)] hover:border-[var(--org-accent)]"
                        >
                            + Custom Table
                        </button>
                        <button
                            type="button"
                            onClick={() => addSection("traceability-matrix")}
                            className="px-2.5 py-1 rounded text-[11px] font-medium border border-[var(--org-border)] hover:border-[var(--org-accent)]"
                        >
                            + RTM Sheet
                        </button>
                    </div>
                </div>

                <div className="space-y-3">
                    {sections.map((sec, idx) => (
                        <div key={sec._key} className="p-4 rounded border border-[var(--org-border)] bg-[var(--org-surface)] space-y-3">
                            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
                                <div className="md:col-span-1 text-xs font-mono font-semibold text-[var(--org-ink-muted)]">
                                    §{idx + 1}
                                </div>
                                <input
                                    type="text"
                                    value={sec.title}
                                    onChange={(e) => {
                                        const nextTitle = e.target.value;
                                        updateSection(idx, {
                                            title: nextTitle,
                                            id: toSlugId(nextTitle, sec.id),
                                        });
                                    }}
                                    aria-label={`Section ${idx + 1} title`}
                                    placeholder="Section Title"
                                    className="md:col-span-4 px-2.5 py-1.5 text-xs rounded border border-[var(--org-border)]"
                                />
                                <input
                                    type="text"
                                    value={sec.id}
                                    onChange={(e) => updateSection(idx, { id: e.target.value })}
                                    aria-label={`Section ${idx + 1} key`}
                                    placeholder="sectionKey"
                                    className="md:col-span-2 px-2.5 py-1.5 text-xs font-mono rounded border border-[var(--org-border)]"
                                />
                                <select
                                    value={sec.kind}
                                    onChange={(e) => {
                                        const nextKind = e.target.value as SectionKind;
                                        updateSection(idx, {
                                            kind: nextKind,
                                            ...(nextKind === "table" && !sec.columns?.length
                                                ? {
                                                    columns: [
                                                        toEditorColumn({ id: "reqId", label: "ID", type: "text", required: true }),
                                                        toEditorColumn({ id: "description", label: "Description", type: "text" }),
                                                    ],
                                                }
                                                : {}),
                                            ...(nextKind === "group" && !sec.fields?.length
                                                ? { fields: [toEditorField({ id: "summary", label: "Summary", kind: "prose" })] }
                                                : {}),
                                        });
                                    }}
                                    aria-label={`Section ${idx + 1} kind`}
                                    className="md:col-span-3 px-2.5 py-1.5 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                                >
                                    {SECTION_KINDS.map((k) => (
                                        <option key={k.value} value={k.value}>{k.label}</option>
                                    ))}
                                </select>
                                <div className="md:col-span-2 flex items-center justify-end gap-1">
                                    <button
                                        type="button"
                                        onClick={() => moveSection(idx, -1)}
                                        disabled={idx === 0}
                                        className="p-1.5 rounded border border-[var(--org-border)] disabled:opacity-40"
                                        title="Move up"
                                    >
                                        <ArrowUp className="w-3 h-3" />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => moveSection(idx, 1)}
                                        disabled={idx === sections.length - 1}
                                        className="p-1.5 rounded border border-[var(--org-border)] disabled:opacity-40"
                                        title="Move down"
                                    >
                                        <ArrowDown className="w-3 h-3" />
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => removeSection(idx)}
                                        disabled={sections.length <= 1}
                                        className="p-1.5 rounded border border-[var(--org-border)] text-red-600 disabled:opacity-40"
                                        title="Remove section"
                                    >
                                        <Trash2 className="w-3 h-3" />
                                    </button>
                                </div>
                            </div>

                            {sec.kind === "table" && (
                                <div className="pl-4 border-l-2 border-[var(--org-accent)] space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span className="text-[11px] font-semibold text-[var(--org-ink-muted)] uppercase">Table Columns</span>
                                        <button
                                            type="button"
                                            onClick={() => addTableColumn(idx)}
                                            className="text-[11px] font-medium text-[var(--org-accent)] hover:underline"
                                        >
                                            + Add Column
                                        </button>
                                    </div>
                                    {(sec.columns || []).map((col, cIdx) => (
                                        <div key={col._key} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                                            <input
                                                type="text"
                                                value={col.label}
                                                onChange={(e) => updateTableColumn(idx, cIdx, { label: e.target.value, id: toSlugId(e.target.value, col.id) })}
                                                placeholder="Column Label"
                                                className="md:col-span-4 px-2 py-1 text-xs rounded border border-[var(--org-border)]"
                                            />
                                            <select
                                                value={col.type}
                                                onChange={(e) => updateTableColumn(idx, cIdx, { type: e.target.value as TableColumnType, _enumText: undefined })}
                                                className="md:col-span-3 px-2 py-1 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                                            >
                                                {COLUMN_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                                            </select>
                                            {col.type === "enum" ? (
                                                <input
                                                    type="text"
                                                    value={col._enumText ?? (col.enumValues || []).join(", ")}
                                                    onChange={(e) =>
                                                        updateTableColumn(idx, cIdx, {
                                                            _enumText: e.target.value,
                                                        })
                                                    }
                                                    onBlur={(e) =>
                                                        updateTableColumn(idx, cIdx, {
                                                            enumValues: parseEnumValues(e.target.value),
                                                            _enumText: undefined,
                                                        })
                                                    }
                                                    placeholder="Comma-separated enum values"
                                                    className="md:col-span-4 px-2 py-1 text-xs rounded border border-[var(--org-border)]"
                                                />
                                            ) : (
                                                <span className="md:col-span-4 text-[11px] font-mono text-[var(--org-ink-muted)] px-2">{col.id}</span>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => removeTableColumn(idx, cIdx)}
                                                className="md:col-span-1 text-red-600 text-xs justify-self-end"
                                                title="Remove column"
                                            >
                                                <Trash2 className="w-3 h-3" />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {sec.kind === "group" && (
                                <div className="pl-4 border-l-2 border-[var(--org-border)] space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span className="text-[11px] font-semibold text-[var(--org-ink-muted)] uppercase">Group Subfields</span>
                                        <button
                                            type="button"
                                            onClick={() => addGroupField(idx)}
                                            className="text-[11px] font-medium text-[var(--org-accent)] hover:underline"
                                        >
                                            + Add Field
                                        </button>
                                    </div>
                                    {(sec.fields || []).map((field, fIdx) => (
                                        <div key={field._key} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                                            <input
                                                type="text"
                                                value={field.label}
                                                onChange={(e) => updateGroupField(idx, fIdx, { label: e.target.value, id: toSlugId(e.target.value, field.id) })}
                                                placeholder="Field Label"
                                                className="md:col-span-5 px-2 py-1 text-xs rounded border border-[var(--org-border)]"
                                            />
                                            <select
                                                value={field.kind}
                                                onChange={(e) => updateGroupField(idx, fIdx, { kind: e.target.value as FormatField["kind"] })}
                                                className="md:col-span-4 px-2 py-1 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                                            >
                                                <option value="prose">Prose</option>
                                                <option value="list">Bullet List</option>
                                                <option value="shell-list">Requirement Shells</option>
                                            </select>
                                            <span className="md:col-span-2 text-[11px] font-mono text-[var(--org-ink-muted)]">{field.id}</span>
                                            <button
                                                type="button"
                                                onClick={() => removeGroupField(idx, fIdx)}
                                                className="md:col-span-1 text-red-600 text-xs justify-self-end"
                                                title="Remove field"
                                            >
                                                <Trash2 className="w-3 h-3" />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            </div>

            {/* Custom Attributes */}
            <div className="org-card p-5 space-y-3">
                <div className="flex items-center justify-between">
                    <div>
                        <h2 className="text-xs font-semibold uppercase tracking-wide">
                            3. Custom Requirement Attributes ({customAttributes.length})
                        </h2>
                        <p className="text-[11px] text-[var(--org-ink-muted)]">
                            Attached as spreadsheet columns and Excel data-validation dropdowns on every requirement row.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={addCustomAttr}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium border border-[var(--org-border)] hover:border-[var(--org-accent)]"
                    >
                        <Plus className="w-3 h-3" /> Add Attribute
                    </button>
                </div>

                {customAttributes.map((attr, idx) => (
                    <div key={attr._key} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                        <input
                            type="text"
                            value={attr.label}
                            onChange={(e) => updateCustomAttr(idx, { label: e.target.value, id: toSlugId(e.target.value, attr.id) })}
                            placeholder="Attribute Label"
                            className="md:col-span-4 px-2.5 py-1.5 text-xs rounded border border-[var(--org-border)]"
                        />
                        <select
                            value={attr.type}
                            onChange={(e) => updateCustomAttr(idx, { type: e.target.value as TableColumnType, _enumText: undefined })}
                            className="md:col-span-3 px-2.5 py-1.5 text-xs rounded border border-[var(--org-border)] bg-[var(--org-surface)]"
                        >
                            {COLUMN_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                        {attr.type === "enum" ? (
                            <input
                                type="text"
                                value={attr._enumText ?? (attr.enumValues || []).join(", ")}
                                onChange={(e) =>
                                    updateCustomAttr(idx, {
                                        _enumText: e.target.value,
                                    })
                                }
                                onBlur={(e) =>
                                    updateCustomAttr(idx, {
                                        enumValues: parseEnumValues(e.target.value),
                                        _enumText: undefined,
                                    })
                                }
                                placeholder="Enum options (comma-separated)"
                                className="md:col-span-4 px-2.5 py-1.5 text-xs rounded border border-[var(--org-border)]"
                            />
                        ) : (
                            <span className="md:col-span-4 text-[11px] font-mono text-[var(--org-ink-muted)] px-2">{attr.id}</span>
                        )}
                        <button
                            type="button"
                            onClick={() => removeCustomAttr(idx)}
                            className="md:col-span-1 text-red-600 justify-self-end"
                            title="Remove attribute"
                        >
                            <Trash2 className="w-3.5 h-3.5" />
                        </button>
                    </div>
                ))}
            </div>

            {/* Footer Actions & JSON Preview */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                    type="button"
                    onClick={() => setShowJsonPreview((p) => !p)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded text-xs font-medium border border-[var(--org-border)]"
                >
                    <Code2 className="w-3.5 h-3.5" />
                    {showJsonPreview ? "Hide FormatSpecV2 JSON" : "Inspect FormatSpecV2 JSON"}
                </button>
                <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded text-xs font-semibold bg-[var(--org-accent)] text-white disabled:opacity-50"
                >
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    {saving ? "Saving Template..." : "Publish Organization Template"}
                </button>
            </div>

            {showJsonPreview && (
                <pre className="p-4 rounded border border-[var(--org-border)] bg-[var(--org-surface-muted)] text-[11px] font-mono overflow-x-auto max-h-96">
                    {JSON.stringify(formatSpecPreview, null, 2)}
                </pre>
            )}
        </form>
    );
}
