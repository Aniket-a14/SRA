"use client"

import { memo, Fragment, useEffect, useState } from "react"
import dynamic from "next/dynamic"
import { userStoryParts } from "@/lib/contracts/requirements"
import * as Y from "yjs"
import { Plus, Trash2, Pencil, Check, Wrench, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { ErrorBoundary } from "@/components/error-boundary"
import { CollabInput, CollabTextarea } from "@/components/collab/collab-text-field"
import { COLLAB_LOCAL_ORIGIN, type CollabCursorSelection } from "@/lib/collab/use-collab-document"
import { useAuthFetch } from "@/lib/hooks"
import { resolveDefaultProviderSettings } from "@/lib/default-provider"
import { extractErrorMessage } from "@/lib/api-response"
import {
    MERMAID_DIAGRAM_CATALOG,
    detectMermaidType,
    getDiagramStarterTemplate,
} from "@/lib/mermaid-theme"
import type { CollabPeer } from "@/lib/collab/collab-api"
import {
    addCollectionRecord,
    applyTextDiffToYText,
    deleteCollectionRecord,
    sortCollectionEntries,
} from "@/lib/contracts/collab"
import type { FormatSpec, FormatSection } from "@/lib/formats"
import type { RequirementShell } from "@/lib/formats/types"
import type { DFDInput } from "@/components/DFDViewer"

const MermaidRenderer = dynamic(() => import("@/components/mermaid-renderer").then(m => m.MermaidRenderer), {
    loading: () => <div className="h-[300px] w-full bg-muted/20 animate-pulse rounded-lg" />,
    ssr: false,
})

const DFDViewer = dynamic(() => import("@/components/DFDViewer"), {
    loading: () => <div className="h-[300px] w-full bg-muted/20 animate-pulse rounded-lg" />,
    ssr: false,
})

type AnyData = Record<string, unknown>

// ---- small render helpers -------------------------------------------------

const boldify = (text: string) =>
    text.split(/(\*\*.*?\*\*|`[^`]+`|\*[^*]+\*)/g).filter(Boolean).map((part, i) => {
        if (part.startsWith("**") && part.endsWith("**")) {
            return <strong key={i} className="font-semibold text-foreground">{part.slice(2, -2)}</strong>
        }
        if (part.startsWith("`") && part.endsWith("`")) {
            return <code key={i} className="font-mono text-[0.85em] rounded-sm bg-muted/70 px-1 py-0.5 text-foreground">{part.slice(1, -1)}</code>
        }
        if (part.startsWith("*") && part.endsWith("*")) {
            return <em key={i}>{part.slice(1, -1)}</em>
        }
        return <Fragment key={i}>{part}</Fragment>
    })

const Prose = ({ text }: { text?: unknown }) =>
    text && typeof text === "string"
        ? <p className="text-sm leading-relaxed text-foreground/90 whitespace-pre-line">{boldify(text)}</p>
        : <p className="text-sm italic text-muted-foreground">Not specified.</p>

const BulletList = ({ items }: { items?: unknown }) => {
    const list = Array.isArray(items) ? items : []
    if (list.length === 0) return <p className="text-sm italic text-muted-foreground">None specified.</p>
    return (
        <ul className="list-disc list-inside space-y-1.5 text-sm text-foreground/90">
            {list.map((it, i) => <li key={i}>{typeof it === "string" ? boldify(it) : JSON.stringify(it)}</li>)}
        </ul>
    )
}

const isShell = (r: unknown): r is RequirementShell => !!r && typeof r === "object" && "description" in (r as object)

const collectAttrDefs = (spec?: FormatSpec | null, section?: FormatSection | null) => {
    const defs = [...(spec?.customAttributes || []), ...(section?.customAttributes || [])]
    const seen = new Set<string>()
    return defs.filter((d) => {
        if (!d?.id || seen.has(d.id)) return false
        seen.add(d.id)
        return true
    })
}

const RequirementItems = ({
    items,
    prefix,
    customAttrDefs = [],
}: {
    items?: unknown
    prefix: string
    customAttrDefs?: Array<{ id: string; label: string }>
}) => {
    const list = Array.isArray(items) ? items : []
    if (list.length === 0) return <p className="text-sm italic text-muted-foreground">None specified.</p>
    return (
        <div className="space-y-2.5">
            {list.map((r, i) => {
                if (typeof r === "string") {
                    return (
                        <div key={i} className="requirement-card rounded-sm border border-border border-l-2 border-l-foreground/40 bg-card/40 px-3.5 py-2.5 text-sm text-foreground/90">
                            <span className="font-mono text-xs font-semibold text-foreground mr-2.5">{prefix}-{i + 1}</span>
                            {boldify(r)}
                        </div>
                    )
                }
                if (isShell(r)) {
                    const obj = r as Record<string, unknown>
                    const customObj = obj.customAttributes as Record<string, unknown> | undefined
                    const renderedAttrs = customAttrDefs
                        .map((def) => {
                            const rawVal = customObj?.[def.id] ?? obj[def.id]
                            if (rawVal === undefined || rawVal === null || rawVal === "") return null
                            const val = typeof rawVal === "boolean" ? (rawVal ? "Yes" : "No") : String(rawVal)
                            return val.trim() ? { id: def.id, label: def.label || def.id, value: val.trim() } : null
                        })
                        .filter((x): x is { id: string; label: string; value: string } => x !== null)

                    return (
                        <div key={i} className="requirement-card rounded-sm border border-border border-l-2 border-l-foreground/50 bg-card/40 p-3.5 text-sm space-y-1.5">
                            <p className="text-foreground/95 leading-relaxed">
                                <span className="font-mono text-xs font-semibold text-foreground mr-2.5">{r.id || `${prefix}-${i + 1}`}</span>
                                {boldify(r.description)}
                            </p>
                            {r.rationale && <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground/80">Rationale:</span> {boldify(r.rationale)}</p>}
                            {r.fitCriterion && <p className="text-xs text-muted-foreground"><span className="font-medium text-foreground/80">Fit criterion:</span> {boldify(r.fitCriterion)}</p>}
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-xs text-muted-foreground">
                                {r.verificationMethod && (
                                    <span>
                                        <span className="font-medium text-foreground/80">Verification:</span>{" "}
                                        <span className={r.verificationMethod === "TBD" ? "font-mono text-amber-700 dark:text-amber-400" : "font-mono"}>
                                            {r.verificationMethod}
                                        </span>
                                    </span>
                                )}
                                {r.source && <span><span className="font-medium text-foreground/80">Source:</span> {r.source}</span>}
                                {renderedAttrs.map((attr) => (
                                    <span key={attr.id} className="inline-flex items-center gap-1 rounded-sm border border-border/80 bg-muted/40 px-1.5 py-0.5 font-mono text-[11px]">
                                        <span className="text-muted-foreground">{attr.label}:</span>
                                        <span className="text-foreground">{attr.value}</span>
                                    </span>
                                ))}
                            </div>
                        </div>
                    )
                }
                return <p key={i} className="text-sm">{JSON.stringify(r)}</p>
            })}
        </div>
    )
}

const diagramCode = (d: unknown): string =>
    typeof d === "string" ? d : (d && typeof d === "object" && "code" in d ? String((d as { code?: string }).code || "") : "")

function UserClasses({ items }: { items?: unknown }) {
    const list = Array.isArray(items) ? items as AnyData[] : []
    if (list.length === 0) return <p className="text-sm italic text-muted-foreground">Not specified.</p>
    return (
        <div className="space-y-2">
            {list.map((u, i) => (
                <p key={i} className="text-sm"><span className="font-semibold">{String(u.userClass || "")}: </span>{String(u.characteristics || "")}</p>
            ))}
        </div>
    )
}

// ---- live Yjs editors for FormatResults ----------------------------------

function useYMapVersion(yMap?: Y.Map<unknown> | null) {
    const [, setTick] = useState(0)
    useEffect(() => {
        if (!yMap) return
        const onChange = () => setTick((n) => n + 1)
        yMap.observe(onChange)
        return () => yMap.unobserve(onChange)
    }, [yMap])
}

function getOrCreateYText(doc: Y.Doc, map: Y.Map<unknown>, key: string): Y.Text {
    const existing = map.get(key)
    if (existing instanceof Y.Text) return existing
    let created = new Y.Text(typeof existing === "string" ? existing : "")
    doc.transact(() => {
        const again = map.get(key)
        if (again instanceof Y.Text) {
            created = again
        } else {
            map.set(key, created)
        }
    })
    return created
}

function getOrCreateYMap(doc: Y.Doc, parent: Y.Map<unknown>, key: string): Y.Map<unknown> {
    const existing = parent.get(key)
    if (existing instanceof Y.Map) return existing
    let created = new Y.Map<unknown>()
    doc.transact(() => {
        const again = parent.get(key)
        if (again instanceof Y.Map) {
            created = again
        } else {
            parent.set(key, created)
        }
    })
    return created
}

function LiveStringListEditor({
    doc,
    collectionMap,
    label,
    sectionId,
    onFocusSection,
}: {
    doc: Y.Doc
    collectionMap: Y.Map<unknown>
    label: string
    sectionId: string
    onFocusSection?: (sectionId: string | null, editingLabel?: string | null, cursor?: CollabCursorSelection | null) => void
}) {
    useYMapVersion(collectionMap)
    const entries = sortCollectionEntries(collectionMap)

    return (
        <div className="space-y-2">
            {entries.map((entry, idx) => {
                const yText = entry.record.get("text") as Y.Text | undefined
                if (!(yText instanceof Y.Text)) return null
                return (
                    <div key={entry.id} className="flex items-start gap-2">
                        <span className="mt-2 font-mono text-xs text-muted-foreground w-6 shrink-0">{idx + 1}.</span>
                        <CollabTextarea
                            yText={yText}
                            rows={2}
                            className="flex-1 text-sm"
                            aria-label={`${label} item ${idx + 1}`}
                            onFocus={() => onFocusSection?.(sectionId, label)}
                        />
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:bg-destructive/10 shrink-0"
                            onClick={() => deleteCollectionRecord(doc, collectionMap, entry.id, COLLAB_LOCAL_ORIGIN)}
                            aria-label={`Delete ${label} item ${idx + 1}`}
                        >
                            <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                    </div>
                )
            })}
            <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full border-dashed text-xs"
                onClick={() => addCollectionRecord(doc, collectionMap, "string", "", COLLAB_LOCAL_ORIGIN)}
            >
                <Plus className="h-3.5 w-3.5 mr-1.5" /> Add {label} item
            </Button>
        </div>
    )
}

function LiveRequirementListEditor({
    doc,
    collectionMap,
    prefix,
    sectionId,
    onFocusSection,
}: {
    doc: Y.Doc
    collectionMap: Y.Map<unknown>
    prefix: string
    sectionId: string
    onFocusSection?: (sectionId: string | null, editingLabel?: string | null, cursor?: CollabCursorSelection | null) => void
}) {
    useYMapVersion(collectionMap)
    const entries = sortCollectionEntries(collectionMap)

    return (
        <div className="space-y-3">
            {entries.map((entry, idx) => {
                const shape = entry.record.get("shape")
                const desc = entry.record.get("description") as Y.Text | undefined
                if (shape === "string" && desc instanceof Y.Text) {
                    return (
                        <div key={entry.id} className="flex items-start gap-2">
                            <span className="mt-2 font-mono text-xs text-primary shrink-0">{prefix}-{idx + 1}</span>
                            <CollabTextarea
                                yText={desc}
                                rows={2}
                                className="flex-1 text-sm"
                                onFocus={() => onFocusSection?.(sectionId, `${prefix}-${idx + 1}`)}
                            />
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-destructive hover:bg-destructive/10 shrink-0"
                                onClick={() => deleteCollectionRecord(doc, collectionMap, entry.id, COLLAB_LOCAL_ORIGIN)}
                                aria-label={`Delete ${prefix}-${idx + 1}`}
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                        </div>
                    )
                }

                const reqId = getOrCreateYText(doc, entry.record, "reqId")
                const description = getOrCreateYText(doc, entry.record, "description")
                const rationale = getOrCreateYText(doc, entry.record, "rationale")
                const fitCriterion = getOrCreateYText(doc, entry.record, "fitCriterion")
                const verificationMethod = getOrCreateYText(doc, entry.record, "verificationMethod")

                return (
                    <div key={entry.id} className="rounded-lg border border-foreground/15 p-3 space-y-2 bg-card/40">
                        <div className="flex items-center gap-2">
                            <CollabInput
                                yText={reqId}
                                placeholder={`${prefix}-${idx + 1}`}
                                className="w-32 h-8 font-mono text-xs"
                                onFocus={() => onFocusSection?.(sectionId, `${prefix}-${idx + 1}`)}
                            />
                            <div className="flex-1" />
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-destructive hover:bg-destructive/10"
                                onClick={() => deleteCollectionRecord(doc, collectionMap, entry.id, COLLAB_LOCAL_ORIGIN)}
                                aria-label={`Delete requirement ${idx + 1}`}
                            >
                                <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                        </div>
                        <CollabTextarea
                            yText={description}
                            rows={2}
                            placeholder="Requirement description…"
                            className="text-sm"
                            onFocus={() => onFocusSection?.(sectionId, `${prefix}-${idx + 1}`)}
                        />
                        <div className="grid gap-2 sm:grid-cols-3">
                            <CollabInput
                                yText={rationale}
                                placeholder="Rationale"
                                className="h-8 text-xs"
                                onFocus={() => onFocusSection?.(sectionId, `${prefix}-${idx + 1}`)}
                            />
                            <CollabInput
                                yText={fitCriterion}
                                placeholder="Fit criterion"
                                className="h-8 text-xs"
                                onFocus={() => onFocusSection?.(sectionId, `${prefix}-${idx + 1}`)}
                            />
                            <CollabInput
                                yText={verificationMethod}
                                placeholder="Verification method"
                                className="h-8 text-xs"
                                onFocus={() => onFocusSection?.(sectionId, `${prefix}-${idx + 1}`)}
                            />
                        </div>
                    </div>
                )
            })}
            <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full border-dashed text-xs"
                onClick={() => addCollectionRecord(doc, collectionMap, "requirement", { description: "" }, COLLAB_LOCAL_ORIGIN)}
            >
                <Plus className="h-3.5 w-3.5 mr-1.5" /> Add requirement
            </Button>
        </div>
    )
}

function LiveStructuredRowsEditor({
    doc,
    collectionMap,
    kind,
    columns,
    sectionId,
    sectionTitle,
    onFocusSection,
}: {
    doc: Y.Doc
    collectionMap: Y.Map<unknown>
    kind: string
    columns?: Array<{ id: string; label: string; type?: string }>
    sectionId: string
    sectionTitle: string
    onFocusSection?: (sectionId: string | null, editingLabel?: string | null, cursor?: CollabCursorSelection | null) => void
}) {
    useYMapVersion(collectionMap)
    const entries = sortCollectionEntries(collectionMap)

    const fieldsByKind: Record<string, Array<{ key: string; label: string; kind: "text" | "textarea" | "list" }>> = {
        "user-classes": [
            { key: "userClass", label: "User class", kind: "text" },
            { key: "characteristics", label: "Characteristics", kind: "textarea" },
        ],
        stakeholders: [
            { key: "role", label: "Role", kind: "text" },
            { key: "interest", label: "Interest", kind: "textarea" },
        ],
        personas: [
            { key: "name", label: "Persona name", kind: "text" },
            { key: "description", label: "Description", kind: "textarea" },
            { key: "goals", label: "Goals", kind: "list" },
        ],
        "user-stories": [
            { key: "role", label: "As a (role)", kind: "text" },
            { key: "action", label: "I want (action)", kind: "text" },
            { key: "benefit", label: "So that (benefit)", kind: "text" },
            { key: "acceptanceCriteria", label: "Acceptance criteria", kind: "list" },
        ],
        issues: [
            { key: "issue", label: "Issue", kind: "text" },
            { key: "type", label: "Type", kind: "text" },
            { key: "impact", label: "Impact", kind: "textarea" },
        ],
        glossary: [
            { key: "term", label: "Term", kind: "text" },
            { key: "definition", label: "Definition", kind: "textarea" },
        ],
        "traceability-matrix": [
            { key: "sourceReqId", label: "Source ID", kind: "text" },
            { key: "targetReqId", label: "Target ID", kind: "text" },
            { key: "verificationId", label: "Verification ID", kind: "text" },
            { key: "coverageStatus", label: "Coverage Status", kind: "text" },
            { key: "notes", label: "Notes", kind: "textarea" },
        ],
    }

    const specs = kind === "table" && Array.isArray(columns) && columns.length > 0
        ? columns.map((c) => ({ key: c.id, label: c.label, kind: "text" as const }))
        : (fieldsByKind[kind] || [])

    return (
        <div className="space-y-3">
            {entries.map((entry, idx) => (
                <div key={entry.id} className="rounded-lg border border-foreground/15 p-3 space-y-2 bg-card/40">
                    <div className="flex items-center justify-between">
                        <span className="font-mono text-xs text-muted-foreground">#{idx + 1}</span>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-destructive hover:bg-destructive/10"
                            onClick={() => deleteCollectionRecord(doc, collectionMap, entry.id, COLLAB_LOCAL_ORIGIN)}
                            aria-label={`Delete ${sectionTitle} item ${idx + 1}`}
                        >
                            <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                    </div>
                    {specs.map((f) => {
                        if (f.kind === "list") {
                            const nested = getOrCreateYMap(doc, entry.record, f.key)
                            return (
                                <div key={f.key} className="pl-2 border-l border-border space-y-1">
                                    <p className="text-xs font-medium text-muted-foreground">{f.label}</p>
                                    <LiveStringListEditor
                                        doc={doc}
                                        collectionMap={nested}
                                        label={f.label}
                                        sectionId={sectionId}
                                        onFocusSection={onFocusSection}
                                    />
                                </div>
                            )
                        }
                        const yText = getOrCreateYText(doc, entry.record, f.key)
                        return f.kind === "text" ? (
                            <CollabInput
                                key={f.key}
                                yText={yText}
                                placeholder={f.label}
                                className="h-8 text-sm"
                                onFocus={() => onFocusSection?.(sectionId, sectionTitle)}
                            />
                        ) : (
                            <CollabTextarea
                                key={f.key}
                                yText={yText}
                                rows={2}
                                placeholder={f.label}
                                className="text-sm"
                                onFocus={() => onFocusSection?.(sectionId, sectionTitle)}
                            />
                        )
                    })}
                </div>
            ))}
            <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full border-dashed text-xs"
                onClick={() => addCollectionRecord(
                    doc,
                    collectionMap,
                    kind,
                    kind === "table" && Array.isArray(columns) && columns.length > 0
                        ? Object.fromEntries(columns.map((c) => [c.id, ""]))
                        : {},
                    COLLAB_LOCAL_ORIGIN,
                )}
            >
                <Plus className="h-3.5 w-3.5 mr-1.5" /> Add {sectionTitle} entry
            </Button>
        </div>
    )
}

function LiveFeatureListEditor({
    doc,
    collectionMap,
    sectionNumber,
    sectionId,
    onFocusSection,
}: {
    doc: Y.Doc
    collectionMap: Y.Map<unknown>
    sectionNumber: string | number
    sectionId: string
    onFocusSection?: (sectionId: string | null, editingLabel?: string | null, cursor?: CollabCursorSelection | null) => void
}) {
    useYMapVersion(collectionMap)
    const entries = sortCollectionEntries(collectionMap)

    return (
        <div className="space-y-4">
            {entries.map((entry, idx) => {
                const nameText = getOrCreateYText(doc, entry.record, "name")
                const descText = getOrCreateYText(doc, entry.record, "description")
                const seqMap = getOrCreateYMap(doc, entry.record, "stimulusResponseSequences")
                const frMap = getOrCreateYMap(doc, entry.record, "functionalRequirements")
                const label = `${sectionNumber}.${idx + 1}`

                return (
                    <div key={entry.id} className="rounded-lg border border-foreground/15 p-4 space-y-3 border-l-4 border-l-primary/50">
                        <div className="flex items-center gap-2">
                            <span className="font-mono text-xs text-muted-foreground">{label}</span>
                            <CollabInput
                                yText={nameText}
                                placeholder="Feature / Function Name"
                                className="flex-1 font-semibold h-9"
                                onFocus={() => onFocusSection?.(sectionId, `Feature ${label}`)}
                            />
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-destructive hover:bg-destructive/10"
                                onClick={() => deleteCollectionRecord(doc, collectionMap, entry.id, COLLAB_LOCAL_ORIGIN)}
                                aria-label={`Delete feature ${label}`}
                            >
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </div>
                        <CollabTextarea
                            yText={descText}
                            rows={3}
                            placeholder="Description…"
                            className="text-sm"
                            onFocus={() => onFocusSection?.(sectionId, `Feature ${label}`)}
                        />
                        <div className="space-y-1.5">
                            <p className="text-xs font-medium text-muted-foreground">Stimulus / Response Sequences</p>
                            <LiveStringListEditor
                                doc={doc}
                                collectionMap={seqMap}
                                label="Sequence"
                                sectionId={sectionId}
                                onFocusSection={onFocusSection}
                            />
                        </div>
                        <div className="space-y-1.5">
                            <p className="text-xs font-medium text-muted-foreground">Functional Requirements</p>
                            <LiveRequirementListEditor
                                doc={doc}
                                collectionMap={frMap}
                                prefix="FR"
                                sectionId={sectionId}
                                onFocusSection={onFocusSection}
                            />
                        </div>
                    </div>
                )
            })}
            <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full border-dashed text-xs"
                onClick={() => addCollectionRecord(doc, collectionMap, "feature", { name: "New Feature", description: "" }, COLLAB_LOCAL_ORIGIN)}
            >
                <Plus className="h-3.5 w-3.5 mr-1.5" /> Add Feature
            </Button>
        </div>
    )
}

// ---- per-kind section renderer -------------------------------------------

const CANONICAL_DIAGRAM_SLOTS: { key: string; title: string }[] = [
    { key: "flowchartDiagram", title: "Flowchart" },
    { key: "sequenceDiagram", title: "Sequence Diagram" },
    { key: "entityRelationshipDiagram", title: "Entity Relationship Diagram" },
]

function useYTextValue(yText?: Y.Text | null): string {
    const [val, setVal] = useState(() => (yText ? yText.toString() : ""))
    useEffect(() => {
        if (!yText) return
        Promise.resolve().then(() => setVal(yText.toString()))
        const onChange = () => setVal(yText.toString())
        yText.observe(onChange)
        return () => yText.unobserve(onChange)
    }, [yText])
    return val
}

function LiveDiagramRepairButton({
    code,
    error,
    syntaxExplanation,
    onRepaired,
}: {
    code: string
    error: string
    syntaxExplanation?: string
    onRepaired: (fixedCode: string) => void
}) {
    const authFetch = useAuthFetch()
    const [repairing, setRepairing] = useState(false)

    const handleRepair = async () => {
        if (repairing) return
        setRepairing(true)
        try {
            const settings = await resolveDefaultProviderSettings(authFetch)
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/analyze/repair-diagram`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    code,
                    error,
                    syntaxExplanation,
                    ...(settings ? { settings } : {}),
                }),
            })
            if (!res.ok) {
                const errBody = await res.json().catch(() => ({}))
                throw new Error(extractErrorMessage(errBody, "Repair failed"))
            }
            const json = await res.json()
            const data = json?.data ?? json
            if (typeof data?.code === "string" && data.code.trim()) {
                onRepaired(data.code)
                toast.success("Diagram repaired with AI")
            } else {
                toast.error("AI could not repair this diagram automatically")
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to repair diagram")
        } finally {
            setRepairing(false)
        }
    }

    return (
        <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleRepair}
            disabled={repairing}
            className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground"
        >
            {repairing ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <Wrench className="h-3 w-3 mr-1" />}
            Repair syntax
        </Button>
    )
}

