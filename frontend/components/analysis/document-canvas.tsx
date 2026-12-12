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
import { Download, Sparkles, Database, Loader2, X, History, Zap, Activity, Network, MessageSquare, Table2, UploadCloud, AlertTriangle } from "lucide-react"
import { getAnalysisQualityState } from "@/lib/analysis-quality"
import { apiUrl, readApiJson, SUITE_ENDPOINTS } from "@/lib/org-api"
import dynamic from "next/dynamic"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { useAuthFetch } from "@/lib/hooks"
import { PrintCoverPage } from "@/components/analysis/print-cover-page"
import { updateAnalysis } from "@/lib/analysis-api"
import type { Analysis, SystemFeature } from "@/types/analysis"
import { ErrorBoundary } from "@/components/error-boundary"
import { SourcesPanel } from "@/components/analysis/sources-panel"
import { CliTraceabilityPanel } from "@/components/analysis/cli-traceability-panel"
import { FormatResults } from "@/components/analysis/format-results"
import { resolveFormatId, resolveFormatSpec } from "@/lib/formats"
import { CollabPresenceBar } from "@/components/collab/collab-presence-bar"
import { ConnectedSuiteStrip } from "@/components/suites/connected-suite-strip"
import { useCollabDocument } from "@/lib/collab/use-collab-document"
import * as React from "react"

const TaskInspectorDialog = dynamic(() => import("@/components/analysis/task-inspector-dialog").then(mod => mod.TaskInspectorDialog))
const ShareProjectDialog = dynamic(() => import("@/components/collab/share-project-dialog").then(mod => mod.ShareProjectDialog))
const ReviewCommentsSheet = dynamic(() => import("@/components/collab/review-comments-sheet").then(mod => mod.ReviewCommentsSheet))

