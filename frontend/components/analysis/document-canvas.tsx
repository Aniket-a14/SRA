"use client"

import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Download, Sparkles, Database, Loader2, X, History, Zap, Activity, Network, MessageSquare } from "lucide-react"
import dynamic from "next/dynamic"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { useAuthFetch } from "@/lib/hooks"
import { PrintCoverPage } from "@/components/analysis/print-cover-page"
import { updateAnalysis } from "@/lib/analysis-api"
import { normalizeDfdLevels, type DFDInput } from "@/lib/dfd-mermaid"
import type { Analysis, SystemFeature } from "@/types/analysis"
import { ErrorBoundary } from "@/components/error-boundary"
import { SourcesPanel } from "@/components/analysis/sources-panel"
import { CliTraceabilityPanel } from "@/components/analysis/cli-traceability-panel"
import { FormatResults } from "@/components/analysis/format-results"
import { getFormatSpec, resolveFormatId } from "@/lib/formats"
import { CollabPresenceBar } from "@/components/collab/collab-presence-bar"
import { useCollabDocument } from "@/lib/collab/use-collab-document"
import * as React from "react"

const TaskInspectorDialog = dynamic(() => import("@/components/analysis/task-inspector-dialog").then(mod => mod.TaskInspectorDialog))
const DFDGenerationDialog = dynamic(() => import("@/components/analysis/dfd-generation-dialog").then(mod => mod.DFDGenerationDialog))
const ShareProjectDialog = dynamic(() => import("@/components/collab/share-project-dialog").then(mod => mod.ShareProjectDialog))
const ReviewCommentsSheet = dynamic(() => import("@/components/collab/review-comments-sheet").then(mod => mod.ReviewCommentsSheet))

const ResultsTabs = dynamic(() => import("@/components/results-tabs").then(mod => mod.ResultsTabs), {
    loading: () => <div className="h-[600px] w-full bg-muted/5 animate-pulse" />
})
const KnowledgeGraphTab = dynamic(() => import("@/components/analysis/tabs/knowledge-graph-tab").then(mod => mod.KnowledgeGraphTab), {
    loading: () => <div className="h-[500px] w-full bg-muted/5 animate-pulse" />
})
const VersionTimeline = dynamic(() => import("@/components/version-timeline").then(mod => mod.VersionTimeline), {
    loading: () => <div className="h-20 w-full bg-muted/5 animate-pulse" />
})
const RecyclingPanel = dynamic(() => import("@/components/analysis/recycling-panel").then(mod => mod.RecyclingPanel))

interface DocumentCanvasProps {
    analysis: Analysis
    analysisId: string
    token: string
    currentUserId?: string | null
    onClose?: () => void
    onDiagramEditChange?: (isEditing: boolean) => void
    onRefresh?: () => void
    onNavigate: (id: string) => void
    onAccessRevoked?: () => void
    isFinalizing: boolean
    onFinalize: (expectedContentRevision?: number) => void | Promise<void>
    onImproveClick: () => void
    onOpenChat?: () => void
    className?: string
}