function LiveCanonicalDiagramCard({
    doc,
    slotVal,
    title,
    sectionId,
    onFocusSection,
}: {
    doc: Y.Doc
    slotVal: Y.Map<unknown>
    title: string
    sectionId: string
    onFocusSection?: (sectionId: string | null, editingLabel?: string | null, cursor?: CollabCursorSelection | null) => void
}) {
    const codeText = getOrCreateYText(doc, slotVal, "code")
    const captionText = slotVal.get("shape") === "object" ? getOrCreateYText(doc, slotVal, "caption") : null
    const liveCode = useYTextValue(codeText)
    const liveCaption = useYTextValue(captionText)
    const [renderError, setRenderError] = useState<string | null>(null)
    return (
        <div className="rounded-md border border-foreground/15 p-3 space-y-2.5 bg-muted/10">
            <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold">{title}</h4>
                {renderError && (
                    <LiveDiagramRepairButton
                        code={liveCode}
                        error={renderError}
                        onRepaired={(fixed) => {
                            setRenderError(null)
                            applyTextDiffToYText(doc, codeText, fixed, COLLAB_LOCAL_ORIGIN)
                        }}
                    />
                )}
            </div>
            <CollabTextarea
                yText={codeText}
                rows={4}
                className="font-mono text-xs"
                placeholder={`Mermaid code for ${title}...`}
                aria-label={`${title} Mermaid code`}
                onFocus={() => onFocusSection?.(sectionId, `${title} Mermaid`)}
            />
            {captionText && (
                <CollabInput
                    yText={captionText}
                    className="text-xs"
                    placeholder={`${title} caption...`}
                    aria-label={`${title} caption`}
                    onFocus={() => onFocusSection?.(sectionId, `${title} caption`)}
                />
            )}
            {liveCode.trim() && (
                <ErrorBoundary name={title}>
                    <MermaidRenderer
                        key={liveCode}
                        chart={liveCode}
                        title={title}
                        caption={liveCaption || undefined}
                        variant="card"
                        onError={(err) => setRenderError(err)}
                    />
                </ErrorBoundary>
            )}
        </div>
    )
}

