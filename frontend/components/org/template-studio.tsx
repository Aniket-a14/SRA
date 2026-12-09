"use client";

import React, { useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Code2, FileUp, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { Field, NativeSelect, Notice, primaryActionClass, secondaryActionClass, Section } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getFormatSpec, listFormatSpecs } from "@/lib/formats";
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
    { value: "requirement-group", label: "Requirements List (ISO 29148 / Shells)" },
    { value: "feature-list", label: "System Features & Functional Specs" },
    { value: "table", label: "Tabular Grid / Test Script Sheet" },
    { value: "traceability-matrix", label: "Traceability Matrix (RTM)" },
    { value: "user-stories", label: "User Stories" },
    { value: "user-classes", label: "User Classes & Roles" },
    { value: "stakeholders", label: "Stakeholder Register" },
    { value: "personas", label: "User Personas" },
    { value: "issues", label: "Risks & Open Issues" },
    { value: "list", label: "Bullet List" },
    { value: "glossary", label: "Glossary" },
    { value: "diagrams", label: "Architecture Diagrams" },
];

const REQUIREMENT_MODELS: Array<{ value: "iso-29148" | "volere-shell" | "story" | "ieee"; label: string }> = [
    { value: "iso-29148", label: "ISO 29148 (Description, Rationale, Verification, Source)" },
    { value: "volere-shell", label: "Volere Snow-Card (Description, Rationale, Fit Criterion)" },
    { value: "story", label: "Agile Stories (Role / Action / Benefit / Acceptance)" },
    { value: "ieee", label: "IEEE Plain Requirement Statements" },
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
    initialFormatId?: string | null;
    initialCategory?: string | null;
    onCreated?: (template: DocumentTemplateRecord) => void;
}