const ResultsTabs = dynamic(() => import("@/components/results-tabs").then(mod => mod.ResultsTabs), {
    loading: () => <div className="h-[600px] w-full bg-muted/5 animate-pulse" />
})
const KnowledgeGraphTab = dynamic(() => import("@/components/analysis/tabs/knowledge-graph-tab").then(mod => mod.KnowledgeGraphTab), {
    loading: () => <div className="h-[500px] w-full bg-muted/5 animate-pulse" />
})
const SpreadsheetGridView = dynamic(() => import("@/components/analysis/spreadsheet-grid-view").then(mod => mod.SpreadsheetGridView), {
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
    organizationId?: string | null
    orgSlug?: string | null
    onOpenSuiteHref?: (href: string) => void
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
    organizationId = null,
    orgSlug = null,
    onOpenSuiteHref,
    className,
}: DocumentCanvasProps) {
    const authFetch = useAuthFetch()
    const [isInspectorOpen, setIsInspectorOpen] = React.useState(false)
    const [isShareOpen, setIsShareOpen] = React.useState(false)
    const [isCommentsOpen, setIsCommentsOpen] = React.useState(false)
    const [openCommentsCount, setOpenCommentsCount] = React.useState(0)
    const [isPdfExporting, setIsPdfExporting] = React.useState(false)
    const [formatSectionView, setFormatSectionView] = React.useState<"spec" | "spreadsheet" | "matrix" | "graph">("spec")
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
    const nativeSpec = resolveFormatSpec(liveAnalysis as unknown as { formatId?: string; formatSpecSnapshot?: import("@/lib/formats/types").FormatSpec })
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
            <div className="no-print border-b border-foreground/10 px-4 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-3 shrink-0 bg-muted/5">
                <div className="flex items-center gap-2">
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

                <div data-testid="document-actions" className="ml-auto flex flex-wrap items-center justify-end gap-1">
                    <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setIsInspectorOpen(true)}
                        aria-label="Document details"
                        title="Document details"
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

                    <Sheet>
                        <SheetTrigger asChild>
                            <Button
                                variant="ghost"
                                size="icon"
                                disabled={!collab.canEdit}
                                aria-label="Update from Excel or Change Request"
                                title="Merge Excel / Change Request"
                            >
                                <UploadCloud className="h-4 w-4 text-emerald-600" />
                            </Button>
                        </SheetTrigger>
                        <SheetContent className="w-[420px] sm:w-[540px] p-6 overflow-y-auto">
                            <SheetHeader className="mb-5">
                                <SheetTitle>Update Specification (v{analysis.version})</SheetTitle>
                            </SheetHeader>
                            <UpdateFromSourceForm
                                analysisId={analysisId}
                                authFetch={authFetch}
                                onFlushCollab={collab.flushNow}
                                onUpdated={(nextId) => {
                                    onRefresh?.();
                                    if (nextId !== analysisId) onNavigate(nextId);
                                }}
                            />
                        </SheetContent>
                    </Sheet>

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
                                        const [{ saveAs }, { exportSrsToPdf, buildSuiteExportLineage }] = await Promise.all([
                                            import("file-saver"),
                                            import("@/lib/srs-export"),
                                        ]);
                                        let suiteContext;
                                        if (liveAnalysis.suiteId) {
                                            try {
                                                const sRes = await authFetch(SUITE_ENDPOINTS.detail(liveAnalysis.suiteId));
                                                if (sRes.ok) {
                                                    const sData = await readApiJson<{ suite: import("@/components/suites/types").SuiteDetail }>(sRes);
                                                    suiteContext = buildSuiteExportLineage(sData.suite, liveAnalysis.suiteSlotKey, liveAnalysis.id);
                                                }
                                            } catch {
                                                // proceed without suite context
                                            }
                                        }
                                        const { blob, filename } = await exportSrsToPdf(liveAnalysis, projectTitle, nativeFormatId, {
                                            token,
                                            authFetch,
                                            version: liveAnalysis.version,
                                            ...(suiteContext ? { suiteContext } : {}),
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
                            <DropdownMenuLabel className="text-[10px] font-mono uppercase text-muted-foreground">
                                Spreadsheets &amp; ALM Interchange
                            </DropdownMenuLabel>
                            <DropdownMenuItem
                                onClick={async () => {
                                    const loading = toast.loading("Building multi-sheet Excel workbook...");
                                    try {
                                        await collab.flushNow();
                                        const [{ saveAs }, { exportSrsToExcel }] = await Promise.all([
                                            import("file-saver"),
                                            import("@/lib/srs-export"),
                                        ]);
                                        const { blob, filename } = exportSrsToExcel(liveAnalysis, projectTitle, nativeFormatId);
                                        saveAs(blob, filename);
                                        toast.success("Excel workbook (.xlsx) downloaded", { id: loading });
                                    } catch (err) {
                                        console.error("Excel Export Failed", err);
                                        toast.error("Failed to generate Excel workbook", { id: loading });
                                    }
                                }}
                            >
                                Download Excel Workbook (.xlsx)
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => saveTextExport(
                                    async () => {
                                        const { exportSrsToCsv } = await import("@/lib/srs-export");
                                        const { text, filename } = exportSrsToCsv(liveAnalysis, projectTitle, nativeFormatId);
                                        return { content: text, filename };
                                    },
                                    "text/csv;charset=utf-8",
                                    "CSV",
                                    "Failed to generate CSV file",
                                )}
                            >
                                Download CSV Table (.csv)
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => saveTextExport(
                                    async () => {
                                        const { exportSrsToReqIf } = await import("@/lib/srs-export");
                                        const { xml, filename } = exportSrsToReqIf(liveAnalysis, projectTitle, nativeFormatId);
                                        return { content: xml, filename };
                                    },
                                    "application/xml;charset=utf-8",
                                    "ReqIF",
                                    "Failed to generate ReqIF export",
                                )}
                            >
                                Download ReqIF 1.2 (.reqif)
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
                            {liveAnalysis.suiteId && (
                                <>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuLabel className="text-xs text-muted-foreground">
                                        Connected Suite
                                    </DropdownMenuLabel>
                                    <DropdownMenuItem
                                        disabled={isPdfExporting}
                                        onClick={async () => {
                                            if (isPdfExportingRef.current || !liveAnalysis.suiteId) return;
                                            isPdfExportingRef.current = true;
                                            setIsPdfExporting(true);
                                            const loading = toast.loading("Compiling Combined Suite Master Dossier PDF...");
                                            try {
                                                await collab.flushNow();
                                                const sRes = await authFetch(SUITE_ENDPOINTS.detail(liveAnalysis.suiteId));
                                                const sData = await readApiJson<{ suite: import("@/components/suites/types").SuiteDetail }>(sRes);
                                                const [{ saveAs }, { exportCombinedSuiteDossierPdf }] = await Promise.all([
                                                    import("file-saver"),
                                                    import("@/lib/srs-export/suite-pdf-export"),
                                                ]);
                                                const { blob, filename } = await exportCombinedSuiteDossierPdf(sData.suite, {
                                                    token,
                                                    authFetch,
                                                });
                                                saveAs(blob, filename);
                                                toast.success("Master Suite Dossier PDF downloaded", { id: loading });
                                            } catch (err) {
                                                toast.error(err instanceof Error ? err.message : "Failed to compile Master Suite Dossier", { id: loading });
                                            } finally {
                                                isPdfExportingRef.current = false;
                                                setIsPdfExporting(false);
                                            }
                                        }}
                                    >
                                        Download Master Suite Dossier (.pdf)
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                        disabled={isPdfExporting}
                                        onClick={async () => {
                                            if (isPdfExportingRef.current || !liveAnalysis.suiteId) return;
                                            isPdfExportingRef.current = true;
                                            setIsPdfExporting(true);
                                            const loading = toast.loading("Compiling all suite PDFs into ZIP...");
                                            try {
                                                await collab.flushNow();
                                                const sRes = await authFetch(SUITE_ENDPOINTS.detail(liveAnalysis.suiteId));
                                                const sData = await readApiJson<{ suite: import("@/components/suites/types").SuiteDetail }>(sRes);
                                                const [{ saveAs }, { exportSuiteAllPdfsZip }] = await Promise.all([
                                                    import("file-saver"),
                                                    import("@/lib/srs-export/suite-pdf-export"),
                                                ]);
                                                const { blob, filename, fileCount } = await exportSuiteAllPdfsZip(sData.suite, {
                                                    token,
                                                    authFetch,
                                                });
                                                saveAs(blob, filename);
                                                toast.success(`Downloaded ${fileCount} suite PDFs + Cross-Doc RTM`, { id: loading });
                                            } catch (err) {
                                                toast.error(err instanceof Error ? err.message : "Failed to export suite PDFs ZIP", { id: loading });
                                            } finally {
                                                isPdfExportingRef.current = false;
                                                setIsPdfExporting(false);
                                            }
                                        }}
                                    >
                                        Download All Suite PDFs (.zip)
                                    </DropdownMenuItem>
                                </>
                            )}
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
                                    <AlertDialogTitle>Finalize document baseline?</AlertDialogTitle>
                                    <AlertDialogDescription>
                                        Once finalized, this specification version is locked against edits or regeneration.
                                        Further changes will create a new version.
                                    </AlertDialogDescription>
                                    <AlertDialogDescription>
                                        Finalized documents are indexed to help later drafts. SRA tries to remove email
                                        addresses, phone, card and ID numbers and IP addresses. Names stay. Check for
                                        anything you do not want indexed first.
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

            <ConnectedSuiteStrip
                analysis={liveAnalysis}
                token={token}
                organizationId={organizationId}
                documentHref={orgSlug ? (docId) => `/org/${orgSlug}/documents/${docId}` : (docId) => `/analysis/${docId}`}
                suiteHref={orgSlug ? (sId) => `/org/${orgSlug}/suites/${sId}` : (sId) => `/suites/${sId}`}
                onSuiteLinked={() => onRefresh?.()}
                onOpenSuiteHref={onOpenSuiteHref}
            />

            <div className="flex-1 overflow-y-auto">
                <div className="flex flex-col gap-2 w-full">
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

                    {(() => {
                        const qualityState = getAnalysisQualityState(liveAnalysis)
                        if (!qualityState.isNeedsWork) return null
                        return (
                            <div
                                role="status"
                                aria-label="Quality gate needs work"
                                className="mx-4 sm:mx-6 mt-3 rounded-lg border border-amber-500/50 bg-amber-50/90 dark:bg-amber-950/30 px-4 py-3 text-xs text-amber-950 dark:text-amber-200 space-y-2"
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 font-semibold">
                                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                                        <span>
                                            Needs work
                                            {typeof qualityState.qualityScore === "number" ? ` · Quality score ${qualityState.qualityScore}/100` : ""}
                                        </span>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="secondary"
                                            className="h-7 px-2.5 text-xs"
                                            onClick={() => setIsInspectorOpen(true)}
                                        >
                                            View details
                                        </Button>
                                        {!collab.isFinalized && (
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="outline"
                                                className="h-7 px-2.5 text-xs bg-background text-foreground border-amber-500/40 hover:bg-amber-100/60"
                                                onClick={onImproveClick}
                                            >
                                                Improve
                                            </Button>
                                        )}
                                    </div>
                                </div>
                                {qualityState.reasons.length > 0 && (
                                    <ul className="list-disc list-inside space-y-1 text-amber-950/90 dark:text-amber-100/90">
                                        {qualityState.reasons.map((reason, idx) => (
                                            <li key={idx}>{reason}</li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        )
                    })()}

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
                        {nativeFormatId === "ieee830" && formatSectionView === "spec" ? (
                            <div className="space-y-2">
                                <div className="px-4 sm:px-6 pt-3 flex items-center justify-end gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setFormatSectionView("spreadsheet")}
                                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border border-foreground/15 bg-muted/30 hover:bg-muted/60"
                                    >
                                        <Table2 className="h-3.5 w-3.5" /> Spreadsheet Grid
                                    </button>
                                </div>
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
                            </div>
                        ) : (
                            <div className="space-y-4">
                                <div className="no-print sticky top-0 z-10 bg-background/95 backdrop-blur-sm border-b border-foreground/10 px-4 sm:px-6 py-2 flex items-center justify-between gap-3">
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
                                            onClick={() => setFormatSectionView("spreadsheet")}
                                            aria-pressed={formatSectionView === "spreadsheet"}
                                            className={cn(
                                                "px-3 py-1 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5",
                                                formatSectionView === "spreadsheet"
                                                    ? "bg-background text-foreground shadow-xs"
                                                    : "text-muted-foreground hover:text-foreground"
                                            )}
                                        >
                                            <Table2 className="h-3.5 w-3.5" />
                                            Spreadsheet
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setFormatSectionView("matrix")}
                                            aria-pressed={formatSectionView === "matrix"}
                                            className={cn(
                                                "px-3 py-1 rounded-md text-xs font-medium transition-colors",
                                                formatSectionView === "matrix"
                                                    ? "bg-background text-foreground shadow-xs"
                                                    : "text-muted-foreground hover:text-foreground"
                                            )}
                                        >
                                            Traceability Matrix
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
                                ) : formatSectionView === "spreadsheet" ? (
                                    <SpreadsheetGridView
                                        analysis={liveAnalysis}
                                        projectTitle={projectTitle}
                                        collabDoc={collab.doc}
                                        canEdit={collab.canEdit}
                                    />
                                ) : formatSectionView === "matrix" ? (
                                    <SpreadsheetGridView
                                        analysis={liveAnalysis}
                                        projectTitle={projectTitle}
                                        collabDoc={collab.doc}
                                        canEdit={collab.canEdit}
                                        matrixOnly={true}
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

            {/* Document details */}
            {isInspectorOpen && (
                <TaskInspectorDialog
                    analysis={liveAnalysis}
                    open={isInspectorOpen}
                    onOpenChange={setIsInspectorOpen}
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

interface MergeDiffSummary {
    added: Array<{ reqId: string; description?: string; sectionId?: string }>;
    modified: Array<{ reqId: string; field: string; before: string; after: string; sectionId?: string }>;
    unchangedCount: number;
    unapplied?: Array<{ reqId: string; field: string; reason: string }>;
}

function UpdateFromSourceForm({
    analysisId,
    authFetch,
    onFlushCollab,
    onUpdated,
}: {
    analysisId: string;
    authFetch: (url: string, init?: RequestInit) => Promise<Response>;
    onFlushCollab?: () => Promise<unknown>;
    onUpdated: (nextId: string) => void;
}) {
    const [tab, setTab] = React.useState<"merge" | "evolve">("merge");
    const [file, setFile] = React.useState<File | null>(null);
    const [changeRequest, setChangeRequest] = React.useState("");
    const [previewDiff, setPreviewDiff] = React.useState<MergeDiffSummary | null>(null);
    const [mergeNotice, setMergeNotice] = React.useState<string | null>(null);
    const [mergeError, setMergeError] = React.useState<string | null>(null);
    const [evolveError, setEvolveError] = React.useState<string | null>(null);
    const [busy, setBusy] = React.useState(false);

    const readBase64 = (f: File) =>
        new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                const raw = String(reader.result || "");
                const i = raw.indexOf(",");
                resolve(i >= 0 ? raw.slice(i + 1) : raw);
            };
            reader.onerror = () => reject(new Error("Could not read file"));
            reader.readAsDataURL(f);
        });

    const handleMerge = async (dryRun: boolean) => {
        if (!file) {
            toast.error("Select an edited .xlsx, .csv, .tsv, or .reqif file first");
            return;
        }
        setBusy(true);
        setMergeNotice(null);
        setMergeError(null);
        try {
            await onFlushCollab?.();
            const res = await authFetch(apiUrl(`/api/v1/analyze/${encodeURIComponent(analysisId)}/import-merge`), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    filename: file.name,
                    mimeType: file.type || null,
                    base64Data: await readBase64(file),
                    dryRun,
                }),
            });
            const data = await readApiJson<{
                preview?: boolean;
                unchanged?: boolean;
                diffSummary: MergeDiffSummary;
                analysis?: { id: string };
            }>(res);
            setPreviewDiff(data.diffSummary || null);
            if (dryRun) {
                if (data.unchanged) {
                    const msg = "No changes detected in uploaded file.";
                    setMergeNotice(msg);
                    toast.info(msg);
                } else {
                    toast.success("Diff preview calculated");
                }
            } else if (data.unchanged) {
                const msg = "No changes detected — no new version was created.";
                setMergeNotice(msg);
                toast.info(msg);
            } else if (data.analysis?.id) {
                const unappliedCount = data.diffSummary?.unapplied?.length || 0;
                toast.success(
                    unappliedCount > 0
                        ? `Merged spreadsheet edits into new version (${unappliedCount} unapplied)`
                        : "Merged spreadsheet edits into new version"
                );
                onUpdated(data.analysis.id);
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Spreadsheet merge failed";
            setMergeError(msg);
            toast.error(msg);
        } finally {
            setBusy(false);
        }
    };

    const handleEvolve = async () => {
        if (!changeRequest.trim()) {
            toast.error("Describe the change request to apply");
            return;
        }
        setBusy(true);
        setEvolveError(null);
        try {
            await onFlushCollab?.();
            const res = await authFetch(apiUrl(`/api/v1/analyze/${encodeURIComponent(analysisId)}/evolve`), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ changeRequest: changeRequest.trim() }),
            });
            const data = await readApiJson<{ analysis: { id: string } }>(res);
            toast.success("Created evolved specification version");
            onUpdated(data.analysis.id);
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Change request evolution failed";
            setEvolveError(msg);
            toast.error(msg);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="inline-flex rounded-lg bg-muted/50 p-1 w-full">
                <button
                    type="button"
                    onClick={() => setTab("merge")}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-md ${tab === "merge" ? "bg-background shadow-xs" : "text-muted-foreground"}`}
                >
                    Merge Excel / CSV / ReqIF
                </button>
                <button
                    type="button"
                    onClick={() => setTab("evolve")}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-md ${tab === "evolve" ? "bg-background shadow-xs" : "text-muted-foreground"}`}
                >
                    Change Request Delta
                </button>
            </div>

            {tab === "merge" ? (
                <div className="space-y-3">
                    <p className="text-xs text-muted-foreground">
                        Upload an edited Excel workbook (`.xlsx`), CSV, or ReqIF file. Matching rows update by Requirement ID into a clean `v+1` revision.
                    </p>
                    <input
                        type="file"
                        aria-label="Upload file to merge"
                        accept=".xlsx,.csv,.tsv,.reqif"
                        onChange={(e) => {
                            setFile(e.target.files?.[0] || null);
                            setPreviewDiff(null);
                            setMergeNotice(null);
                            setMergeError(null);
                        }}
                        className="block w-full text-xs text-muted-foreground file:mr-2 file:py-1.5 file:px-3 file:rounded file:border file:border-foreground/15 file:text-xs"
                    />
                    <div className="flex gap-2">
                        <Button type="button" variant="outline" size="sm" disabled={busy || !file} onClick={() => handleMerge(true)}>
                            Preview Diff
                        </Button>
                        <Button type="button" size="sm" disabled={busy || !file} onClick={() => handleMerge(false)}>
                            Merge as New Version
                        </Button>
                    </div>
                    {mergeError && (
                        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-700">
                            {mergeError}
                        </div>
                    )}
                    {mergeNotice && (
                        <div role="status" className="rounded-lg border border-foreground/15 bg-muted/30 p-3 text-xs text-muted-foreground">
                            {mergeNotice}
                        </div>
                    )}
                    {previewDiff && (
                        <div className="rounded-lg border border-foreground/15 p-3 text-xs space-y-1.5 bg-muted/20">
                            <div className="font-semibold">
                                +{previewDiff.added.length} added · {previewDiff.modified.length} modified · {previewDiff.unchangedCount} unchanged
                            </div>
                            {previewDiff.modified.slice(0, 5).map((m, idx) => (
                                <div key={idx} className="font-mono text-[11px] text-muted-foreground">
                                    {m.reqId} ({m.field}): &ldquo;{String(m.before ?? "").slice(0, 35)}&rdquo; → &ldquo;{String(m.after ?? "").slice(0, 35)}&rdquo;
                                </div>
                            ))}
                            {Array.isArray(previewDiff.unapplied) && previewDiff.unapplied.length > 0 && (
                                <div className="pt-1.5 border-t border-foreground/10 space-y-1">
                                    <div className="font-semibold text-amber-700 dark:text-amber-400">
                                        Unapplied ({previewDiff.unapplied.length})
                                    </div>
                                    {previewDiff.unapplied.map((u, idx) => (
                                        <div key={idx} className="font-mono text-[11px] text-amber-700 dark:text-amber-400">
                                            {u.reqId || "(unknown)"}{u.field ? ` (${u.field})` : ""}: {u.reason}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            ) : (
                <div className="space-y-3">
                    <p className="text-xs text-muted-foreground">
                        Describe scope changes or added requirements. Untouched IDs are preserved across versions.
                    </p>
                    <textarea
                        rows={5}
                        value={changeRequest}
                        onChange={(e) => {
                            setChangeRequest(e.target.value);
                            if (evolveError) setEvolveError(null);
                        }}
                        placeholder="e.g. Add URS-12 requiring SSO SAML login and update URS-3 timeout from 30s to 15s."
                        className="w-full px-3 py-2 text-xs rounded border border-foreground/15 bg-background"
                    />
                    {evolveError && (
                        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-700">
                            {evolveError}
                        </div>
                    )}
                    <Button type="button" size="sm" disabled={busy || !changeRequest.trim()} onClick={handleEvolve}>
                        Apply Change Request (v+1)
                    </Button>
                </div>
            )}
        </div>
    );
}