function LiveAdditionalDiagramCard({
    doc,
    additionalMap,
    entryId,
    record,
    index,
    sectionId,
    onFocusSection,
}: {
    doc: Y.Doc
    additionalMap: Y.Map<unknown>
    entryId: string
    record: Y.Map<unknown>
    index: number
    sectionId: string
    onFocusSection?: (sectionId: string | null, editingLabel?: string | null, cursor?: CollabCursorSelection | null) => void
}) {
    const typeText = getOrCreateYText(doc, record, "type")
    const titleText = getOrCreateYText(doc, record, "title")
    const appliesToText = getOrCreateYText(doc, record, "appliesTo")
    const rationaleText = getOrCreateYText(doc, record, "rationale")
    const codeText = getOrCreateYText(doc, record, "code")
    const captionText = getOrCreateYText(doc, record, "caption")
    const liveCode = useYTextValue(codeText)
    const rawType = useYTextValue(typeText)
    const liveType = rawType || detectMermaidType(liveCode)
    const liveTitle = useYTextValue(titleText) || `Additional Diagram ${index + 1}`
    const liveAppliesTo = useYTextValue(appliesToText)
    const liveRationale = useYTextValue(rationaleText)
    const liveCaption = useYTextValue(captionText)
    const [renderError, setRenderError] = useState<string | null>(null)

    return (
        <div className="rounded-md border border-foreground/15 p-3 space-y-2.5 bg-muted/10">
            <div className="flex flex-wrap items-center gap-2">
                <select
                    value={liveType}
                    aria-label={`Additional diagram ${index + 1} type`}
                    onChange={(e) => {
                        const nextType = e.target.value
                        applyTextDiffToYText(doc, typeText, nextType, COLLAB_LOCAL_ORIGIN)
                        if (!liveCode.trim()) {
                            applyTextDiffToYText(doc, codeText, getDiagramStarterTemplate(nextType), COLLAB_LOCAL_ORIGIN)
                        }
                    }}
                    className="h-8 rounded-md border border-input bg-background px-2 text-xs font-mono"
                >
                    {MERMAID_DIAGRAM_CATALOG.map((item) => (
                        <option key={item.type} value={item.type}>
                            {item.label}
                        </option>
                    ))}
                </select>
                <CollabInput
                    yText={titleText}
                    className="font-semibold text-sm flex-1 min-w-[140px]"
                    placeholder="Diagram title"
                    aria-label={`Additional diagram ${index + 1} title`}
                    onFocus={() => onFocusSection?.(sectionId, liveTitle)}
                />
                <CollabInput
                    yText={appliesToText}
                    className="text-xs w-40"
                    placeholder="Applies to (optional)"
                    aria-label={`Additional diagram ${index + 1} scope`}
                    onFocus={() => onFocusSection?.(sectionId, liveTitle)}
                />
                {renderError && (
                    <LiveDiagramRepairButton
                        code={liveCode}
                        error={renderError}
                        syntaxExplanation={liveRationale || liveCaption}
                        onRepaired={(fixed) => {
                            setRenderError(null)
                            applyTextDiffToYText(doc, codeText, fixed, COLLAB_LOCAL_ORIGIN)
                        }}
                    />
                )}
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-destructive shrink-0"
                    onClick={() => deleteCollectionRecord(doc, additionalMap, entryId, COLLAB_LOCAL_ORIGIN)}
                    aria-label={`Delete additional diagram ${index + 1}`}
                >
                    <Trash2 className="h-3.5 w-3.5" />
                </Button>
            </div>
            <CollabTextarea
                yText={codeText}
                rows={4}
                className="font-mono text-xs"
                placeholder="Mermaid diagram definition..."
                aria-label={`Additional diagram ${index + 1} code`}
                onFocus={() => onFocusSection?.(sectionId, liveTitle)}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <CollabInput
                    yText={rationaleText}
                    className="text-xs"
                    placeholder="Why this diagram type fits (rationale)..."
                    aria-label={`Additional diagram ${index + 1} rationale`}
                    onFocus={() => onFocusSection?.(sectionId, liveTitle)}
                />
                <CollabInput
                    yText={captionText}
                    className="text-xs"
                    placeholder="Diagram caption..."
                    aria-label={`Additional diagram ${index + 1} caption`}
                    onFocus={() => onFocusSection?.(sectionId, liveTitle)}
                />
            </div>
            {liveCode.trim() && (
                <ErrorBoundary name={liveTitle}>
                    <MermaidRenderer
                        key={liveCode}
                        chart={liveCode}
                        title={liveTitle}
                        diagramType={liveType}
                        appliesTo={liveAppliesTo || undefined}
                        rationale={liveRationale || undefined}
                        caption={liveCaption || undefined}
                        variant="card"
                        onError={(err) => setRenderError(err)}
                    />
                </ErrorBoundary>
            )}
        </div>
    )
}