export function TemplateStudio({
    organizationId = null,
    teamId = null,
    scope = "ORGANIZATION",
    initialFormatId = null,
    initialCategory = null,
    onCreated,
}: TemplateStudioProps) {
    const authFetch = useAuthFetch();
    const fileInputRef = useRef<HTMLInputElement>(null);

    const starterSpec = useMemo(() => {
        if (!initialFormatId) return null;
        const known = listFormatSpecs(true).some((f) => f.id === initialFormatId);
        return known ? getFormatSpec(initialFormatId) : null;
    }, [initialFormatId]);

    const starterCategory: DocumentCategory = useMemo(() => {
        const requested = initialCategory as DocumentCategory | undefined;
        if (requested && DOCUMENT_CATEGORIES.includes(requested)) return requested;
        const candidate = starterSpec?.category as DocumentCategory | undefined;
        return candidate && DOCUMENT_CATEGORIES.includes(candidate) ? candidate : (starterSpec ? "SRS" : "URS");
    }, [initialCategory, starterSpec]);

    const [name, setName] = useState(() => (starterSpec ? `${starterSpec.name} (Company)` : "Company GAMP 5 URS"));
    const [category, setCategory] = useState<DocumentCategory>(() => starterCategory);
    const [idPrefix, setIdPrefix] = useState(() => starterSpec?.idPrefix || (starterSpec ? starterCategory : "URS"));
    const [description, setDescription] = useState(() =>
        starterSpec?.description || "Organization-standard requirements specification format."
    );
    const [tier, setTier] = useState<"light" | "detailed">(() => starterSpec?.tier || "detailed");
    const [requirementModel, setRequirementModel] = useState<"iso-29148" | "volere-shell" | "story" | "ieee">(
        () => starterSpec?.requirementModel || "iso-29148"
    );
    const [isDefault, setIsDefault] = useState(false);

    const [sections, setSections] = useState<EditorFormatSection[]>(() =>
        starterSpec && Array.isArray(starterSpec.sections) && starterSpec.sections.length > 0
            ? starterSpec.sections.map(toEditorSection)
            : [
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
        starterSpec
            ? (starterSpec.customAttributes || []).map(toEditorColumn)
            : [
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
            requirementModel,
            ...(cleanCustomAttributes.length > 0 ? { customAttributes: cleanCustomAttributes } : {}),
            sections: sections.map(serializeSection),
        };
    }, [name, description, category, idPrefix, tier, requirementModel, customAttributes, sections]);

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
        <form onSubmit={handleSaveTemplate} className="space-y-8">
            <Section label="Start from a file you already use">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <p className="max-w-2xl text-sm text-muted-foreground">
                        Upload an .xlsx, .csv, .tsv, .docx, .pdf, .md or .reqif file. Its sheets, columns, dropdown values and headings fill in the form below.
                    </p>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept=".xlsx,.csv,.tsv,.docx,.pdf,.md,.txt,.reqif,.xml"
                        className="hidden"
                        onChange={handleUploadCompile}
                        aria-label="Upload company template file"
                    />
                    <Button
                        type="button"
                        variant="outline"
                        className={secondaryActionClass}
                        disabled={compiling}
                        onClick={() => fileInputRef.current?.click()}
                    >
                        {compiling ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
                        {compiling ? "Reading file..." : "Upload a file"}
                    </Button>
                </div>
                {warnings.length > 0 && (
                    <Notice tone="warning" className="mt-4">
                        <ul className="list-disc space-y-0.5 pl-4">
                            {warnings.map((w, i) => <li key={i}>{w}</li>)}
                        </ul>
                    </Notice>
                )}
            </Section>

            {error && <Notice role="alert">{error}</Notice>}
            {statusMessage && <Notice tone="success">{statusMessage}</Notice>}

            <Section label="1. Details" bodyClassName="space-y-4 p-5">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                    <Field label="Template name" className="md:col-span-2">
                        <Input type="text" required value={name} onChange={(e) => setName(e.target.value)} />
                    </Field>
                    <Field label="Document Category">
                        <NativeSelect
                            value={category}
                            onChange={(e) => {
                                const nextCat = e.target.value as DocumentCategory;
                                setCategory(nextCat);
                                if (nextCat !== "CUSTOM" && idPrefix === category) {
                                    setIdPrefix(nextCat);
                                }
                            }}
                        >
                            {DOCUMENT_CATEGORIES.map((c) => (
                                <option key={c} value={c}>{c}</option>
                            ))}
                        </NativeSelect>
                    </Field>
                    <Field label="ID prefix">
                        <Input
                            type="text"
                            maxLength={16}
                            value={idPrefix}
                            onChange={(e) => setIdPrefix(e.target.value.toUpperCase())}
                            placeholder="URS"
                            className="font-mono"
                        />
                    </Field>
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-6">
                    <Field label="Description" className="md:col-span-3">
                        <Input type="text" value={description} onChange={(e) => setDescription(e.target.value)} />
                    </Field>
                    <Field label="Depth" className="md:col-span-1">
                        <NativeSelect value={tier} onChange={(e) => setTier(e.target.value as "light" | "detailed")}>
                            <option value="detailed">Detailed</option>
                            <option value="light">Light</option>
                        </NativeSelect>
                    </Field>
                    <Field label="Requirement model" className="md:col-span-2">
                        <NativeSelect
                            aria-label="Requirement model"
                            value={requirementModel}
                            onChange={(e) => setRequirementModel(e.target.value as "iso-29148" | "volere-shell" | "story" | "ieee")}
                        >
                            {REQUIREMENT_MODELS.map((m) => (
                                <option key={m.value} value={m.value}>{m.label}</option>
                            ))}
                        </NativeSelect>
                    </Field>
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                        type="checkbox"
                        className="h-4 w-4 accent-foreground"
                        checked={isDefault}
                        onChange={(e) => setIsDefault(e.target.checked)}
                    />
                    Use as the default {category} template
                </label>
            </Section>

            <Section label={`2. Sections (${sections.length})`} bodyClassName="">
                <div className="divide-y divide-border">
                    {sections.map((sec, idx) => (
                        <div key={sec._key} className="space-y-3 px-5 py-4">
                            <div className="grid grid-cols-1 items-center gap-2 md:grid-cols-[2rem_minmax(0,4fr)_minmax(0,3fr)_minmax(0,3fr)_auto]">
                                <div className="font-mono text-xs text-muted-foreground">§{idx + 1}</div>
                                <Input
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
                                    placeholder="Section title"
                                />
                                <Input
                                    type="text"
                                    value={sec.id}
                                    onChange={(e) => updateSection(idx, { id: e.target.value })}
                                    aria-label={`Section ${idx + 1} key`}
                                    placeholder="sectionKey"
                                    className="font-mono text-xs"
                                />
                                <NativeSelect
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
                                >
                                    {SECTION_KINDS.map((k) => (
                                        <option key={k.value} value={k.value}>{k.label}</option>
                                    ))}
                                </NativeSelect>
                                <div className="flex items-center justify-end">
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => moveSection(idx, -1)}
                                        disabled={idx === 0}
                                        title="Move up"
                                        aria-label={`Move section ${idx + 1} up`}
                                    >
                                        <ArrowUp className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => moveSection(idx, 1)}
                                        disabled={idx === sections.length - 1}
                                        title="Move down"
                                        aria-label={`Move section ${idx + 1} down`}
                                    >
                                        <ArrowDown className="h-3.5 w-3.5" />
                                    </Button>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        onClick={() => removeSection(idx)}
                                        disabled={sections.length <= 1}
                                        className="text-muted-foreground hover:text-destructive"
                                        title="Remove section"
                                        aria-label={`Remove section ${idx + 1}`}
                                    >
                                        <Trash2 className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                            </div>

                            {sec.kind === "table" && (
                                <div className="space-y-2 border-l-2 border-border pl-4">
                                    <div className="flex items-center justify-between">
                                        <span className="font-mono text-xs uppercase tracking-wide text-muted-foreground">Columns</span>
                                        <Button type="button" variant="ghost" size="sm" onClick={() => addTableColumn(idx)}>
                                            <Plus className="h-3.5 w-3.5" /> Add column
                                        </Button>
                                    </div>
                                    {(sec.columns || []).map((col, cIdx) => (
                                        <div key={col._key} className="grid grid-cols-1 items-center gap-2 md:grid-cols-12">
                                            <Input
                                                type="text"
                                                value={col.label}
                                                onChange={(e) => updateTableColumn(idx, cIdx, { label: e.target.value, id: toSlugId(e.target.value, col.id) })}
                                                aria-label={`Section ${idx + 1} column ${cIdx + 1} label`}
                                                placeholder="Column label"
                                                className="md:col-span-4"
                                            />
                                            <NativeSelect
                                                value={col.type}
                                                onChange={(e) => updateTableColumn(idx, cIdx, { type: e.target.value as TableColumnType, _enumText: undefined })}
                                                aria-label={`Section ${idx + 1} column ${cIdx + 1} type`}
                                                className="md:col-span-3"
                                            >
                                                {COLUMN_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                                            </NativeSelect>
                                            {col.type === "enum" ? (
                                                <Input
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
                                                    aria-label={`Section ${idx + 1} column ${cIdx + 1} options`}
                                                    placeholder="Options, separated by commas"
                                                    className="md:col-span-4"
                                                />
                                            ) : (
                                                <span className="truncate px-2 font-mono text-xs text-muted-foreground md:col-span-4">{col.id}</span>
                                            )}
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon"
                                                onClick={() => removeTableColumn(idx, cIdx)}
                                                className="justify-self-end text-muted-foreground hover:text-destructive md:col-span-1"
                                                title="Remove column"
                                                aria-label={`Remove column ${cIdx + 1} from section ${idx + 1}`}
                                            >
                                                <Trash2 className="h-3.5 w-3.5" />
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            )}

                            {sec.kind === "traceability-matrix" && (
                                <div className="grid grid-cols-1 gap-3 border-l-2 border-border pl-4 md:grid-cols-2">
                                    <Field label="Source section ID (optional)">
                                        <Input
                                            type="text"
                                            value={sec.sourceSection || ""}
                                            onChange={(e) => updateSection(idx, { sourceSection: e.target.value })}
                                            placeholder="e.g. userNeeds"
                                            className="font-mono text-xs"
                                        />
                                    </Field>
                                    <Field label="Target section ID (optional)">
                                        <Input
                                            type="text"
                                            value={sec.targetSection || ""}
                                            onChange={(e) => updateSection(idx, { targetSection: e.target.value })}
                                            placeholder="e.g. testScripts"
                                            className="font-mono text-xs"
                                        />
                                    </Field>
                                </div>
                            )}

                            {sec.kind === "group" && (
                                <div className="space-y-2 border-l-2 border-border pl-4">
                                    <div className="flex items-center justify-between">
                                        <span className="font-mono text-xs uppercase tracking-wide text-muted-foreground">Fields</span>
                                        <Button type="button" variant="ghost" size="sm" onClick={() => addGroupField(idx)}>
                                            <Plus className="h-3.5 w-3.5" /> Add field
                                        </Button>
                                    </div>
                                    {(sec.fields || []).map((field, fIdx) => (
                                        <div key={field._key} className="grid grid-cols-1 items-center gap-2 md:grid-cols-12">
                                            <Input
                                                type="text"
                                                value={field.label}
                                                onChange={(e) => updateGroupField(idx, fIdx, { label: e.target.value, id: toSlugId(e.target.value, field.id) })}
                                                aria-label={`Section ${idx + 1} field ${fIdx + 1} label`}
                                                placeholder="Field label"
                                                className="md:col-span-5"
                                            />
                                            <NativeSelect
                                                value={field.kind}
                                                onChange={(e) => updateGroupField(idx, fIdx, { kind: e.target.value as FormatField["kind"] })}
                                                aria-label={`Section ${idx + 1} field ${fIdx + 1} kind`}
                                                className="md:col-span-4"
                                            >
                                                <option value="prose">Prose</option>
                                                <option value="list">Bullet List</option>
                                                <option value="shell-list">Requirement Shells</option>
                                            </NativeSelect>
                                            <span className="truncate font-mono text-xs text-muted-foreground md:col-span-2">{field.id}</span>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon"
                                                onClick={() => removeGroupField(idx, fIdx)}
                                                className="justify-self-end text-muted-foreground hover:text-destructive md:col-span-1"
                                                title="Remove field"
                                                aria-label={`Remove field ${fIdx + 1} from section ${idx + 1}`}
                                            >
                                                <Trash2 className="h-3.5 w-3.5" />
                                            </Button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
                <div className="flex flex-wrap gap-2 border-t border-border px-5 py-3">
                    <Button type="button" variant="outline" size="sm" onClick={() => addSection("prose")}>+ Prose Section</Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => addSection("requirement-group")}>+ Requirements Section</Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => addSection("table")}>+ Custom Table</Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => addSection("traceability-matrix")}>+ RTM Sheet</Button>
                </div>
            </Section>

            <Section
                label={`3. Requirement attributes (${customAttributes.length})`}
                action={
                    <Button type="button" variant="ghost" size="sm" onClick={addCustomAttr}>
                        <Plus className="h-3.5 w-3.5" /> Add attribute
                    </Button>
                }
                bodyClassName="space-y-2 p-5"
            >
                <p className="text-xs text-muted-foreground">
                    Extra columns on every requirement row. Lists become dropdowns in the Excel export.
                </p>
                {customAttributes.map((attr, idx) => (
                    <div key={attr._key} className="grid grid-cols-1 items-center gap-2 md:grid-cols-12">
                        <Input
                            type="text"
                            value={attr.label}
                            onChange={(e) => updateCustomAttr(idx, { label: e.target.value, id: toSlugId(e.target.value, attr.id) })}
                            aria-label={`Attribute ${idx + 1} label`}
                            placeholder="Attribute label"
                            className="md:col-span-4"
                        />
                        <NativeSelect
                            value={attr.type}
                            onChange={(e) => updateCustomAttr(idx, { type: e.target.value as TableColumnType, _enumText: undefined })}
                            aria-label={`Attribute ${idx + 1} type`}
                            className="md:col-span-3"
                        >
                            {COLUMN_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                        </NativeSelect>
                        {attr.type === "enum" ? (
                            <Input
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
                                aria-label={`Attribute ${idx + 1} options`}
                                placeholder="Options, separated by commas"
                                className="md:col-span-4"
                            />
                        ) : (
                            <span className="truncate px-2 font-mono text-xs text-muted-foreground md:col-span-4">{attr.id}</span>
                        )}
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => removeCustomAttr(idx)}
                            className="justify-self-end text-muted-foreground hover:text-destructive md:col-span-1"
                            title="Remove attribute"
                            aria-label={`Remove attribute ${idx + 1}`}
                        >
                            <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                    </div>
                ))}
            </Section>

            <div className="flex flex-wrap items-center justify-between gap-3">
                <Button type="button" variant="ghost" size="sm" onClick={() => setShowJsonPreview((p) => !p)}>
                    <Code2 className="h-3.5 w-3.5" />
                    {showJsonPreview ? "Hide raw definition" : "Show raw definition"}
                </Button>
                <Button type="submit" disabled={saving} className={primaryActionClass}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    {saving ? "Saving template..." : "Publish Organization Template"}
                </Button>
            </div>

            {showJsonPreview && (
                <pre className="max-h-96 overflow-auto rounded-2xl border border-border bg-muted/40 p-4 font-mono text-xs">
                    {JSON.stringify(formatSpecPreview, null, 2)}
                </pre>
            )}
        </form>
    );
}