export function DocumentCanvas({
    analysis,
    analysisId,
    token,
    currentUserId = null,
    onClose,
    onDiagramEditChange,
    onRefresh,
    onNavigate,
    onAccessRevoked,
    isFinalizing,
    onFinalize,
    onImproveClick,
    className,
}: DocumentCanvasProps) {
    const authFetch = useAuthFetch()
    const [isInspectorOpen, setIsInspectorOpen] = React.useState(false)
    const [isDfdOpen, setIsDfdOpen] = React.useState(false)
    const [isShareOpen, setIsShareOpen] = React.useState(false)
    const [isCommentsOpen, setIsCommentsOpen] = React.useState(false)
    const [openCommentsCount, setOpenCommentsCount] = React.useState(0)
    const [isPdfExporting, setIsPdfExporting] = React.useState(false)
    const [formatSectionView, setFormatSectionView] = React.useState<"spec" | "graph">("spec")
    const isPdfExportingRef = React.useRef(false)

    const collab = useCollabDocument({
        analysisId,
        token,
        authFetch,
        enabled: Boolean(token && analysis.id && analysis.status === "COMPLETED"),
        baseAnalysis: analysis,
        onHeadChanged: (newAnalysisId) => {
            toast.info("A newer version of this analysis was created.", {
                action: {
                    label: "Open latest",
                    onClick: () => onNavigate(newAnalysisId),
                },
            })
        },
        onFinalized: () => {
            toast.info("This document was finalized and is now read-only.")
            onRefresh?.()
        },
        onAccessRevoked: () => {
            toast.error("Your access to this project was revoked.")
            onAccessRevoked?.()
        },
        onErrorMessage: (message) => toast.error(message),
    })

    const liveAnalysis: Analysis = React.useMemo(
        () => ({
            ...analysis,
            ...collab.liveResult,
            id: analysis.id,
            version: analysis.version,
            projectId: analysis.projectId,
            rootId: analysis.rootId,
            parentId: analysis.parentId,
            isFinalized: collab.isFinalized,
            metadata: analysis.metadata,
        }),
        [analysis, collab.liveResult, collab.isFinalized],
    )

    const nativeFormatId = resolveFormatId(liveAnalysis)
    const nativeSpec = getFormatSpec(nativeFormatId)
    const reviewSections = React.useMemo(
        () =>
            nativeSpec.sections.length > 0
                ? nativeSpec.sections.map((s) => ({
                    id: s.id,
                    label: s.number ? `${s.number}. ${s.title}` : s.title,
                }))
                : [{ id: "general", label: "General" }],
        [nativeSpec],
    )
    const projectTitle = liveAnalysis.projectTitle || liveAnalysis.title || "Project_Context"
    const existingDfd =
        liveAnalysis.appendices?.analysisModels?.dataFlowDiagram ||
        liveAnalysis.resultJson?.appendices?.analysisModels?.dataFlowDiagram ||
        null
    const existingDfdLevels = React.useMemo(
        () => normalizeDfdLevels(existingDfd as DFDInput | string | null | undefined),
        [existingDfd]
    )
    const hasExistingDfd = existingDfdLevels.length > 0
    const dfdMaxLevelLabel = hasExistingDfd
        ? `L0–L${existingDfdLevels[existingDfdLevels.length - 1]?.level ?? 0}`
        : null

    const canFinalizeDoc = collab.role === "OWNER" && !collab.isFinalized

    const saveTextExport = async (
        build: () => Promise<{ content: string; filename: string }>,
        mimeType: string,
        successLabel: string,
        errorLabel: string,
    ) => {
        try {
            await collab.flushNow()
            const { saveAs } = await import("file-saver")
            const { content, filename } = await build()
            saveAs(new Blob([content], { type: mimeType }), filename)
            toast.success(`${nativeSpec.name} ${successLabel} downloaded`)
        } catch (err) {
            console.error(`${successLabel} Export Failed`, err)
            toast.error(errorLabel)
        }
    }

    return (
        <div className={cn("flex flex-col h-full bg-background", className)}>
            {/* Toolbar — every action here operates on the document itself, so it lives
                with the document rather than in the outer page chrome. */}
            <div className="border-b border-foreground/10 px-4 sm:px-6 py-1.5 flex items-center justify-between gap-3 shrink-0 bg-muted/5">
                <div className="flex items-center gap-2">
                    <Button
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs gap-1.5 border-foreground/20 hover:bg-foreground/5 rounded-full"
                        onClick={() => setIsDfdOpen(true)}
                        disabled={!collab.canEdit && !hasExistingDfd}
                    >
                        <Network className="h-3.5 w-3.5 text-muted-foreground" />
                        <span>{hasExistingDfd ? "DFD Explorer" : "Generate DFD"}</span>
                        {dfdMaxLevelLabel && (
                            <span className="font-mono text-[10px] text-muted-foreground border-l border-foreground/15 pl-1.5">
                                {dfdMaxLevelLabel}
                            </span>
                        )}
                    </Button>

                    <CollabPresenceBar
                        peers={collab.peers}
                        currentUserId={currentUserId}
                        syncStatus={collab.syncStatus}
                        role={collab.role}
                        hasUnsyncedChanges={collab.hasUnsyncedChanges}
                        canEdit={collab.canEdit}
                        canUndo={collab.canUndo}
                        canRedo={collab.canRedo}
                        onUndo={collab.undo}
                        onRedo={collab.redo}
                        showShare={Boolean(analysis.projectId)}
                        onOpenShare={() => setIsShareOpen(true)}
                    />
                </div>

                <div className="flex items-center gap-1 shrink-0">
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setIsInspectorOpen(true)}
                        aria-label="Execution Inspector"
                        title="Task & Execution Inspector"
                    >
                        <Activity className="h-4 w-4 text-emerald-500" />
                    </Button>

                    <Button
                        variant="ghost"
                        size="icon"
                        className="relative"
                        onClick={() => setIsCommentsOpen(true)}
                        aria-label="Review threads"
                        title="Review threads"
                    >
                        <MessageSquare className="h-4 w-4" />
                        {openCommentsCount > 0 && (
                            <span
                                data-testid="open-comments-badge"
                                className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-medium flex items-center justify-center"
                            >
                                {openCommentsCount > 99 ? "99+" : openCommentsCount}
                            </span>
                        )}
                    </Button>

                    {analysis.rootId && (
                        <Sheet>
                            <SheetTrigger asChild>
                                <Button variant="ghost" size="icon" aria-label="Version history" title="Version history">
                                    <History className="h-4 w-4" />
                                </Button>
                            </SheetTrigger>
                            <SheetContent className="w-[400px] sm:w-[540px] p-0 flex flex-col h-full">
                                <SheetHeader className="px-6 py-4 border-b shrink-0">
                                    <SheetTitle>Project History</SheetTitle>
                                </SheetHeader>
                                <div className="flex-1 min-h-0 overflow-hidden">
                                    <VersionTimeline
                                        rootId={analysis.rootId}
                                        currentId={analysisId}
                                        className="border-0 bg-transparent"
                                        hideHeader={true}
                                    />
                                </div>
                            </SheetContent>
                        </Sheet>
                    )}

                    <Sheet>
                        <SheetTrigger asChild>
                            <Button variant="ghost" size="icon" disabled={!collab.canEdit} aria-label="Recycling" title="Knowledge recycling">
                                <Zap className="h-4 w-4 text-amber-500" />
                            </Button>
                        </SheetTrigger>
                        <SheetContent className="w-[400px] sm:w-[500px] p-6">
                            <SheetHeader className="mb-6">
                                <SheetTitle>Knowledge Recycling</SheetTitle>
                            </SheetHeader>
                            <RecyclingPanel
                                onApply={async (content: string | Record<string, unknown>) => {
                                    const loadingToast = toast.loading("Applying recycled requirement...");
                                    try {
                                        const flushed = await collab.flushNow();
                                        const newFeature = (typeof content === 'string'
                                            ? { name: "Recycled Feature", description: content, functionalRequirements: [] }
                                            : content) as unknown as SystemFeature;

                                        const updatedFeatures: SystemFeature[] = [...(liveAnalysis.systemFeatures || []), newFeature];

                                        const updatedData = await updateAnalysis(analysisId, token, {
                                            systemFeatures: updatedFeatures,
                                            expectedContentRevision: flushed.contentRevision,
                                            skipAlignment: true,
                                        });

                                        toast.success("Requirement applied! Switching to new version...", { id: loadingToast });
                                        onNavigate(updatedData.data.id);
                                    } catch (e) {
                                        console.error(e);
                                        toast.error("Failed to apply requirement", { id: loadingToast });
                                    }
                                }}
                            />
                        </SheetContent>
                    </Sheet>

                    <Button variant="ghost" size="icon" onClick={onImproveClick} disabled={!collab.canEdit} aria-label="Improve SRS" title="Improve SRS">
                        <Sparkles className="h-4 w-4 text-amber-500" />
                    </Button>

                    <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="icon" aria-label="Export" title="Export">
                                <Download className="h-4 w-4" />
                            </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-64">
                            <DropdownMenuLabel className="text-xs text-muted-foreground">
                                Format: {nativeSpec.name}
                            </DropdownMenuLabel>
                            <DropdownMenuItem
                                disabled={isPdfExporting}
                                onClick={async () => {
                                    if (isPdfExportingRef.current) return;
                                    isPdfExportingRef.current = true;
                                    setIsPdfExporting(true);
                                    const loading = toast.loading(`Compiling ${nativeSpec.name} LaTeX to PDF...`);
                                    try {
                                        await collab.flushNow();
                                        const [{ saveAs }, { exportSrsToPdf }] = await Promise.all([
                                            import("file-saver"),
                                            import("@/lib/srs-export"),
                                        ]);
                                        const { blob, filename } = await exportSrsToPdf(liveAnalysis, projectTitle, nativeFormatId, {
                                            token,
                                            authFetch,
                                        });
                                        saveAs(blob, filename);
                                        toast.success(`${nativeSpec.name} PDF downloaded`, { id: loading });
                                    } catch (err) {
                                        console.error("SRS PDF Export Failed", err);
                                        const msg = err instanceof Error ? err.message : "Failed to compile PDF from LaTeX";
                                        toast.error(msg, { id: loading });
                                    } finally {
                                        isPdfExportingRef.current = false;
                                        setIsPdfExporting(false);
                                    }
                                }}
                            >
                                Download PDF ({nativeSpec.name})
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={async () => {
                                    const loading = toast.loading(`Generating ${nativeSpec.name} document...`);
                                    try {
                                        await collab.flushNow();
                                        const [{ saveAs }, { exportSrsToDocx }] = await Promise.all([
                                            import("file-saver"),
                                            import("@/lib/srs-export"),
                                        ]);
                                        const { blob, filename } = await exportSrsToDocx(liveAnalysis, projectTitle, nativeFormatId);
                                        saveAs(blob, filename);
                                        toast.success(`${nativeSpec.name} document downloaded`, { id: loading });
                                    } catch (err) {
                                        console.error("SRS Word Export Failed", err);
                                        toast.error("Failed to generate Word document", { id: loading });
                                    }
                                }}
                            >
                                Download Word (.docx)
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => saveTextExport(
                                    async () => {
                                        const { exportSrsToMarkdown } = await import("@/lib/srs-export");
                                        const { text, filename } = exportSrsToMarkdown(liveAnalysis, projectTitle, nativeFormatId);
                                        return { content: text, filename };
                                    },
                                    "text/markdown;charset=utf-8",
                                    "Markdown",
                                    "Failed to generate Markdown document",
                                )}
                            >
                                Download Markdown (.md)
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => saveTextExport(
                                    async () => {
                                        const { exportSrsToLatex } = await import("@/lib/srs-export");
                                        const { tex, filename } = exportSrsToLatex(liveAnalysis, projectTitle, nativeFormatId);
                                        return { content: tex, filename };
                                    },
                                    "application/x-tex;charset=utf-8",
                                    "LaTeX (.tex)",
                                    "Failed to generate LaTeX document",
                                )}
                            >
                                Download LaTeX (.tex)
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={async () => {
                                    try {
                                        await collab.flushNow();
                                        const { exportSrsToLatex, openInOverleaf } = await import("@/lib/srs-export");
                                        const { tex, filename } = exportSrsToLatex(liveAnalysis, projectTitle, nativeFormatId);
                                        openInOverleaf(tex, filename);
                                        toast.success(`Opening ${nativeSpec.name} in Overleaf...`);
                                    } catch (err) {
                                        console.error("Overleaf launch failed", err);
                                        toast.error("Failed to open project in Overleaf");
                                    }
                                }}
                            >
                                Open in Overleaf ↗
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => saveTextExport(
                                    async () => {
                                        const { exportSrsToTypst } = await import("@/lib/srs-export");
                                        const { typ, filename } = exportSrsToTypst(liveAnalysis, projectTitle, nativeFormatId);
                                        return { content: typ, filename };
                                    },
                                    "text/plain;charset=utf-8",
                                    "Typst",
                                    "Failed to generate Typst document",
                                )}
                            >
                                Download Typst (.typ)
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => {
                                window.print();
                            }}>
                                Print Page
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                disabled={isPdfExporting}
                                onClick={async () => {
                                    if (isPdfExportingRef.current) return;
                                    isPdfExportingRef.current = true;
                                    setIsPdfExporting(true);
                                    try {
                                        await collab.flushNow();
                                        toast.info("Generating bundle...");
                                        const { downloadBundle } = await import("@/lib/export-utils");
                                        await downloadBundle(liveAnalysis, projectTitle, token, authFetch);
                                        toast.success("Bundle downloaded successfully");
                                    } catch (err) {
                                        console.error("Bundle Export Failed", err);
                                        toast.error("Failed to generate Download Bundle");
                                    } finally {
                                        isPdfExportingRef.current = false;
                                        setIsPdfExporting(false);
                                    }
                                }}
                            >
                                Download Complete Bundle (.zip)
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>

                    <AlertDialog>
                        <AlertDialogTrigger asChild>
                            <Button
                                variant={collab.isFinalized ? "outline" : "default"}
                                size="sm"
                                className={cn(
                                    "gap-2 rounded-full ml-1",
                                    collab.isFinalized
                                        ? "border-green-500/30 text-green-600 bg-green-500/5 hover:bg-green-500/10"
                                        : "bg-foreground text-background hover:bg-foreground/90"
                                )}
                                disabled={isFinalizing || !canFinalizeDoc}
                                title={collab.role !== "OWNER" ? "Only the project owner can finalize this SRS" : undefined}
                            >
                                {isFinalizing ? <Loader2 className="h-4 w-4 animate-spin" /> :
                                    collab.isFinalized ? (
                                        <>
                                            <Database className="h-4 w-4" />
                                            Finalized
                                        </>
                                    ) : "Finalize"}
                            </Button>
                        </AlertDialogTrigger>

                        {canFinalizeDoc && (
                            <AlertDialogContent>
                                <AlertDialogHeader>
                                    <AlertDialogTitle>Finalize SRS analysis?</AlertDialogTitle>
                                    <AlertDialogDescription>
                                        Once you finalize, you cannot edit or &quot;Improve&quot; this specific SRS version again.
                                        Further changes will require performing a separate analysis.
                                    </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                                    <AlertDialogAction
                                        onClick={async () => {
                                            const { contentRevision } = await collab.flushNow();
                                            await onFinalize(contentRevision);
                                        }}
                                        className="bg-foreground hover:bg-foreground/90 text-background"
                                    >
                                        Yes, finalize
                                    </AlertDialogAction>
                                </AlertDialogFooter>
                            </AlertDialogContent>
                        )}
                    </AlertDialog>

                    {onClose && (
                        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close document">
                            <X className="h-4 w-4" />
                        </Button>
                    )}
                </div>
            </div>

            <div className="flex-1 overflow-y-auto">
                <div className="flex flex-col gap-2 w-full max-w-5xl mx-auto">
                    {collab.hasRecoveryDraft && (
                        <div className="mx-4 sm:mx-6 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200">
                            <span>
                                You have unsynced local edits from an earlier document baseline.
                            </span>
                            <div className="flex items-center gap-2">
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    className="h-7 px-2.5 text-xs"
                                    onClick={collab.reapplyRecoveryDraft}
                                >
                                    Reapply local edits
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2.5 text-xs"
                                    onClick={collab.discardRecoveryDraft}
                                >
                                    Discard
                                </Button>
                            </div>
                        </div>
                    )}
                    {/* Print-only executive cover page */}
                    <PrintCoverPage analysis={liveAnalysis} title={projectTitle} />

                    {liveAnalysis.metadata?.ragSources && liveAnalysis.metadata.ragSources.length > 0 && (
                        <div className="px-4 sm:px-6 pt-2">
                            <SourcesPanel sources={liveAnalysis.metadata.ragSources} />
                        </div>
                    )}
                    {liveAnalysis.metadata?.cliTraceability?.groups && liveAnalysis.metadata.cliTraceability.groups.length > 0 && (
                        <div id="cli-traceability-section" className="px-4 sm:px-6">
                            <CliTraceabilityPanel traceability={liveAnalysis.metadata.cliTraceability} />
                        </div>
                    )}
                    <ErrorBoundary name="Results View">
                        {nativeFormatId === "ieee830" ? (
                            <ResultsTabs
                                data={liveAnalysis}
                                collabDoc={collab.doc}
                                collabRevision={collab.contentRevision}
                                canEdit={collab.canEdit}
                                onFlushCollab={collab.flushNow}
                                onFocusSection={collab.setActiveSection}
                                onDiagramEditChange={onDiagramEditChange}
                                onRefresh={onRefresh}
                            />
                        ) : (
                            <div className="space-y-4">
                                <div className="sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-foreground/10 px-4 sm:px-6 py-2 flex items-center justify-between gap-3">
                                    <div className="inline-flex items-center gap-1 rounded-lg bg-muted/50 p-1">
                                        <button
                                            type="button"
                                            onClick={() => setFormatSectionView("spec")}
                                            aria-pressed={formatSectionView === "spec"}
                                            className={cn(
                                                "px-3 py-1 rounded-md text-xs font-medium transition-colors",
                                                formatSectionView === "spec"
                                                    ? "bg-background text-foreground shadow-xs"
                                                    : "text-muted-foreground hover:text-foreground"
                                            )}
                                        >
                                            Specification
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setFormatSectionView("graph")}
                                            aria-pressed={formatSectionView === "graph"}
                                            className={cn(
                                                "px-3 py-1 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5",
                                                formatSectionView === "graph"
                                                    ? "bg-background text-foreground shadow-xs"
                                                    : "text-muted-foreground hover:text-foreground"
                                            )}
                                        >
                                            <Network className="h-3.5 w-3.5" />
                                            Knowledge Graph
                                        </button>
                                    </div>
                                    <span className="hidden sm:inline font-mono text-[10px] text-muted-foreground/70 uppercase tracking-widest">
                                        {nativeSpec.name}
                                    </span>
                                </div>
                                {formatSectionView === "spec" ? (
                                    <FormatResults
                                        spec={nativeSpec}
                                        data={liveAnalysis as unknown as Record<string, unknown>}
                                        collabDoc={collab.doc}
                                        canEdit={collab.canEdit}
                                        peers={collab.peers}
                                        onFocusSection={collab.setActiveSection}
                                    />
                                ) : (
                                    <div className="px-4 sm:px-6 pb-10">
                                        <KnowledgeGraphTab
                                            projectId={analysis.projectId || ""}
                                            analysisId={analysisId}
                                            canEdit={collab.canEdit}
                                        />
                                    </div>
                                )}
                            </div>
                        )}
                    </ErrorBoundary>
                </div>
            </div>

            {/* Task & Manufacturing Execution Inspector */}
            {isInspectorOpen && (
                <TaskInspectorDialog
                    analysis={liveAnalysis}
                    open={isInspectorOpen}
                    onOpenChange={setIsInspectorOpen}
                />
            )}

            {/* DFD Generator Dialog — mounted lazily so JSON.stringify never runs on every document render */}
            {isDfdOpen && (
                <DFDGenerationDialog
                    projectName={projectTitle.slice(0, 200)}
                    description={(liveAnalysis.inputText || projectTitle || "System requirements").slice(0, 10000)}
                    srsContent={JSON.stringify(liveAnalysis.resultJson || liveAnalysis)}
                    settings={liveAnalysis.metadata?.promptSettings as { modelProvider?: string; modelName?: string } | undefined}
                    initialData={
                        (liveAnalysis.appendices?.analysisModels?.dataFlowDiagram ||
                            liveAnalysis.resultJson?.appendices?.analysisModels?.dataFlowDiagram ||
                            null) as import("@/components/DFDViewer").DFDInput | null
                    }
                    canSave={collab.canEdit && !collab.isFinalized}
                    onSave={async (newDfdInput) => {
                        const existingAppendices =
                            liveAnalysis.appendices || liveAnalysis.resultJson?.appendices
                        const existingDfd = existingAppendices?.analysisModels?.dataFlowDiagram
                        const mergedDfd = {
                            ...(typeof existingDfd === "object" && existingDfd !== null ? existingDfd : {}),
                            ...newDfdInput,
                            caption: "Data Flow Diagram",
                        }
                        await updateAnalysis(
                            analysisId,
                            token,
                            {
                                appendices: {
                                    ...existingAppendices,
                                    analysisModels: {
                                        ...existingAppendices?.analysisModels,
                                        dataFlowDiagram: mergedDfd,
                                    },
                                },
                                skipAlignment: true,
                                inPlace: true,
                            },
                            authFetch
                        )
                        onRefresh?.()
                    }}
                    open={isDfdOpen}
                    onOpenChange={setIsDfdOpen}
                    trigger={null}
                />
            )}

            {analysis.projectId && isShareOpen && (
                <ShareProjectDialog
                    projectId={analysis.projectId}
                    projectName={projectTitle}
                    token={token}
                    authFetch={authFetch}
                    open={isShareOpen}
                    onOpenChange={setIsShareOpen}
                />
            )}

            <ReviewCommentsSheet
                open={isCommentsOpen}
                onOpenChange={setIsCommentsOpen}
                analysisId={analysisId}
                token={token}
                authFetch={authFetch}
                enabled={Boolean(token && analysis.id && analysis.status === "COMPLETED")}
                currentUserId={currentUserId}
                role={collab.role}
                canEdit={collab.canEdit}
                isFinalized={collab.isFinalized}
                docEpoch={collab.docEpoch}
                commentsVersion={collab.commentsVersion}
                sections={reviewSections}
                onOpenCountChange={setOpenCommentsCount}
            />
        </div>
    )
}
