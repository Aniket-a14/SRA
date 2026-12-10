"use client"

import { useEffect, useState, useCallback, useMemo } from "react"
import { useRouter, useParams } from "next/navigation"
import { useAuth } from "@/lib/auth-context"
import useSWR from "swr";
import { createAuthFetcher, swrOptions } from "@/lib/swr-utils";
import { useAnalysisProgress, useAuthFetch, useRevalidateOnRestore } from "@/lib/hooks";

import { Button } from "@/components/ui/button"
import { ArrowLeft, Sparkles, Save, MessageSquare, FileText } from "lucide-react"
import { updateAnalysis, runValidation, autoFixIssue, startAnalysis, finalizeAnalysis, resumeAnalysis } from "@/lib/analysis-api"
import type { Analysis, StartAnalysisInput } from "@/types/analysis"
import { SRSIntakeModel } from "@/types/srs-intake"
import { cn } from "@/lib/utils"
import { getAnalysisQualityState } from "@/lib/analysis-quality"

import { toast } from "sonner"
import { useLayer } from "@/lib/layer-context"
import { AnalysisLoading } from "@/components/analysis/analysis-loading"
import dynamic from "next/dynamic"
import { Skeleton } from "@/components/ui/skeleton"
import { getFailedAnalysisDraft, isActiveAnalysisStatus } from "@/lib/analysis-run-state"
import { ResumeWithModel } from "@/components/analysis/resume-with-model"

const DocumentCanvas = dynamic(() => import("@/components/analysis/document-canvas").then(mod => mod.DocumentCanvas), {
    loading: () => <div className="h-[600px] w-full bg-muted/5 animate-pulse" />
})
const AnalysisConversation = dynamic(() => import("@/components/analysis/analysis-conversation").then(mod => mod.AnalysisConversation), {
    loading: () => <div className="h-[400px] w-full bg-muted/5 animate-pulse" />
})
const ImprovementDialog = dynamic(() => import("@/components/improvement-dialog").then(mod => mod.ImprovementDialog))
const ValidationReport = dynamic(() => import("@/components/analysis/validation-report").then(mod => mod.ValidationReport))
const BaselineImpactBar = dynamic(() => import("@/components/analysis/baseline-impact-bar").then(mod => mod.BaselineImpactBar))

/**
 * The pre-generation sub-states, all of which render the same screen.
 *
 * DRAFT is not a separate "input step": the composer already collected the only two fields
 * that exist (name + description), so a distinct form layer could only re-ask for them. It
 * is also where a *failed* check leaves an analysis, which is exactly when the user needs to
 * see the failure rather than an unexplained blank form.
 */
const PRE_GENERATION_STATUSES = new Set(['DRAFT', 'VALIDATING', 'VALIDATED', 'NEEDS_FIX'])

function isBlockingValidationVerdict(verdict?: NonNullable<Analysis['metadata']>['validationResult'] | null): boolean {
    if (!verdict || verdict.validation_status === 'SERVICE_ERROR') return false;
    return verdict.validation_status === 'FAIL'
        || verdict.validation_status === 'CLARIFICATION_REQUIRED'
        || (verdict.clarification_questions?.length ?? 0) > 0
        || !!verdict.issues?.some((issue) => issue.severity === 'critical');
}

function hasAnalysisContent(data?: Analysis | null): boolean {
    if (!data) return false;
    const rec = data as unknown as Record<string, unknown>;
    return Boolean(
        data.formatId
        || data.introduction
        || data.systemFeatures?.length
        || rec.sections
        || (data.resultJson && Object.keys(data.resultJson).length > 5)
    );
}

export default function AnalysisDetailPage() {
    const params = useParams()
    const id = params?.id as string
    // Remount when the analysis changes. This screen keeps a lot of state that belongs to one
    // specific analysis — unsaved brief edits, validation findings, the chat/document toggle —
    // and navigating between two of them (proceeding to a run, or picking another from the
    // sidebar) reuses the component, so without this the next one opens showing the last
    // one's data. A key is the whole-component version of the reset, and cannot miss a field.
    return <AnalysisDetailContent key={id} />
}

