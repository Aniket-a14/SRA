"use client"

import { memo, useState } from "react"
import { Plus } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { toast } from "sonner"
import dynamic from "next/dynamic"
import type * as Y from "yjs"
import { DFDDiagramSection } from "@/components/analysis/dfd-diagram-section"
import { ErrorBoundary } from "@/components/error-boundary"
import { useAuthFetch } from "@/lib/hooks"
import { syncIeeeSectionToYDoc } from "@/lib/collab/sync-ieee-section"
import {
    MERMAID_DIAGRAM_CATALOG,
    detectMermaidType,
    getDiagramStarterTemplate,
} from "@/lib/mermaid-theme"
import type { DiagramMetadataUpdate } from "@/components/diagram-editor"
import type { AnalysisResult, Diagram, DynamicDiagram } from "@/types/analysis"

const DiagramEditor = dynamic(() => import("@/components/diagram-editor").then(mod => mod.DiagramEditor), {
    loading: () => <div className="h-[400px] w-full bg-muted/20 animate-pulse rounded-lg" />,
    ssr: false
})

interface AppendicesTabProps {
    appendices: AnalysisResult["appendices"]
    glossary: AnalysisResult["glossary"]
    analysisId: string
    projectTitle?: string
    productScope?: string
    srsContent: string
    canEdit?: boolean
    collabDoc?: Y.Doc | null
    onFlushCollab?: () => Promise<{ contentRevision: number }>
    onRefresh?: () => void
    onDiagramEditChange?: (isEditing: boolean) => void
}

const CANONICAL_SLOTS = [
    { key: "flowchartDiagram" as const, title: "Flowchart", defaultType: "flowchart" },
    { key: "sequenceDiagram" as const, title: "Sequence Diagram", defaultType: "sequenceDiagram" },
    { key: "entityRelationshipDiagram" as const, title: "Entity Relationship Diagram", defaultType: "erDiagram" },
]

function getDiagramCode(entry: Diagram | string | undefined): string {
    if (!entry) return ""
    return typeof entry === "string" ? entry : (entry.code || "")
}

