"use client"

import { roleLabel } from "@/lib/utils"
import { useState, useEffect, useCallback, useRef } from "react"
import { Button } from "@/components/ui/button"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import { Check, CheckCircle2, Clock, Copy, FileCode2, GitBranch, ShieldCheck } from "lucide-react"
import { toast } from "sonner"
import { useAuthFetch } from "@/lib/hooks"
import {
    fetchBaselineState,
    submitBaselineForReview,
    reviewBaselineDecision,
    fetchChangeImpact,
    fetchAnalysisContracts,
    type BaselineStateResponse,
    type ChangeImpactReport
} from "@/lib/analysis-api"

interface BaselineImpactBarProps {
    analysisId: string
    token: string | null
    canEdit: boolean
    canFinalize: boolean
    isCompleted: boolean
    renderedUpdatedAt?: string | null
    onRefreshAnalysis?: () => Promise<unknown> | void
}

const STATE_BADGE: Record<string, string> = {
    DRAFT: "border-foreground/15 text-muted-foreground bg-muted/30",
    IN_REVIEW: "border-amber-500/30 text-amber-600 bg-amber-500/10",
    APPROVED: "border-emerald-500/30 text-emerald-600 bg-emerald-500/10",
    SUPERSEDED: "border-foreground/15 text-muted-foreground bg-muted/20",
    UNAVAILABLE: "border-destructive/30 text-destructive bg-destructive/10"
}