function AnalysisDetailContent() {
    const params = useParams()
    const id = params?.id as string
    const router = useRouter()
    const { user, token, isLoading: authLoading } = useAuth()
    const authFetch = useAuthFetch()
    const swrFetcher = useMemo(() => createAuthFetcher(authFetch), [authFetch])
    const { unlockAndNavigate, unlockLayer, setLayer, setIsFinalized } = useLayer()

    const swrKey = useMemo(() => {
        if (!id || !token) return null;
        return [`${process.env.NEXT_PUBLIC_BACKEND_URL}/analyze/${id}?view=compact`, token] as const;
    }, [id, token]);

    const { data: analysis, error: swrError, mutate } = useSWR<Analysis>(
        swrKey,
        swrFetcher,
        {
            ...swrOptions,
            shouldRetryOnError: (err) => ![401, 403, 404].includes(err.status),
            errorRetryInterval: 3000,
            refreshInterval: (latestData) => {
                const status = (latestData?.status || '').toUpperCase();
                const metaStatus = (latestData?.metadata?.status || '').toUpperCase();

                if (isActiveAnalysisStatus(status)) return 3000;

                if (status === 'COMPLETED' || status === 'FAILED' || latestData?.isFinalized) {
                    return 0;
                }
                if (metaStatus === 'DRAFT' || metaStatus === 'VALIDATED' || metaStatus === 'NEEDS_FIX') {
                    return 0;
                }
                if (hasAnalysisContent(latestData) && status !== 'IN_PROGRESS') {
                    return 0;
                }

                return 3000;
            }
        }
    );

    const streamStatus = (analysis?.status || '').toUpperCase();
    const isStreamActive = isActiveAnalysisStatus(streamStatus);
    const liveProgress = useAnalysisProgress(id || null, isStreamActive, () => { mutate(); });

    // Browser back restores this page from the bfcache with its SWR cache frozen, so the
    // run's real status has to be refetched on return — otherwise the page can still offer
    // to start an analysis that is already running.
    useRevalidateOnRestore(() => { mutate(); }, !!swrKey);

    const [isLoading, setIsLoading] = useState(true)
    const [error, setError] = useState("")
    const [isDiagramEditing, setIsDiagramEditing] = useState(false)
    const [isImproveDialogOpen, setIsImproveDialogOpen] = useState(false)
    const [view, setView] = useState<'chat' | 'document'>('document')
    const [hasOpenedChat, setHasOpenedChat] = useState(false)
    const [isFinalizing, setIsFinalizing] = useState(false)
    const [isValidating, setIsValidating] = useState(false)
    const [isProceeding, setIsProceeding] = useState(false)
    const [proceedError, setProceedError] = useState<string | null>(null)
    const [isFixing, setIsFixing] = useState<string | null>(null);
    const [fixSuggestions, setFixSuggestions] = useState<Record<string, string>>({});
    const [isResuming, setIsResuming] = useState(false);
    const [briefChanged, setBriefChanged] = useState(false);
    const [recheckRequired, setRecheckRequired] = useState(false);
    const [clockMs, setClockMs] = useState(() => Date.now());
    useEffect(() => {
        if (!isStreamActive) return;
        const timer = setInterval(() => setClockMs(Date.now()), 30000);
        return () => clearInterval(timer);
    }, [isStreamActive]);

    const [draftData, setDraftData] = useState<SRSIntakeModel | null>(null)

    useEffect(() => {
        if (!analysis) return;

        Promise.resolve().then(() => {
            const currentStatus = (analysis.status || '').toUpperCase();

            if (currentStatus === 'FAILED') {
                const metaStatus = analysis.metadata?.status;
                if (metaStatus === 'DRAFT' && analysis.metadata?.draftData) {
                    setIsLoading(false);
                    setError("");
                    setDraftData((analysis.metadata?.draftData as unknown as SRSIntakeModel) || null);
                    unlockAndNavigate(1);
                    return;
                }
                // A generated run always has a parentId, so bouncing to the draft here meant the
                // failure screen — and with it the only Resume control — was unreachable for
                // every real failure. The user saw an empty brief form and started the whole
                // pipeline again, discarding stages the checkpoint had already paid for.
                // "Back to Draft" is a button on that screen; it does not need to be automatic.
                const msg = analysis.metadata?.userFriendlyError
                    || analysis.metadata?.failureReason
                    || (analysis.resultJson as unknown as Record<string, unknown>)?.error as string
                    || "Analysis generation failed.";
                setError(msg);
                setIsLoading(false);
                return;
            }

            setIsLoading(false);
            setError("");

            const metadataStatus = analysis.metadata?.status;
            if (PRE_GENERATION_STATUSES.has(metadataStatus || '')) {
                // One pre-generation step, not two. DRAFT used to route to a separate input
                // wizard and only the VALIDATED states to the report; a check that failed
                // left the status at DRAFT, which dumped the user back into a form re-asking
                // for the brief they had just typed.
                unlockAndNavigate(metadataStatus === 'DRAFT' ? 1 : 2);
                // Don't clobber in-progress edits with the polled copy — SWR revalidates on
                // focus, and overwriting here would discard whatever is being typed.
                setDraftData(prev => prev ?? ((analysis.metadata?.draftData as unknown as SRSIntakeModel) || null));

            } else {
                if (analysis.isFinalized) {
                    setIsFinalized(true);
                    unlockAndNavigate(5);
                } else {
                    setIsFinalized(false);
                    unlockLayer(5);
                    setLayer(3);
                }
            }
        });
    }, [analysis, unlockAndNavigate, unlockLayer, setLayer, setIsFinalized, router]);

    useEffect(() => {
        if (swrError) {
            Promise.resolve().then(() => {
                setError(swrError.message || "Failed to sync analysis");
                setIsLoading(false);
            });
        }
    }, [swrError]);

    const memoizedOnDiagramEditChange = useCallback((isEditing: boolean) => {
        setIsDiagramEditing(isEditing)
    }, [])

    const memoizedOnRefresh = useCallback(() => {
        mutate();
    }, [mutate])

    // Resume a failed analysis from its last checkpoint — the backend reuses completed
    // stages (PO/RAG/Architect/draft) rather than restarting. Flip back into the loading
    // view and let the SWR poll + progress stream take over.
    const handleResume = useCallback(async (model?: { modelProvider?: string; modelName?: string }) => {
        if (!token) return;
        setIsResuming(true);
        const t = toast.loading("Resuming analysis…");
        try {
            await resumeAnalysis(id, token!, model, authFetch);
            toast.success("Picking up where it stopped…", { id: t });
            setError("");
            setIsLoading(true);
            mutate();
        } catch (e: unknown) {
            toast.error(e instanceof Error ? e.message : "Could not resume analysis", { id: t });
        } finally {
            setIsResuming(false);
        }
    }, [token, id, mutate, authFetch])

    useEffect(() => {
        if (authLoading) return
        if (!user || !token) {
            Promise.resolve().then(() => setIsLoading(false));
            router.push("/auth/login")
            return
        }

        if (id === 'undefined') {
            Promise.resolve().then(() => {
                setError("Invalid Analysis ID");
                setIsLoading(false);
            });
        }
    }, [user, token, id, authLoading, router])

    useEffect(() => {
        if (analysis) {
            const s = (analysis.status || '').toUpperCase();
            if (s !== 'PENDING' && s !== 'IN_PROGRESS' && s !== 'QUEUED') {
                Promise.resolve().then(() => setIsLoading(false));
            }
        }
    }, [analysis])

    const handleDraftUpdate = useCallback((section: string, field: string, value: string) => {
        setDraftData((prev: SRSIntakeModel | null) => {
            const newData = (prev ? { ...prev } : {}) as Record<string, Record<string, { content: string }>>;
            const sectionData = { ...(newData[section] || {}) };

            sectionData[field] = { ...(sectionData[field] || { content: "" }), content: value };
            newData[section] = sectionData;

            return newData as unknown as SRSIntakeModel;
        });
    }, []);

    /** The brief is only ever name + description — the two fields the composer collects. */
    const handleBriefChange = useCallback((field: 'projectName' | 'description', value: string) => {
        setBriefChanged(true);
        handleDraftUpdate('details', field === 'projectName' ? 'projectName' : 'fullDescription', value);
    }, [handleDraftUpdate]);

    const needsRecheck = recheckRequired || !!analysis?.metadata?.recheckRequired;

    const handleSaveDraft = async () => {
        if (!id || !draftData) return;
        const loadingToast = toast.loading("Saving draft to cloud...");
        const preserveRecheck = briefChanged
            ? (needsRecheck || isBlockingValidationVerdict(analysis?.metadata?.validationResult))
            : needsRecheck;
        try {
            await updateAnalysis(id, token!, {
                metadata: { ...analysis?.metadata, draftData, status: 'DRAFT',
                    ...(briefChanged ? { validationResult: null, recheckRequired: preserveRecheck } : {}) }
            }, authFetch);
            if (briefChanged) {
                setRecheckRequired(preserveRecheck);
                await mutate();
                setBriefChanged(false);
            }
            toast.success("Draft saved", { id: loadingToast });
        } catch (error: unknown) {
            const errorMessage = error instanceof Error ? error.message : "Failed to save draft";
            toast.error(errorMessage, { id: loadingToast });
        }
    }

    const handleRunValidation = async () => {
        setIsValidating(true);
        const preserveRecheck = briefChanged
            ? (needsRecheck || isBlockingValidationVerdict(analysis?.metadata?.validationResult))
            : needsRecheck;
        try {
            await updateAnalysis(id, token!, {
                metadata: { ...analysis?.metadata, draftData, status: 'DRAFT',
                    ...(briefChanged ? { validationResult: null, recheckRequired: preserveRecheck } : {}) }
            }, authFetch);

            const response = await runValidation(id, token!, authFetch);
            setBriefChanged(false);
            const result = response.data;

            if (result.metadata?.validationResult?.validation_status === 'SERVICE_ERROR') {
                setRecheckRequired(preserveRecheck);
                const errInfo = result.metadata.validationResult.service_error || {};
                toast.error(errInfo.title || 'AI Service Busy', {
                    description: errInfo.message || 'The AI is currently overloaded. Please try again shortly.',
                    duration: 5000
                });
                mutate(response.data, false);
                return;
            }

            setRecheckRequired(false);
            setFixSuggestions({});
            mutate(response.data, false);
            const found = result.metadata?.validationResult?.issues || [];
            const questionCount = result.metadata?.validationResult?.clarification_questions?.length || 0;
            toast.success(found.length > 0 || questionCount > 0 ? "Check complete." : "Checked. Nothing to flag.");
        } catch (err: unknown) {
            console.error("Validation failed:", err);
            toast.error("Failed to run validation. Please check your connection and try again.");
        } finally {
            setIsValidating(false);
        }
    }

    const handleAutoFix = async (issueId: string) => {
        if (!token) {
            toast.error("Authentication required");
            return;
        }

        setIsFixing(issueId);

        try {
            const { fixedText } = await autoFixIssue(id, token, issueId, authFetch);
            setFixSuggestions(prev => ({ ...prev, [issueId]: fixedText }));
        } catch (e: unknown) {
            const errorMessage = e instanceof Error ? e.message : "Failed to get a suggestion.";
            toast.error(errorMessage);
        } finally {
            setIsFixing(null);
        }
    }

    const handleProceedToAnalysis = async () => {
        const verdict = analysis?.metadata?.validationResult;
        if (
            needsRecheck ||
            (briefChanged && verdict && verdict.validation_status !== 'SERVICE_ERROR') ||
            isBlockingValidationVerdict(verdict)
        ) {
            toast.error("Update your brief and re-run the check before generating.");
            return;
        }
        setIsProceeding(true);
        setProceedError(null);
        try {
            const result = await startAnalysis(token!, {
                projectId: analysis?.projectId,
                text: "Generated from Draft",
                ...(draftData ? { srsData: draftData as unknown as StartAnalysisInput['srsData'] } : {}),
                ...(verdict?.validation_status === 'PASS' ? { validationResult: { ...verdict, validation_status: 'PASS' } } : {}),
                parentId: id,
                // Carry the model/provider/format the user picked in the composer — it is
                // stored on the draft, and generation is BYOK-gated, so dropping it here
                // would silently fall back to defaults the user may have no key for.
                settings: (analysis?.metadata?.promptSettings || undefined) as StartAnalysisInput['settings'],
                draft: false
            }, authFetch);

            if (result.status === 'CLARIFICATION_REQUIRED') {
                if (analysis) {
                    await mutate({
                        ...analysis,
                        metadata: {
                            ...analysis.metadata,
                            status: 'VALIDATING',
                            validationResult: {
                                validation_status: 'CLARIFICATION_REQUIRED',
                                issues: Array.isArray(result.issues) ? result.issues : [],
                                clarification_questions: Array.isArray(result.clarification_questions)
                                    ? result.clarification_questions : []
                            }
                        }
                    }, false);
                }
                toast.error("We need a few more details. Answer the questions and run the check again.");
                setIsProceeding(false);
                return;
            }
            const queued = result.data;
            if (!queued?.id || !['queued', 'pending', 'in_progress', 'failed'].includes(String(queued.status).toLowerCase())) {
                throw new Error("We could not load this analysis. Please try again.");
            }
            if (String(queued.status).toLowerCase() === 'failed') {
                toast.warning("The analysis was saved, but it could not be queued.");
            } else {
                toast.success("Generating your specification…");
            }
            router.push(`/analysis/${queued.id}`);

        } catch (e) {
            console.error("Failed to proceed to analysis", e);
            const message = e instanceof Error ? e.message : "Failed to proceed to analysis";
            setProceedError(message);
            toast.error(message);
            setIsProceeding(false);
        }
    }

    const handleFinalize = async (expectedContentRevision?: number) => {
        if (!id) return;
        setIsFinalizing(true);
        try {
            await finalizeAnalysis(id, token!, authFetch, expectedContentRevision !== undefined ? { expectedContentRevision } : undefined);
            toast.success("Document finalized and saved for reuse");
            setIsFinalized(true);
            mutate();
        } catch (err) {
            console.error("Could not finalize SRS", err);
            toast.error(err instanceof Error ? err.message : "Could not finalize SRS");
        } finally {
            setIsFinalizing(false);
        }
    }

    const currentStatus = (analysis?.status || '').toUpperCase();

    const hasRealResults = hasAnalysisContent(analysis);

    const isActuallyInProgress = isActiveAnalysisStatus(currentStatus) ||
        (!hasRealResults && analysis?.title?.includes('Analysis in Progress') &&
            currentStatus !== 'FAILED' && currentStatus !== 'COMPLETED');

    const terminalFetchError = swrError && [401, 403, 404].includes(swrError.status);
    if (isActuallyInProgress && !terminalFetchError) {
        const updatedAt = (analysis as (Analysis & { updatedAt?: string }) | undefined)?.updatedAt;
        const stale = currentStatus === 'IN_PROGRESS' && !!updatedAt &&
            clockMs - Date.parse(updatedAt) >= 30 * 60 * 1000;
        return (
            <div className="relative">
                <AnalysisLoading
                    key={id}
                    liveMessage={swrError ? 'Connection interrupted. Retrying analysis status…' : liveProgress.event?.message}
                    liveText={liveProgress.text}
                    liveStage={liveProgress.event?.stage || (analysis?.metadata as { checkpointStage?: string } | undefined)?.checkpointStage}
                />
                {stale && (
                    <div className="absolute bottom-4 left-1/2 w-[min(26rem,90%)] -translate-x-1/2 rounded border bg-background p-4 shadow-lg">
                        <p className="mb-3 text-sm">This analysis has not saved progress for 30 minutes. You can resume it.</p>
                        <ResumeWithModel
                            currentModel={(analysis?.metadata?.promptSettings as { modelName?: string } | undefined)?.modelName}
                            currentProvider={(analysis?.metadata?.promptSettings as { modelProvider?: string } | undefined)?.modelProvider}
                            isResuming={isResuming}
                            onResume={handleResume}
                        />
                    </div>
                )}
            </div>
        )
    }

    if (authLoading || (isLoading && !analysis)) {
        return (
            <div className="flex flex-col min-h-screen bg-background">
                <div className="border-b border-foreground/10 px-6 py-4 flex items-center justify-between">
                    <div className="flex items-center gap-4">
                        <Skeleton className="h-10 w-10 rounded-full" />
                        <div className="space-y-2">
                            <Skeleton className="h-6 w-48" />
                            <Skeleton className="h-4 w-32" />
                        </div>
                    </div>
                    <div className="flex gap-2">
                        <Skeleton className="h-10 w-24" />
                        <Skeleton className="h-10 w-24" />
                    </div>
                </div>

                <div className="flex-1 p-6 space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                        <div className="md:col-span-2 space-y-4">
                            <Skeleton className="h-64 w-full" />
                            <Skeleton className="h-32 w-full" />
                        </div>
                        <div className="space-y-4">
                            <Skeleton className="h-48 w-full" />
                            <Skeleton className="h-48 w-full" />
                        </div>
                    </div>
                </div>
            </div>
        )
    }

    if (error) {
        const parentDraftId = analysis?.parentId;
        const canResume = analysis?.metadata?.resumable === true;
        const partialDraft = getFailedAnalysisDraft(analysis);
        const downloadPartialDraft = async () => {
            if (!partialDraft) return;
            try {
                const [{ exportSrsToMarkdown }, { saveAs }] = await Promise.all([
                    import("@/lib/srs-export/markdown-export"), import("file-saver"),
                ]);
                const title = partialDraft.projectTitle || analysis?.title || "SRS";
                const { text, filename } = exportSrsToMarkdown(partialDraft, `${title} (Partial draft)`);
                saveAs(new Blob([text], { type: "text/markdown;charset=utf-8" }), filename);
            } catch {
                toast.error("Could not download the partial draft.");
            }
        };
        const stoppedAt = analysis?.metadata?.failedStage;

        return (
            <div className="min-h-screen flex flex-col">
                <div className="flex-1 flex items-center justify-center p-8 text-center">
                    <div className="max-w-md w-full border border-destructive/20 bg-destructive/5 p-6">
                        <div className="bg-destructive/10 w-12 h-12 rounded-full flex items-center justify-center mx-auto mb-4">
                            <Sparkles className="h-6 w-6 text-destructive" />
                        </div>
                        <h2 className="text-xl font-display text-destructive mb-2">Analysis Generation Failed</h2>
                        <p className="text-sm text-muted-foreground mb-6">
                            {error}
                        </p>

                        {canResume && stoppedAt && (
                            <p className="text-xs text-muted-foreground mb-5">
                                Stopped after{" "}
                                <span className="font-mono text-foreground">{stoppedAt.replace(/_/g, ' ')}</span>
                                {" "}— everything up to that point is saved.
                            </p>
                        )}

                        <div className="flex flex-col gap-2">
                            {/* A run most often dies because the chosen model ran out of daily
                                quota, so resuming on the same one would just hit the same wall.
                                The checkpoint is provider-agnostic, so switching model here
                                keeps the stages already paid for. */}
                            {canResume && (
                                <ResumeWithModel
                                    currentModel={(analysis?.metadata?.promptSettings as { modelName?: string } | undefined)?.modelName}
                                    currentProvider={(analysis?.metadata?.promptSettings as { modelProvider?: string } | undefined)?.modelProvider}
                                    isResuming={isResuming}
                                    onResume={handleResume}
                                />
                            )}
                            {partialDraft && (
                                <Button onClick={downloadPartialDraft} variant="outline" className="w-full rounded-full">
                                    <FileText className="h-4 w-4 mr-2" /> Download partial draft
                                </Button>
                            )}
                            {parentDraftId && (
                                <Button
                                    onClick={() => router.push(`/analysis/${parentDraftId}`)}
                                    variant={canResume ? "outline" : "default"}
                                    className={cn("w-full rounded-full", !canResume && "bg-foreground hover:bg-foreground/90 text-background")}
                                >
                                    <ArrowLeft className="h-4 w-4 mr-2" /> Back to Draft
                                </Button>
                            )}
                            <Button
                                onClick={() => router.push('/analysis')}
                                variant="ghost"
                                className="w-full rounded-full"
                            >
                                <ArrowLeft className="h-4 w-4 mr-2" /> Back to My Analyses
                            </Button>
                        </div>
                    </div>
                </div>
            </div>
        )
    }

    const modelStatus = (analysis?.status || '').toUpperCase();
    const metadataStatus = analysis?.metadata?.status;
    const isTerminal = modelStatus === 'COMPLETED' || modelStatus === 'FAILED';

    if (PRE_GENERATION_STATUSES.has(metadataStatus || '')) {
        const validationResult = analysis?.metadata?.validationResult;
        // A verdict we actually received, as opposed to a check that could not run. Only the
        // former should drive the findings UI or gate generation.
        const serviceError = validationResult?.validation_status === 'SERVICE_ERROR'
            ? (validationResult.service_error || { title: 'Quality check unavailable' })
            : null;
        const hasValidated = !!validationResult && !serviceError;

        return (
            <div className="flex-1 flex flex-col min-h-0 bg-background">
                <div className="border-b border-foreground/10 px-4 sm:px-6 py-3 sm:py-4 flex items-center justify-between bg-background shrink-0">
                    <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                        <Button variant="ghost" size="sm" className="shrink-0 gap-1.5" onClick={() => router.push('/analysis')}>
                            <ArrowLeft className="h-4 w-4" /> Back
                        </Button>
                        <h1 className="text-lg sm:text-xl font-display truncate">
                            {draftData?.details?.projectName?.content || analysis?.title?.replace(" (Draft)", "") || "New Analysis"}
                        </h1>
                    </div>
                    <Button variant="outline" size="sm" className="rounded-full shrink-0" onClick={handleSaveDraft}>
                        <Save className="h-4 w-4 mr-2" /> Save
                    </Button>
                </div>
                <div className="flex-1 overflow-auto">
                    {proceedError && (
                        <p role="alert" className="mx-4 mt-3 rounded-xl border border-destructive/40 px-3 py-2 text-xs text-destructive">
                            {proceedError}
                        </p>
                    )}
                    <ValidationReport
                        issues={validationResult?.issues || []}
                        clarificationQuestions={hasValidated ? validationResult?.clarification_questions : undefined}
                        onProceed={handleProceedToAnalysis}
                        isProceeding={isProceeding}
                        onAutoFix={handleAutoFix}
                        isFixing={isFixing}
                        fixSuggestions={fixSuggestions}
                        projectName={draftData?.details?.projectName?.content || ""}
                        description={draftData?.details?.fullDescription?.content || ""}
                        onBriefChange={handleBriefChange}
                        onRevalidate={handleRunValidation}
                        isValidating={isValidating}
                        validationError={serviceError}
                        hasValidated={hasValidated}
                        validationStatus={validationResult?.validation_status}
                        briefChanged={briefChanged && hasValidated}
                        recheckRequired={needsRecheck}
                    />
                </div>
            </div>
        )
    }

    if (isTerminal && analysis) {
        const projectLabel = draftData?.details?.projectName?.content || analysis.projectTitle || analysis.title || "Analysis"
        return (
            <div className="h-[calc(100vh-3.5rem)] md:h-[calc(100vh-3rem)] flex flex-col bg-background">
                {/* One surface at a time, each full-width: the conversation (refinement)
                    and the document (the SRS) are separate views rather than a cramped
                    side-by-side split. */}
                <div className="no-print border-b border-foreground/10 px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 shrink-0 bg-background">
                    <div className="flex min-w-0 flex-1 basis-56 items-center gap-2.5">
                        <Button variant="ghost" size="sm" className="shrink-0 gap-1.5 px-2 text-xs" onClick={() => router.push('/analysis')}>
                            <ArrowLeft className="h-4 w-4" /> Back
                        </Button>
                        <div className="h-4 w-px bg-foreground/10 shrink-0 hidden xs:block" />
                        <h1 className="font-display text-lg tracking-tight truncate">{projectLabel}</h1>
                        <span className="shrink-0 px-2 py-0.5 border border-border text-xs font-mono rounded-sm">
                            v{analysis.version}
                        </span>
                        {getAnalysisQualityState(analysis).isNeedsWork && (
                            <span className="shrink-0 px-2 py-0.5 bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-medium rounded-sm border border-amber-500/30">
                                Needs work
                            </span>
                        )}
                        {analysis.metadata?.optimized && (
                            <span className="hidden md:inline-flex shrink-0 px-2 py-0.5 bg-muted/60 text-muted-foreground text-[11px] font-mono rounded-sm border border-border items-center gap-1.5">
                                <span className="h-1.5 w-1.5 rounded-full bg-foreground/60" />
                                KB Indexed
                            </span>
                        )}
                    </div>

                    <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1.5">
                        <BaselineImpactBar
                            analysisId={id}
                            token={token}
                            canEdit={analysis.capabilities?.canEditContent ?? true}
                            canFinalize={analysis.capabilities?.canFinalize ?? true}
                            isCompleted={analysis.status === 'COMPLETED'}
                            renderedUpdatedAt={analysis.updatedAt || null}
                            onRefreshAnalysis={() => mutate()}
                        />
                        <div className="flex items-center gap-1 rounded-full border border-foreground/10 p-0.5 shrink-0">
                        <button
                            type="button"
                            onClick={() => {
                                setHasOpenedChat(true)
                                setView('chat')
                            }}
                            aria-label="Conversation"
                            aria-pressed={view === 'chat'}
                            className={cn(
                                "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors",
                                view === 'chat' ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            <MessageSquare className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Conversation</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setView('document')}
                            aria-label="Document"
                            aria-pressed={view === 'document'}
                            className={cn(
                                "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors",
                                view === 'document' ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            <FileText className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Document</span>
                        </button>
                        </div>
                    </div>
                </div>

                <div className="flex-1 overflow-hidden">
                    {(hasOpenedChat || view === 'chat') && (
                        <AnalysisConversation
                            analysis={analysis}
                            analysisId={id}
                            onAnalysisUpdate={(newId: string) => router.push(`/analysis/${newId}`)}
                            hidden={view !== 'chat' || isDiagramEditing}
                            isFinalized={analysis.isFinalized}
                            isCanvasOpen={view === 'document'}
                            onOpenCanvas={() => setView('document')}
                        />
                    )}

                    {view === 'document' && (
                        <DocumentCanvas
                            analysis={analysis}
                            analysisId={id}
                            token={token!}
                            currentUserId={user?.id}
                            onDiagramEditChange={memoizedOnDiagramEditChange}
                            onRefresh={memoizedOnRefresh}
                            onNavigate={(newId) => router.push(`/analysis/${newId}`)}
                            onAccessRevoked={() => router.push("/projects")}
                            isFinalizing={isFinalizing}
                            onFinalize={handleFinalize}
                            onImproveClick={() => setIsImproveDialogOpen(true)}
                            onOpenChat={() => {
                                setHasOpenedChat(true)
                                setView('chat')
                            }}
                            onOpenSuiteHref={(href) => router.push(href)}
                            className="h-full"
                        />
                    )}
                </div>

                {isImproveDialogOpen && (
                    <ImprovementDialog
                        open={isImproveDialogOpen}
                        onOpenChange={setIsImproveDialogOpen}
                        analysisId={id}
                        version={analysis.version}
                    />
                )}
            </div>
        );
    }

    return (
        <div className="flex-1 flex flex-col min-h-0 bg-background">
            <div className="border-b border-foreground/10 px-4 sm:px-6 py-3 sm:py-4 flex items-center justify-between bg-background shrink-0">
                <div className="flex items-center gap-4">
                    <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => router.push('/analysis')}>
                        <ArrowLeft className="h-4 w-4" /> Back
                    </Button>
                    <div>
                        <h1 className="text-xl font-display">{analysis?.title?.replace(" (Draft)", "") || "New Analysis"}</h1>
                    </div>
                </div>
            </div>
        </div>
    )
}