export const AppendicesTab = memo(function AppendicesTab({
    appendices,
    glossary,
    analysisId,
    canEdit = true,
    collabDoc = null,
    onFlushCollab,
    onRefresh,
    onDiagramEditChange,
}: AppendicesTabProps) {
    const authFetch = useAuthFetch();
    const [newDiagramType, setNewDiagramType] = useState<string>("stateDiagram-v2");
    const [newDiagramTitle, setNewDiagramTitle] = useState<string>("");
    const [isAdding, setIsAdding] = useState(false);

    const analysisModels = appendices?.analysisModels || {};
    const additionalDiagrams = analysisModels.additionalDiagrams || [];

    const persistAppendices = async (
        nextAnalysisModels: Record<string, unknown>,
        options?: { inPlace?: boolean }
    ) => {
        const nextAppendices = { ...appendices, analysisModels: nextAnalysisModels };

        if (collabDoc) {
            syncIeeeSectionToYDoc(collabDoc, "appendices", nextAppendices);
            if (onFlushCollab) {
                await onFlushCollab();
            }
            toast.success(options?.inPlace ? "Diagram updated" : "Saved");
            return;
        }

        const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/analyze/${analysisId}`, {
            method: "PUT",
            body: JSON.stringify({
                appendices: nextAppendices,
                skipAlignment: true,
                inPlace: true,
            }),
        });
        if (!res.ok) throw new Error("Failed to save diagram");
        toast.success(options?.inPlace ? "Diagram fixed" : "Saved");
        onRefresh?.();
    };

    const handleCanonicalSave = async (
        diagramKey: "flowchartDiagram" | "sequenceDiagram" | "entityRelationshipDiagram",
        newCode: string,
        options?: { inPlace?: boolean }
    ) => {
        const prev = analysisModels[diagramKey];
        const nextEntry: Diagram =
            typeof prev === "object" && prev !== null
                ? { ...prev, code: newCode }
                : { code: newCode, caption: `${diagramKey.replace(/Diagram$/, "")} diagram` };

        await persistAppendices({ ...analysisModels, [diagramKey]: nextEntry }, options);
    };

    const handleCanonicalDelete = async (
        diagramKey: "flowchartDiagram" | "sequenceDiagram" | "entityRelationshipDiagram"
    ) => {
        const next = { ...analysisModels } as Record<string, unknown>;
        delete next[diagramKey];
        await persistAppendices(next, { inPlace: true });
    };

    const handleAdditionalDiagramSave = async (
        index: number,
        newCode: string,
        options?: { inPlace?: boolean; metadata?: DiagramMetadataUpdate }
    ) => {
        const current = analysisModels.additionalDiagrams || [];
        const next = current.map((d, i) => {
            if (i !== index) return d;
            const meta = options?.metadata;
            return {
                ...d,
                ...(meta?.type ? { type: meta.type } : {}),
                ...(meta?.title ? { title: meta.title } : {}),
                ...(meta && "appliesTo" in meta ? { appliesTo: meta.appliesTo } : {}),
                ...(meta && "rationale" in meta ? { rationale: meta.rationale } : {}),
                ...(meta && "caption" in meta ? { caption: meta.caption } : {}),
                code: newCode,
            };
        });
        await persistAppendices({ ...analysisModels, additionalDiagrams: next }, options);
    };

    const handleAdditionalDiagramDelete = async (index: number) => {
        const current = analysisModels.additionalDiagrams || [];
        const next = current.filter((_, i) => i !== index);
        await persistAppendices({ ...analysisModels, additionalDiagrams: next }, { inPlace: true });
    };

    const handleAddDynamicDiagram = async () => {
        if (!canEdit || isAdding) return;
        setIsAdding(true);
        try {
            const catalogEntry = MERMAID_DIAGRAM_CATALOG.find((item) => item.type === newDiagramType);
            const nextDiagram: DynamicDiagram = {
                type: newDiagramType,
                title: newDiagramTitle.trim() || catalogEntry?.label || "Custom Model",
                code: getDiagramStarterTemplate(newDiagramType),
                caption: `${catalogEntry?.label || newDiagramType} diagram`,
            };
            await persistAppendices(
                {
                    ...analysisModels,
                    additionalDiagrams: [...additionalDiagrams, nextDiagram],
                },
                { inPlace: true }
            );
            setNewDiagramTitle("");
        } catch {
            toast.error("Failed to add diagram");
        } finally {
            setIsAdding(false);
        }
    };

    const visibleCanonical = CANONICAL_SLOTS.filter(({ key }) =>
        Boolean(getDiagramCode(analysisModels[key]).trim())
    );
    const hasDfd = Boolean(analysisModels.dataFlowDiagram);
    const hasAnyDiagram = visibleCanonical.length > 0 || hasDfd || additionalDiagrams.length > 0;

    return (
        <div className="space-y-8 outline-none">
            {/* Diagrams */}
            <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-lg font-semibold border-l-4 border-primary pl-3">Analysis Models</h3>
                </div>

                {!hasAnyDiagram && (
                    <div className="rounded-sm border border-dashed border-foreground/15 p-6 text-center text-sm text-muted-foreground">
                        {canEdit
                            ? "No diagrams yet. Choose any Mermaid 12 diagram type below to add a visual model."
                            : "No analysis models attached to this specification."}
                    </div>
                )}

                {visibleCanonical.length > 0 && (
                    <div className="space-y-6">
                        {visibleCanonical.map(({ key, title, defaultType }) => {
                            const rawEntry = analysisModels[key];
                            const code = getDiagramCode(rawEntry);
                            const objEntry = typeof rawEntry === "object" && rawEntry !== null ? (rawEntry as Diagram) : undefined;
                            return (
                                <ErrorBoundary key={key} name={title}>
                                    <DiagramEditor
                                        title={title}
                                        canEdit={canEdit}
                                        initialCode={code}
                                        diagramType={detectMermaidType(code) || defaultType}
                                        caption={objEntry?.caption}
                                        syntaxExplanation={objEntry?.syntaxExplanation}
                                        onSave={(newCode, options) => handleCanonicalSave(key, newCode, options)}
                                        onDelete={canEdit ? () => handleCanonicalDelete(key) : undefined}
                                        onOpenChange={onDiagramEditChange}
                                    />
                                </ErrorBoundary>
                            );
                        })}
                    </div>
                )}

                {/* DFD Section */}
                {hasDfd && (
                    <ErrorBoundary name="Data Flow Diagram">
                        <DFDDiagramSection data={analysisModels.dataFlowDiagram} />
                    </ErrorBoundary>
                )}

                {/* Dynamic / Domain-selected Diagrams */}
                {additionalDiagrams.length > 0 && (
                    <div className="space-y-6">
                        <h4 className="text-sm font-mono uppercase tracking-wider text-muted-foreground">
                            Domain & Architecture Models ({additionalDiagrams.length})
                        </h4>
                        {additionalDiagrams.map((d, i) => (
                            <ErrorBoundary key={`add-diagram-${i}`} name={`${d.title || "Diagram"} Diagram`}>
                                <DiagramEditor
                                    title={d.title || `Model ${i + 1}`}
                                    canEdit={canEdit}
                                    allowMetadataEdit={canEdit}
                                    initialCode={d.code || ""}
                                    diagramType={d.type || detectMermaidType(d.code || "")}
                                    appliesTo={d.appliesTo}
                                    rationale={d.rationale}
                                    caption={d.caption}
                                    syntaxExplanation={d.syntaxExplanation || d.rationale || d.caption}
                                    onSave={(newCode, options) => handleAdditionalDiagramSave(i, newCode, options)}
                                    onDelete={canEdit ? () => handleAdditionalDiagramDelete(i) : undefined}
                                    onOpenChange={onDiagramEditChange}
                                />
                            </ErrorBoundary>
                        ))}
                    </div>
                )}

                {/* Add Any Diagram Type Bar */}
                {canEdit && (
                    <div className="rounded-sm border border-dashed border-foreground/15 bg-muted/15 p-3.5 flex flex-wrap items-center gap-2.5">
                        <span className="text-xs font-mono uppercase tracking-wider text-muted-foreground">
                            Add Model:
                        </span>
                        <select
                            aria-label="Select Mermaid diagram type"
                            value={newDiagramType}
                            onChange={(e) => setNewDiagramType(e.target.value)}
                            className="h-8 rounded-md border border-input bg-background px-2.5 text-xs font-mono"
                        >
                            {MERMAID_DIAGRAM_CATALOG.map((item) => (
                                <option key={item.type} value={item.type}>
                                    {item.label} ({item.type})
                                </option>
                            ))}
                        </select>
                        <Input
                            value={newDiagramTitle}
                            onChange={(e) => setNewDiagramTitle(e.target.value)}
                            placeholder="Optional diagram title..."
                            aria-label="New diagram title"
                            className="h-8 text-xs flex-1 min-w-[180px]"
                        />
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={handleAddDynamicDiagram}
                            disabled={isAdding}
                            className="h-8 text-xs"
                        >
                            <Plus className="h-3.5 w-3.5 mr-1.5" />
                            {isAdding ? "Adding..." : "Add Diagram"}
                        </Button>
                    </div>
                )}
            </div>

            {/* Glossary */}
            <div className="space-y-4">
                <h3 className="text-lg font-semibold border-l-4 border-primary pl-3">Glossary</h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {glossary && glossary.length > 0 ? (
                        glossary.map((term, i) => (
                            <Card key={i} className="bg-card">
                                <CardContent className="pt-4">
                                    <dt className="font-semibold text-primary mb-1">{term.term}</dt>
                                    <dd className="text-sm text-muted-foreground">{term.definition}</dd>
                                </CardContent>
                            </Card>
                        ))
                    ) : (
                        <p className="text-muted-foreground text-sm col-span-full">No glossary terms found.</p>
                    )}
                </div>
            </div>

            {/* TBD List */}
            {appendices?.tbdList && appendices.tbdList.length > 0 && (
                <div className="space-y-4">
                    <h3 className="text-lg font-semibold border-l-4 border-primary pl-3">To Be Determined (TBD)</h3>
                    <Card>
                        <CardContent className="pt-4">
                            <ul className="list-disc list-inside space-y-2">
                                {appendices.tbdList.map((item, i) => (
                                    <li key={i} className="text-sm text-muted-foreground">{item}</li>
                                ))}
                            </ul>
                        </CardContent>
                    </Card>
                </div>
            )}
        </div>
    )
})