function LiveDiagramsEditor({
    doc,
    diagMap,
    sectionId,
    onFocusSection,
}: {
    doc: Y.Doc
    diagMap: Y.Map<unknown>
    sectionId: string
    onFocusSection?: (sectionId: string | null, editingLabel?: string | null, cursor?: CollabCursorSelection | null) => void
}) {
    const modelsMap = getOrCreateYMap(doc, diagMap, "analysisModels")
    const additionalMap = getOrCreateYMap(doc, modelsMap, "additionalDiagrams")
    useYMapVersion(diagMap)
    useYMapVersion(modelsMap)
    useYMapVersion(additionalMap)
    const [newType, setNewType] = useState<string>("stateDiagram-v2")
    const additionalEntries = sortCollectionEntries(additionalMap)

    const rawDfd = modelsMap.get("dataFlowDiagramJson")
    const dfdString = rawDfd instanceof Y.Text ? rawDfd.toString() : (typeof rawDfd === "string" ? rawDfd : "")
    let parsedDfd: DFDInput | string | null = null
    if (dfdString.trim()) {
        try {
            parsedDfd = JSON.parse(dfdString) as DFDInput | string
        } catch {
            parsedDfd = dfdString
        }
    }

    const ensureCanonicalSlot = (key: string) => {
        const existing = modelsMap.get(key)
        if (existing instanceof Y.Map) return existing
        let slot = new Y.Map<unknown>()
        doc.transact(() => {
            const again = modelsMap.get(key)
            if (again instanceof Y.Map) {
                slot = again
            } else {
                slot.set("shape", "object")
                slot.set("code", new Y.Text(""))
                slot.set("caption", new Y.Text(""))
                modelsMap.set(key, slot)
            }
        }, COLLAB_LOCAL_ORIGIN)
        return slot
    }

    return (
        <div className="space-y-5">
            {CANONICAL_DIAGRAM_SLOTS.map(({ key, title }) => {
                const slotVal = modelsMap.get(key)
                if (!(slotVal instanceof Y.Map)) {
                    return (
                        <div key={key} className="flex items-center justify-between rounded-md border border-dashed border-foreground/15 px-3 py-2">
                            <span className="text-xs text-muted-foreground">{title} not yet added</span>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs"
                                onClick={() => ensureCanonicalSlot(key)}
                            >
                                <Plus className="h-3 w-3 mr-1" /> Add {title}
                            </Button>
                        </div>
                    )
                }
                return (
                    <LiveCanonicalDiagramCard
                        key={key}
                        doc={doc}
                        slotVal={slotVal}
                        title={title}
                        sectionId={sectionId}
                        onFocusSection={onFocusSection}
                    />
                )
            })}

            {parsedDfd && (
                <ErrorBoundary name="Data Flow Diagram">
                    <DFDViewer data={parsedDfd} />
                </ErrorBoundary>
            )}

            <div className="space-y-3">
                {additionalEntries.map((entry, idx) => (
                    <LiveAdditionalDiagramCard
                        key={entry.id}
                        doc={doc}
                        additionalMap={additionalMap}
                        entryId={entry.id}
                        record={entry.record}
                        index={idx}
                        sectionId={sectionId}
                        onFocusSection={onFocusSection}
                    />
                ))}
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-foreground/15 p-2.5 bg-muted/10">
                    <select
                        value={newType}
                        aria-label="New analysis model diagram type"
                        onChange={(e) => setNewType(e.target.value)}
                        className="h-8 rounded-md border border-input bg-background px-2 text-xs font-mono"
                    >
                        {MERMAID_DIAGRAM_CATALOG.map((item) => (
                            <option key={item.type} value={item.type}>
                                {item.label} ({item.type})
                            </option>
                        ))}
                    </select>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="flex-1 border-dashed text-xs h-8"
                        onClick={() => {
                            const entry = MERMAID_DIAGRAM_CATALOG.find((item) => item.type === newType)
                            addCollectionRecord(
                                doc,
                                additionalMap,
                                "additionalDiagrams",
                                {
                                    type: newType,
                                    title: entry?.label || "New Model",
                                    code: getDiagramStarterTemplate(newType),
                                    caption: `${entry?.label || newType} model`,
                                },
                                COLLAB_LOCAL_ORIGIN,
                            )
                        }}
                    >
                        <Plus className="h-3.5 w-3.5 mr-1.5" /> Add Analysis Model Diagram
                    </Button>
                </div>
            </div>
        </div>
    )
}

