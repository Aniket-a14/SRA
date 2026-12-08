"use client"

import * as React from "react"
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
} from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
    Activity,
    Cpu,
    CheckCircle2,
    ShieldCheck,
    Clock,
    Layers
} from "lucide-react"
import type { Analysis } from "@/types/analysis"
import { formatRelative } from "@/lib/format-date"
import { getAnalysisQualityState } from "@/lib/analysis-quality"

interface TaskInspectorDialogProps {
    analysis: Analysis
    open: boolean
    onOpenChange: (open: boolean) => void
}

export function TaskInspectorDialog({
    analysis,
    open,
    onOpenChange,
}: TaskInspectorDialogProps) {
    const promptSettings = analysis.metadata?.promptSettings || {}
    const provider = String(promptSettings.modelProvider || "GEMINI")
    const model = String(promptSettings.modelName || "Default model")
    const format = String(promptSettings.format || "ieee830")
    const qualityState = getAnalysisQualityState(analysis)
    const isPartialDraftOnly = analysis.resultQuality === "PARTIAL" && !qualityState.isNeedsWork
    // A run that failed or is still going has not done these, whatever the record holds so far.
    const written = !analysis.status || analysis.status === "COMPLETED"
    const steps = [
        { name: "Read your notes", done: written },
        { name: "Wrote the draft", done: written },
        { name: "Checked its quality", done: written && !isPartialDraftOnly },
        { name: "Saved for reuse", done: Boolean(analysis.isFinalized) },
    ]

    const rawAnalysis = analysis as unknown as Record<string, unknown>
    const auditScores = ((rawAnalysis?.metadata as Record<string, unknown>)?.qualityAudit ||
        ((rawAnalysis?.resultJson as Record<string, unknown>)?.metadata as Record<string, unknown>)?.qualityAudit ||
        analysis.qualityAudit ||
        null) as Record<string, unknown> | null

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-2xl max-h-[85vh] p-0 overflow-hidden flex flex-col border border-foreground/10">
                <DialogHeader className="px-6 py-4 border-b border-foreground/10 shrink-0">
                    <div className="flex items-center gap-2">
                        <div className="p-2 rounded-lg bg-primary/10 text-primary">
                            <Activity className="h-5 w-5" />
                        </div>
                        <div>
                            <DialogTitle className="text-lg font-display">
                                Details
                            </DialogTitle>
                            <DialogDescription className="text-xs">
                                Which AI wrote this document, how far it got and how it scored.
                            </DialogDescription>
                        </div>
                    </div>
                </DialogHeader>

                <ScrollArea className="flex-1 min-h-0 p-6">
                    <div className="space-y-6">
                        {/* Status & Version Header */}
                        <div className="p-4 rounded-xl border border-foreground/10 bg-card space-y-3">
                            <div className="flex items-center justify-between">
                                <span className="font-medium text-sm">
                                    {analysis.projectTitle || analysis.title || "Specification"}
                                </span>
                                <div className="flex items-center gap-2">
                                    <Badge variant="outline" className="font-mono text-xs border-foreground/10">
                                        v{analysis.version}
                                    </Badge>
                                    <Badge
                                        className={
                                            qualityState.isNeedsWork
                                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-transparent text-xs font-mono"
                                                : "bg-emerald-500/10 text-emerald-600 border-transparent text-xs font-mono"
                                        }
                                    >
                                        {qualityState.isNeedsWork ? "Needs work" : (analysis.status || "COMPLETED")}
                                    </Badge>
                                    {isPartialDraftOnly && (
                                        <Badge className="bg-amber-500/10 text-amber-600 border-transparent text-xs font-mono">
                                            Partly finished
                                        </Badge>
                                    )}
                                </div>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                                <div className="min-w-0 p-2.5 rounded bg-muted/20 border border-foreground/5 space-y-1">
                                    <span className="text-muted-foreground flex items-center gap-1 font-mono text-[10px] uppercase whitespace-nowrap">
                                        <Cpu className="h-3.5 w-3.5 text-primary shrink-0" />
                                        AI Model
                                    </span>
                                    <p className="font-medium break-words" title={`${provider}: ${model}`}>{provider}: {model}</p>
                                </div>

                                <div className="p-2.5 rounded bg-muted/20 border border-foreground/5 space-y-1">
                                    <span className="text-muted-foreground flex items-center gap-1 font-mono text-[10px] uppercase">
                                        <Layers className="h-3.5 w-3.5 text-blue-500" />
                                        Format
                                    </span>
                                    <p className="font-medium uppercase">{format}</p>
                                </div>

                                <div className="p-2.5 rounded bg-muted/20 border border-foreground/5 space-y-1">
                                    <span className="text-muted-foreground flex items-center gap-1 font-mono text-[10px] uppercase">
                                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                                        State
                                    </span>
                                    <p className="font-medium">
                                        {analysis.isFinalized ? "Finalized" : "Draft"}
                                    </p>
                                </div>

                                <div className="p-2.5 rounded bg-muted/20 border border-foreground/5 space-y-1">
                                    <span className="text-muted-foreground flex items-center gap-1 font-mono text-[10px] uppercase">
                                        <Clock className="h-3.5 w-3.5 text-amber-500" />
                                        Created
                                    </span>
                                    <p className="font-medium">{formatRelative(analysis.createdAt)}</p>
                                </div>
                            </div>
                        </div>

                        {/* Steps */}
                        <div className="space-y-3">
                            <h4 className="text-xs font-mono uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                                Steps
                            </h4>

                            <ul className="rounded-lg border border-foreground/10 divide-y divide-foreground/5 text-xs bg-card">
                                {steps.map((step) => (
                                    <li key={step.name} className="p-3 flex items-center justify-between gap-3">
                                        <span className="flex items-center gap-2 font-medium">
                                            <span className={`h-2 w-2 shrink-0 rounded-full ${step.done ? "bg-emerald-500" : "bg-muted-foreground/40"}`} />
                                            {step.name}
                                        </span>
                                        <span className="text-muted-foreground text-[11px]">{step.done ? "Done" : "Not yet"}</span>
                                    </li>
                                ))}
                            </ul>
                        </div>

                        {/* Quality score */}
                        {(auditScores || qualityState.isNeedsWork) && (
                            <div className="space-y-3">
                                <h4 className="text-xs font-mono uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                                    <ShieldCheck className="h-4 w-4 text-primary" />
                                    Quality check
                                </h4>

                                <div className="p-4 rounded-xl border border-foreground/10 bg-card space-y-3">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-medium">
                                            {qualityState.isNeedsWork ? "Needs work" : "Quality score"}
                                        </span>
                                        <span className={`font-mono text-sm font-semibold ${qualityState.isNeedsWork ? "text-amber-600 dark:text-amber-400" : "text-primary"}`}>
                                            {typeof auditScores?.score === "number"
                                                ? `${auditScores.score}/100`
                                                : qualityState.isNeedsWork
                                                    ? "Needs work"
                                                    : "Passed"}
                                        </span>
                                    </div>
                                    {(qualityState.reasons.length > 0 || (Array.isArray(auditScores?.issues) && auditScores.issues.length > 0)) ? (
                                        <div className="space-y-1 text-xs text-muted-foreground">
                                            <p className="font-medium text-foreground">
                                                {qualityState.isNeedsWork ? "Why it needs work:" : "Things to look at:"}
                                            </p>
                                            <ul className="list-disc list-inside space-y-1">
                                                {(qualityState.reasons.length > 0 ? qualityState.reasons : (auditScores?.issues as string[])).map((issue: string, idx: number) => (
                                                    <li key={idx}>{issue}</li>
                                                ))}
                                            </ul>
                                        </div>
                                    ) : (
                                        <p className="text-xs text-muted-foreground">
                                            All 6Cs verification criteria (Completeness, Consistency, Clarity, Correctness, Conformity, Conciseness) verified.
                                        </p>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </ScrollArea>
            </DialogContent>
        </Dialog>
    )
}