export function BaselineImpactBar({
    analysisId,
    token,
    canEdit,
    canFinalize,
    isCompleted,
    renderedUpdatedAt = null,
    onRefreshAnalysis
}: BaselineImpactBarProps) {
    const authFetch = useAuthFetch()
    const [baselineState, setBaselineState] = useState<{
        analysisId: string
        data: BaselineStateResponse | null
        error: boolean
    } | null>(null)
    const [reloading, setReloading] = useState(false)
    const [busy, setBusy] = useState(false)
    const [impactOpen, setImpactOpen] = useState(false)
    const [impactReport, setImpactReport] = useState<ChangeImpactReport | null>(null)
    const [contractsOpen, setContractsOpen] = useState(false)
    const [contractsBundle, setContractsBundle] = useState<{ files: Array<{ path: string; kind: string; content: string }> } | null>(null)
    const [copiedPath, setCopiedPath] = useState<string | null>(null)
    const requestSeqRef = useRef(0)

    const handleCopyContract = useCallback(async (path: string, content: string) => {
        try {
            await navigator.clipboard.writeText(content)
            setCopiedPath(path)
            toast.success(`Copied ${path}`)
            setTimeout(() => setCopiedPath((prev) => (prev === path ? null : prev)), 2000)
        } catch {
            toast.error("Failed to copy to clipboard")
        }
    }, [])

    const baseline = baselineState?.analysisId === analysisId ? baselineState.data : null
    const baselineError = baselineState?.analysisId === analysisId ? baselineState.error : false
    const baselineLoading = baselineState?.analysisId !== analysisId || reloading

    const loadBaseline = useCallback(async () => {
        if (!token || !analysisId || !isCompleted) return null
        const seq = ++requestSeqRef.current
        setReloading(true)
        try {
            const data = await fetchBaselineState(analysisId, token, authFetch)
            if (requestSeqRef.current === seq) {
                setBaselineState({ analysisId, data, error: false })
            }
            return data
        } catch {
            if (requestSeqRef.current === seq) {
                setBaselineState((prev) => ({
                    analysisId,
                    data: prev?.analysisId === analysisId ? prev.data : null,
                    error: true
                }))
            }
            return null
        } finally {
            if (requestSeqRef.current === seq) {
                setReloading(false)
            }
        }
    }, [analysisId, token, isCompleted, authFetch])

    useEffect(() => {
        if (!token || !analysisId || !isCompleted) return
        let active = true
        const seq = ++requestSeqRef.current
        fetchBaselineState(analysisId, token, authFetch)
            .then((data) => {
                if (active && requestSeqRef.current === seq) {
                    setBaselineState({ analysisId, data, error: false })
                }
            })
            .catch(() => {
                if (active && requestSeqRef.current === seq) {
                    setBaselineState({ analysisId, data: null, error: true })
                }
            })
        return () => {
            active = false
        }
    }, [analysisId, token, isCompleted, authFetch])

    if (!isCompleted || !token) return null

    const state = baselineError ? "UNAVAILABLE" : (baseline?.state || (baselineLoading ? "LOADING" : "DRAFT"))

    const handleSubmit = async () => {
        setBusy(true)
        try {
            await submitBaselineForReview(analysisId, token, undefined, authFetch)
            toast.success("Baseline submitted for sign-off review")
            await loadBaseline()
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to submit baseline")
        } finally {
            setBusy(false)
        }
    }

    const handleReview = async (decision: "APPROVE" | "REQUEST_CHANGES") => {
        setBusy(true)
        try {
            if (decision === "APPROVE") {
                const baselineTs = baseline?.analysisUpdatedAt ? new Date(baseline.analysisUpdatedAt).getTime() : null
                const renderedTs = renderedUpdatedAt ? new Date(renderedUpdatedAt).getTime() : null
                const staleRenderedRevision = (
                    baseline?.hashMatchesCurrent === false
                    || (baselineTs !== null && renderedTs !== null && baselineTs !== renderedTs)
                )
                if (staleRenderedRevision) {
                    await onRefreshAnalysis?.()
                    if (!await loadBaseline()) {
                        throw new Error("Could not refresh the baseline. Review the latest revision before approving.")
                    }
                    toast.error("Specification changed since this page loaded. Document refreshed; review the latest revision before approving.")
                    return
                }
            }
            await reviewBaselineDecision(
                analysisId,
                token,
                decision,
                undefined,
                authFetch,
                decision === "APPROVE" ? baseline?.contentHash : undefined
            )
            toast.success(decision === "APPROVE" ? "Baseline formally approved" : "Returned baseline to draft")
            await loadBaseline()
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to record review")
        } finally {
            setBusy(false)
        }
    }

    const handleOpenImpact = async () => {
        setBusy(true)
        try {
            const report = await fetchChangeImpact(analysisId, token, [], 3, authFetch)
            setImpactReport(report)
            setImpactOpen(true)
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to compute change impact")
        } finally {
            setBusy(false)
        }
    }

    const handleOpenContracts = async () => {
        setBusy(true)
        try {
            const bundle = await fetchAnalysisContracts(analysisId, token, "all", authFetch)
            setContractsBundle(bundle)
            setContractsOpen(true)
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to generate code contracts")
        } finally {
            setBusy(false)
        }
    }

    return (
        <>
            <div className="flex flex-wrap items-center gap-1.5 mr-2">
                <span
                    data-testid="baseline-state-badge"
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono rounded-full border ${STATE_BADGE[state] || STATE_BADGE.DRAFT}`}
                >
                    {state === "APPROVED" ? <ShieldCheck className="h-3 w-3" /> : <Clock className="h-3 w-3" />}
                    {roleLabel(state)}
                </span>

                {baselineError && (
                    <Button variant="ghost" size="sm" className="h-7 text-xs px-2" disabled={busy || baselineLoading} onClick={loadBaseline}>
                        Retry
                    </Button>
                )}

                {canEdit && (state === "DRAFT" || (state === "IN_REVIEW" && baseline?.hashMatchesCurrent === false)) && (
                    <Button variant="outline" size="sm" className="h-7 text-xs px-2.5" disabled={busy} onClick={handleSubmit}>
                        {state === "IN_REVIEW" ? "Re-submit latest" : "Submit review"}
                    </Button>
                )}

                {canFinalize && state === "IN_REVIEW" && (
                    <>
                        <Button variant="default" size="sm" className="h-7 text-xs px-2.5 gap-1" disabled={busy} onClick={() => handleReview("APPROVE")}>
                            <CheckCircle2 className="h-3 w-3" /> Approve
                        </Button>
                        <Button variant="ghost" size="sm" className="h-7 text-xs px-2" disabled={busy} onClick={() => handleReview("REQUEST_CHANGES")}>
                            Request changes
                        </Button>
                    </>
                )}

                <Button variant="ghost" size="sm" className="h-7 text-xs px-2 gap-1" disabled={busy} onClick={handleOpenImpact} title="Graph-powered change impact">
                    <GitBranch className="h-3 w-3" /> Impact
                </Button>

                <Button variant="ghost" size="sm" className="h-7 text-xs px-2 gap-1" disabled={busy} onClick={handleOpenContracts} title="OpenAPI 3.1, Prisma/SQL drafts, and test stubs">
                    <FileCode2 className="h-3 w-3" /> Contracts
                </Button>
            </div>

            <Dialog open={impactOpen} onOpenChange={setImpactOpen}>
                <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-2xl max-h-[85vh] p-0 overflow-hidden flex flex-col gap-0">
                    <DialogHeader className="px-6 pt-5 pb-4 pr-12 border-b border-foreground/10 shrink-0 text-left">
                        <DialogTitle>What a change could affect</DialogTitle>
                        <DialogDescription className="leading-relaxed break-words">
                            {impactReport?.disclaimer || "Likely effects, based on how your requirements link to each other."}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4 text-xs min-w-0">
                        {(impactReport?.seedReqIds?.length || 0) > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold">Starting from:</span>
                                {impactReport?.seedReqIds?.map((id) => (
                                    <span key={id} className="px-1.5 py-0.5 rounded bg-muted font-mono text-[11px]">{id}</span>
                                ))}
                            </div>
                        )}
                        <div className="min-w-0">
                            <h4 className="font-semibold mb-1.5">Impacted Entities ({impactReport?.impactedEntities?.length || 0})</h4>
                            <div className="space-y-1.5">
                                {(impactReport?.impactedEntities || []).map((e) => (
                                    <div key={e.nodeId} className="p-2.5 border border-foreground/10 rounded flex items-center justify-between gap-3 min-w-0">
                                        <span className="font-mono shrink-0">{e.name} ({e.type})</span>
                                        <span className="text-muted-foreground truncate min-w-0">{e.path.join(" -> ")}</span>
                                    </div>
                                ))}
                                {(impactReport?.impactedEntities?.length || 0) === 0 && (
                                    <p className="text-muted-foreground">Nothing linked yet. Build the Knowledge Graph to see what depends on what.</p>
                                )}
                            </div>
                        </div>
                        <div className="min-w-0">
                            <h4 className="font-semibold mb-1.5">Linked Repository Files ({impactReport?.impactedFiles?.length || 0})</h4>
                            <div className="space-y-1.5">
                                {(impactReport?.impactedFiles || []).map((f, i) => (
                                    <div key={`${f.reqId}-${f.filePath}-${i}`} className="p-2.5 border border-foreground/10 rounded flex items-center justify-between gap-3 font-mono min-w-0">
                                        <span className="truncate min-w-0">{f.reqId}: {f.filePath}</span>
                                        <span className="text-muted-foreground shrink-0">{roleLabel(f.status)}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            <Dialog open={contractsOpen} onOpenChange={setContractsOpen}>
                <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-4xl max-h-[85vh] p-0 overflow-hidden flex flex-col gap-0">
                    <DialogHeader className="px-6 pt-5 pb-4 pr-12 border-b border-foreground/10 shrink-0 text-left">
                        <DialogTitle>Deterministic Contracts &amp; Test Scaffolds</DialogTitle>
                        <DialogDescription className="leading-relaxed break-words">
                            Generated deterministically from specification requirements (run <code className="px-1 py-0.5 rounded bg-muted font-mono text-[11px]">sra generate</code> in CLI to write to your repo).
                        </DialogDescription>
                    </DialogHeader>
                    <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-3 text-xs min-w-0">
                        {(contractsBundle?.files || []).length === 0 ? (
                            <p className="text-muted-foreground py-6 text-center">No contract artifacts generated for this specification yet.</p>
                        ) : (
                            (contractsBundle?.files || []).map((file) => (
                                <div key={file.path} className="w-full min-w-0 border border-foreground/10 rounded-md overflow-hidden bg-background">
                                    <div className="px-3 py-2 bg-muted/40 border-b border-foreground/10 font-mono flex items-center justify-between gap-2 min-w-0">
                                        <span className="truncate font-medium text-foreground">{file.path}</span>
                                        <div className="flex items-center gap-2 shrink-0">
                                            <span className="text-[10px] text-muted-foreground uppercase px-1.5 py-0.5 rounded bg-background border border-foreground/10">{file.kind}</span>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                className="h-6 px-2 text-[11px] gap-1"
                                                onClick={() => handleCopyContract(file.path, file.content)}
                                            >
                                                {copiedPath === file.path ? (
                                                    <><Check className="h-3 w-3 text-emerald-600" /> Copied</>
                                                ) : (
                                                    <><Copy className="h-3 w-3" /> Copy</>
                                                )}
                                            </Button>
                                        </div>
                                    </div>
                                    <pre className="p-3 overflow-x-auto max-w-full text-[11px] leading-relaxed max-h-64 font-mono bg-muted/15">{file.content}</pre>
                                </div>
                            ))
                        )}
                    </div>
                </DialogContent>
            </Dialog>
        </>
    )
}