function LiveSectionEditor({
    section,
    spec,
    doc,
    peers = [],
    onFocusSection,
}: {
    section: FormatSection
    spec: FormatSpec
    doc: Y.Doc
    peers?: CollabPeer[]
    onFocusSection?: (sectionId: string | null, editingLabel?: string | null, cursor?: CollabCursorSelection | null) => void
}) {
    const srs = doc.getMap("srs")

    switch (section.kind) {
        case "prose": {
            const yText = getOrCreateYText(doc, srs, section.id)
            const path = `srs:${section.id}`
            return (
                <CollabTextarea
                    yText={yText}
                    rows={4}
                    className="text-sm"
                    fieldPath={path}
                    remotePeers={peers}
                    onCursorChange={(c) => onFocusSection?.(section.id, section.title, c)}
                    onFocus={() => onFocusSection?.(section.id, section.title, { fieldPath: path })}
                />
            )
        }
        case "list": {
            const yMap = getOrCreateYMap(doc, srs, section.id)
            return (
                <LiveStringListEditor
                    doc={doc}
                    collectionMap={yMap}
                    label={section.title}
                    sectionId={section.id}
                    onFocusSection={onFocusSection}
                />
            )
        }
        case "group": {
            const grpMap = getOrCreateYMap(doc, srs, section.id)
            return (
                <div className="space-y-4">
                    {(section.fields || []).map((f, idx) => {
                        const fieldLabel = `${section.number}.${idx + 1} ${f.label}`
                        return (
                            <div key={f.id} className="space-y-1.5">
                                <h4 className="text-sm font-semibold text-foreground/80">{fieldLabel}</h4>
                                {f.kind === "prose" && (
                                    <CollabTextarea
                                        yText={getOrCreateYText(doc, grpMap, f.id)}
                                        rows={3}
                                        className="text-sm"
                                        fieldPath={`srs:${section.id}.${f.id}`}
                                        remotePeers={peers}
                                        onCursorChange={(c) => onFocusSection?.(section.id, f.label, c)}
                                        onFocus={() => onFocusSection?.(section.id, f.label)}
                                    />
                                )}
                                {f.kind === "list" && (
                                    <LiveStringListEditor
                                        doc={doc}
                                        collectionMap={getOrCreateYMap(doc, grpMap, f.id)}
                                        label={f.label}
                                        sectionId={section.id}
                                        onFocusSection={onFocusSection}
                                    />
                                )}
                                {f.kind === "shell-list" && (
                                    <LiveRequirementListEditor
                                        doc={doc}
                                        collectionMap={getOrCreateYMap(doc, grpMap, f.id)}
                                        prefix={f.label.split(" ")[0].toUpperCase().slice(0, 3)}
                                        sectionId={section.id}
                                        onFocusSection={onFocusSection}
                                    />
                                )}
                                {f.kind === "user-classes" && (
                                    <LiveStructuredRowsEditor
                                        doc={doc}
                                        collectionMap={getOrCreateYMap(doc, grpMap, f.id)}
                                        kind="user-classes"
                                        sectionId={section.id}
                                        sectionTitle={f.label}
                                        onFocusSection={onFocusSection}
                                    />
                                )}
                            </div>
                        )
                    })}
                </div>
            )
        }
        case "feature-list": {
            const featMap = getOrCreateYMap(doc, srs, section.id)
            return (
                <LiveFeatureListEditor
                    doc={doc}
                    collectionMap={featMap}
                    sectionNumber={section.number}
                    sectionId={section.id}
                    onFocusSection={onFocusSection}
                />
            )
        }
        case "requirement-group": {
            const reqMap = getOrCreateYMap(doc, srs, section.id)
            return (
                <LiveRequirementListEditor
                    doc={doc}
                    collectionMap={reqMap}
                    prefix={section.idPrefix || spec.idPrefix || "REQ"}
                    sectionId={section.id}
                    onFocusSection={onFocusSection}
                />
            )
        }
        case "user-classes":
        case "stakeholders":
        case "personas":
        case "user-stories":
        case "issues":
        case "glossary":
        case "table":
        case "traceability-matrix": {
            const rowsMap = getOrCreateYMap(doc, srs, section.id)
            return (
                <LiveStructuredRowsEditor
                    doc={doc}
                    collectionMap={rowsMap}
                    kind={section.kind}
                    columns={section.columns}
                    sectionId={section.id}
                    sectionTitle={section.title}
                    onFocusSection={onFocusSection}
                />
            )
        }
        case "diagrams": {
            const diagMap = getOrCreateYMap(doc, srs, section.id)
            return (
                <LiveDiagramsEditor
                    doc={doc}
                    diagMap={diagMap}
                    sectionId={section.id}
                    onFocusSection={onFocusSection}
                />
            )
        }
        default:
            return null
    }
}

