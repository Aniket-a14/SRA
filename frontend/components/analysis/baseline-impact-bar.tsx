"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { Button } from "@/components/ui/button"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import { CheckCircle2, Clock, FileCode2, GitBranch, ShieldCheck } from "lucide-react"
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
    const requestSeqRef = useRef(0)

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
                    {state}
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
                <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Graph Change Impact Preview</DialogTitle>
                        <DialogDescription>
                            {impactReport?.disclaimer || "Candidate downstream impact derived from active Knowledge Graph edges and requirement links."}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4 text-xs">
                        {(impactReport?.seedReqIds?.length || 0) > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold">Seed Requirements:</span>
                                {impactReport?.seedReqIds?.map((id) => (
                                    <span key={id} className="px-1.5 py-0.5 rounded bg-muted font-mono text-[11px]">{id}</span>
                                ))}
                            </div>
                        )}
                        <div>
                            <h4 className="font-semibold mb-1.5">Impacted Entities ({impactReport?.impactedEntities?.length || 0})</h4>
                            <div className="space-y-1">
                                {(impactReport?.impactedEntities || []).map((e) => (
                                    <div key={e.nodeId} className="p-2 border border-foreground/10 rounded flex items-center justify-between gap-2">
                                        <span className="font-mono">{e.name} ({e.type})</span>
                                        <span className="text-muted-foreground truncate">{e.path.join(" -> ")}</span>
                                    </div>
                                ))}
                                {(impactReport?.impactedEntities?.length || 0) === 0 && (
                                    <p className="text-muted-foreground">No graph entities traversed yet. Extract Knowledge Graph first for dependency paths.</p>
                                )}
                            </div>
                        </div>
                        <div>
                            <h4 className="font-semibold mb-1.5">Linked Repository Files ({impactReport?.impactedFiles?.length || 0})</h4>
                            <div className="space-y-1">
                                {(impactReport?.impactedFiles || []).map((f, i) => (
                                    <div key={`${f.reqId}-${f.filePath}-${i}`} className="p-2 border border-foreground/10 rounded flex items-center justify-between font-mono">
                                        <span>{f.reqId}: {f.filePath}</span>
                                        <span className="text-muted-foreground">{f.status}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>

            <Dialog open={contractsOpen} onOpenChange={setContractsOpen}>
                <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>Deterministic Contracts &amp; Test Scaffolds</DialogTitle>
                        <DialogDescription>
                            Generated deterministically from specification requirements (run <code>sra generate</code> in CLI to write to your repo).
                        </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-3 text-xs">
                        {(contractsBundle?.files || []).map((file) => (
                            <div key={file.path} className="border border-foreground/10 rounded overflow-hidden">
                                <div className="px-3 py-1.5 bg-muted/40 border-b border-foreground/10 font-mono flex items-center justify-between">
                                    <span>{file.path}</span>
                                    <span className="text-muted-foreground uppercase">{file.kind}</span>
                                </div>
                                <pre className="p-3 overflow-x-auto text-[11px] leading-relaxed max-h-56">{file.content}</pre>
                            </div>
                        ))}
                    </div>
                </DialogContent>
            </Dialog>
        </>
    )
}