function SectionBody({ section, data, spec }: { section: FormatSection; data: AnyData; spec: FormatSpec }) {
    const value = data[section.id]
    const attrDefs = collectAttrDefs(spec, section)

    switch (section.kind) {
        case "prose":
            return <Prose text={value} />

        case "list":
            return <BulletList items={value} />

        case "group": {
            const obj = (value || {}) as AnyData
            return (
                <div className="space-y-4">
                    {(section.fields || []).map((f) => (
                        <div key={f.id} className="space-y-1.5">
                            <h4 className="font-display text-base text-foreground/90">{section.number}.{(section.fields!.indexOf(f) + 1)} {f.label}</h4>
                            {f.kind === "prose" && <Prose text={obj[f.id]} />}
                            {f.kind === "list" && <BulletList items={obj[f.id]} />}
                            {f.kind === "shell-list" && <RequirementItems items={obj[f.id]} prefix={f.label.split(" ")[0].toUpperCase().slice(0, 3)} customAttrDefs={attrDefs} />}
                            {f.kind === "user-classes" && <UserClasses items={obj[f.id]} />}
                        </div>
                    ))}
                </div>
            )
        }

        case "feature-list": {
            const feats = Array.isArray(value) ? value as AnyData[] : []
            if (feats.length === 0) return <p className="text-sm italic text-muted-foreground">No features specified.</p>
            const reqPrefix = section.idPrefix || spec.idPrefix || "FR"
            return (
                <div className="space-y-6">
                    {feats.map((f, i) => (
                        <div key={String(f.id || i)} className="space-y-2.5 border-l border-border pl-4">
                            <h4 className="font-display text-base text-foreground">{section.number}.{i + 1} {String(f.name || "")}</h4>
                            <Prose text={f.description} />
                            {Array.isArray(f.stimulusResponseSequences) && f.stimulusResponseSequences.length > 0 && (
                                <div className="text-sm text-muted-foreground space-y-1">
                                    {(f.stimulusResponseSequences as string[]).map((s, j) => <p key={j}>{boldify(s)}</p>)}
                                </div>
                            )}
                            <RequirementItems items={f.functionalRequirements} prefix={reqPrefix} customAttrDefs={attrDefs} />
                        </div>
                    ))}
                </div>
            )
        }

        case "requirement-group":
            return <RequirementItems items={value} prefix={section.idPrefix || spec.idPrefix || "REQ"} customAttrDefs={attrDefs} />

        case "user-classes":
            return <UserClasses items={value} />

        case "stakeholders": {
            const list = Array.isArray(value) ? value as AnyData[] : []
            return (
                <div className="space-y-2">
                    {list.map((s, i) => (
                        <p key={i} className="text-sm"><span className="font-semibold">{String(s.role || "")}: </span>{String(s.interest || "")}</p>
                    ))}
                </div>
            )
        }

        case "personas": {
            const list = Array.isArray(value) ? value as AnyData[] : []
            return (
                <div className="grid gap-3 sm:grid-cols-2">
                    {list.map((p, i) => (
                        <div key={i} className="rounded-sm border border-border bg-card/30 p-4 space-y-1.5">
                            <p className="font-display text-base">{String(p.name || "")}</p>
                            <p className="text-sm text-muted-foreground">{String(p.description || "")}</p>
                            {Array.isArray(p.goals) && <BulletList items={p.goals} />}
                        </div>
                    ))}
                </div>
            )
        }

        case "user-stories": {
            const list = Array.isArray(value) ? value as AnyData[] : []
            return (
                <div className="space-y-3">
                    {list.map((s, i) => (
                        <div key={i} className="requirement-card rounded-sm border border-border border-l-2 border-l-foreground/40 bg-card/40 p-3.5 space-y-1.5">
                            <p className="text-sm"><span className="font-mono text-xs font-semibold text-foreground mr-2.5">US-{i + 1}</span>As a <strong>{userStoryParts(s).role}</strong>, I want {userStoryParts(s).action}{userStoryParts(s).benefit ? `, so that ${userStoryParts(s).benefit}` : ""}.</p>
                            {Array.isArray(s.acceptanceCriteria) && s.acceptanceCriteria.length > 0 && (
                                <div className="pl-4">
                                    <p className="text-[11px] font-mono uppercase tracking-wide text-muted-foreground mb-1">Acceptance criteria</p>
                                    <BulletList items={s.acceptanceCriteria} />
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )
        }

        case "issues": {
            const list = Array.isArray(value) ? value as AnyData[] : []
            return (
                <div className="space-y-2">
                    {list.map((it, i) => (
                        <div key={i} className="text-sm">
                            <span className="font-semibold">{String(it.issue || "")}</span>
                            {it.type ? <span className="ml-2 text-xs text-muted-foreground">[{String(it.type)}]</span> : null}
                            {it.impact ? <p className="text-xs text-muted-foreground">{String(it.impact)}</p> : null}
                        </div>
                    ))}
                </div>
            )
        }

        case "glossary": {
            const list = Array.isArray(value) ? value as AnyData[] : []
            if (list.length === 0) return <p className="text-sm italic text-muted-foreground">No terms defined.</p>
            return (
                <div className="border-y border-border divide-y divide-border/70">
                    {list.map((g, i) => (
                        <div key={i} className="grid grid-cols-1 gap-1.5 py-2.5 sm:grid-cols-[200px_1fr] sm:gap-4">
                            <dt className="font-mono text-xs font-semibold text-foreground">{String(g.term || "")}</dt>
                            <dd className="text-sm text-muted-foreground leading-relaxed">{String(g.definition || "")}</dd>
                        </div>
                    ))}
                </div>
            )
        }

        case "table": {
            const rows = Array.isArray(value) ? value as AnyData[] : []
            if (rows.length === 0) return <p className="text-sm italic text-muted-foreground">No rows recorded.</p>
            const cols = Array.isArray(section.columns) && section.columns.length > 0
                ? section.columns
                : Object.keys(rows[0] || {}).filter((k) => k !== "id" && k !== "sortKey" && k !== "deleted").map((id) => ({ id, label: id, type: "text" as const }))
            return (
                <div className="border-y border-foreground/20 overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-muted/30 border-b border-foreground/20">
                            <tr>
                                {cols.map((c) => (
                                    <th key={c.id} className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wide text-muted-foreground font-medium">{c.label}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border/70">
                            {rows.map((row, rIdx) => (
                                <tr key={rIdx} className="align-top hover:bg-muted/15">
                                    {cols.map((c) => (
                                        <td key={c.id} className="px-3 py-2.5 leading-relaxed">
                                            {c.type === "req-ref" ? (
                                                <span className="font-mono text-[11px] text-foreground">{String(row[c.id] ?? "—")}</span>
                                            ) : c.type === "enum" ? (
                                                <span className="inline-block rounded-sm border border-border px-1.5 py-0.5 font-mono text-[10px]">{String(row[c.id] ?? "—")}</span>
                                            ) : (
                                                boldify(String(row[c.id] ?? "—"))
                                            )}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )
        }

        case "traceability-matrix": {
            const rows = Array.isArray(value) ? value as AnyData[] : []
            if (rows.length === 0) return <p className="text-sm italic text-muted-foreground">No traceability links defined.</p>
            return (
                <div className="border-y border-foreground/20 overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-muted/30 border-b border-foreground/20">
                            <tr>
                                <th className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wide text-muted-foreground font-medium">Source ID</th>
                                <th className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wide text-muted-foreground font-medium">Target ID</th>
                                <th className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wide text-muted-foreground font-medium">Verification ID</th>
                                <th className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wide text-muted-foreground font-medium">Coverage</th>
                                <th className="px-3 py-2.5 font-mono text-[11px] uppercase tracking-wide text-muted-foreground font-medium">Notes</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-border/70">
                            {rows.map((row, rIdx) => (
                                <tr key={rIdx} className="align-top hover:bg-muted/15">
                                    <td className="px-3 py-2.5 font-mono text-foreground">{String(row.sourceReqId ?? "—")}</td>
                                    <td className="px-3 py-2.5 font-mono">{String(row.targetReqId ?? "—")}</td>
                                    <td className="px-3 py-2.5 font-mono">{String(row.verificationId ?? "—")}</td>
                                    <td className="px-3 py-2.5"><span className="rounded-sm border border-border px-1.5 py-0.5 font-mono text-[10px]">{String(row.coverageStatus ?? "Pending")}</span></td>
                                    <td className="px-3 py-2.5 text-muted-foreground">{String(row.notes ?? "")}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )
        }

        case "diagrams": {
            const models = (value as AnyData)?.analysisModels as AnyData | undefined
            if (!models) return <p className="text-sm italic text-muted-foreground">No analysis models.</p>
            const canonical: { key: string; title: string; defaultType: string }[] = [
                { key: "flowchartDiagram", title: "Flowchart", defaultType: "flowchart" },
                { key: "sequenceDiagram", title: "Sequence Diagram", defaultType: "sequenceDiagram" },
                { key: "entityRelationshipDiagram", title: "Entity Relationship Diagram", defaultType: "erDiagram" },
            ]
            const additional = Array.isArray(models.additionalDiagrams) ? models.additionalDiagrams as AnyData[] : []
            return (
                <div className="space-y-6">
                    {canonical.map(({ key, title, defaultType }) => {
                        const raw = models[key]
                        const code = diagramCode(raw)
                        if (!code.trim()) return null
                        const obj = typeof raw === "object" && raw !== null ? (raw as AnyData) : undefined
                        return (
                            <ErrorBoundary key={key} name={title}>
                                <MermaidRenderer
                                    chart={code}
                                    title={title}
                                    diagramType={detectMermaidType(code) || defaultType}
                                    caption={obj?.caption ? String(obj.caption) : undefined}
                                    variant="card"
                                />
                            </ErrorBoundary>
                        )
                    })}
                    {Boolean(models.dataFlowDiagram) && (
                        <ErrorBoundary name="Data Flow Diagram">
                            <DFDViewer data={models.dataFlowDiagram as DFDInput | string} />
                        </ErrorBoundary>
                    )}
                    {additional.map((d, i) => {
                        const code = diagramCode(d)
                        if (!code.trim()) return null
                        const title = String(d.title || "Model")
                        return (
                            <ErrorBoundary key={`add-${i}`} name={title}>
                                <MermaidRenderer
                                    chart={code}
                                    title={title}
                                    diagramType={d.type ? String(d.type) : detectMermaidType(code)}
                                    appliesTo={d.appliesTo ? String(d.appliesTo) : undefined}
                                    rationale={d.rationale ? String(d.rationale) : undefined}
                                    caption={d.caption ? String(d.caption) : undefined}
                                    variant="card"
                                />
                            </ErrorBoundary>
                        )
                    })}
                </div>
            )
        }

        default:
            return null
    }
}

/**
 * Generic, format-driven results view. Walks the chosen format's descriptor and renders each
 * section by kind from the format-shaped resultJson — plus live collaborative Yjs editors for
 * ISO 29148, Volere, Agile PRD and any non-IEEE format when `collabDoc` is active.
 */
export const FormatResults = memo(function FormatResults({
    spec,
    data,
    collabDoc = null,
    canEdit = false,
    peers = [],
    onFocusSection,
}: {
    spec: FormatSpec
    data: AnyData
    collabDoc?: Y.Doc | null
    canEdit?: boolean
    peers?: CollabPeer[]
    onFocusSection?: (sectionId: string | null, editingLabel?: string | null, cursor?: CollabCursorSelection | null) => void
}) {
    const [isEditing, setIsEditing] = useState(false)
    const activeEditing = Boolean(isEditing && canEdit && collabDoc)

    return (
        <div className="space-y-8 px-4 sm:px-6 pb-10">
            <div className="flex items-center justify-between gap-2 pt-2">
                <span className="text-xs font-mono px-2 py-0.5 rounded-full border border-foreground/10 text-muted-foreground">
                    {spec.name}
                </span>
                {canEdit && collabDoc && (
                    <Button
                        type="button"
                        variant={activeEditing ? "default" : "outline"}
                        size="sm"
                        className="h-7 text-xs gap-1.5 rounded-full"
                        onClick={() => {
                            const next = !isEditing
                            setIsEditing(next)
                            if (!next) onFocusSection?.(null, null)
                        }}
                    >
                        {activeEditing ? (
                            <>
                                <Check className="h-3.5 w-3.5" />
                                Done editing
                            </>
                        ) : (
                            <>
                                <Pencil className="h-3.5 w-3.5" />
                                Edit live
                            </>
                        )}
                    </Button>
                )}
            </div>

            {spec.sections.map((section) => {
                const sectionPeers = peers.filter(
                    (p) => p.activeSectionId === section.id && p.status === "editing",
                )
                return (
                    <section key={section.id} className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                            <h3 className="font-display text-xl tracking-tight text-foreground">
                                {section.appendix ? `Appendix ${section.number}` : section.number}. {section.title}
                            </h3>
                            {sectionPeers.length > 0 && (
                                <div className="flex items-center gap-1.5">
                                    {sectionPeers.map((peer) => (
                                        <span
                                            key={`${peer.userId}:${peer.tabId}`}
                                            style={{ borderColor: peer.color, color: peer.color }}
                                            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
                                        >
                                            <span
                                                style={{ backgroundColor: peer.color }}
                                                className="h-1.5 w-1.5 rounded-full animate-pulse"
                                            />
                                            {peer.name} editing
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>
                        <div className="pt-0.5">
                            {activeEditing && collabDoc ? (
                                <LiveSectionEditor
                                    section={section}
                                    spec={spec}
                                    doc={collabDoc}
                                    peers={peers}
                                    onFocusSection={onFocusSection}
                                />
                            ) : (
                                <SectionBody section={section} data={data} spec={spec} />
                            )}
                        </div>
                    </section>
                )
            })}
        </div>
    )
})
