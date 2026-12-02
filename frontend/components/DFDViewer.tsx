"use client"

import React, { useMemo, useState } from "react"
import { Code2, ArrowLeftRight, ArrowDownUp, Layers, ExternalLink } from "lucide-react"
import { MermaidRenderer } from "@/components/mermaid-renderer"
import { ErrorBoundary } from "@/components/error-boundary"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
    normalizeDfdLevels,
    type DFDDirection,
    type DFDFlow,
    type DFDInput,
    type DFDLevel,
    type DFDNode,
    type NormalizedDFDLevel,
} from "@/lib/dfd-mermaid"

export type { DFDDirection, DFDFlow, DFDInput, DFDLevel, DFDNode, NormalizedDFDLevel }

interface DFDViewerProps {
    data: DFDInput | string | null | undefined
    isExport?: boolean
    className?: string
}

function openMermaidLive(code: string) {
    const state = {
        code,
        mermaid: { theme: "default" },
        autoSync: true,
        updateDiagram: true,
    }
    const json = JSON.stringify(state)
    const encoded = window.btoa(
        encodeURIComponent(json).replace(/%([0-9A-F]{2})/g, (_match, p1) =>
            String.fromCharCode(parseInt(p1, 16))
        )
    )
    window.open(`https://mermaid.live/edit#base64:${encoded}`, "_blank")
}

export const DFDViewer = ({ data, isExport = false, className }: DFDViewerProps) => {
    const [directionOverride, setDirectionOverride] = useState<"auto" | DFDDirection>("auto")
    const [activeTab, setActiveTab] = useState<string>("all")
    const [openSourceKeys, setOpenSourceKeys] = useState<Record<string, boolean>>({})

    const levels = useMemo(
        () =>
            normalizeDfdLevels(data, {
                direction: directionOverride === "auto" ? undefined : directionOverride,
            }),
        [data, directionOverride]
    )

    if (!data || levels.length === 0) {
        return <div className="text-sm text-muted-foreground italic p-4">No DFD data available</div>
    }

    if (isExport) {
        return (
            <div className={cn("space-y-6 w-full", className)}>
                {levels.map((lvl) => (
                    <div key={lvl.key} className="space-y-2 w-full">
                        <h3 className="text-sm font-semibold text-black">{lvl.title}</h3>
                        <MermaidRenderer
                            chart={lvl.mermaidCode}
                            title={lvl.title}
                            isExport
                            variant="inline"
                        />
                    </div>
                ))}
            </div>
        )
    }

    const visibleLevels =
        activeTab === "all"
            ? levels
            : levels.filter((lvl) => lvl.key === activeTab)
    const renderedLevels = visibleLevels.length > 0 ? visibleLevels : levels

    const toggleSource = (key: string) => {
        setOpenSourceKeys((prev) => ({ ...prev, [key]: !prev[key] }))
    }

    return (
        <div className={cn("space-y-4 w-full min-w-0", className)}>
            {/* Toolbar: Level switcher + Direction + Gane-Sarson key */}
            <div className="flex flex-col gap-2.5 rounded-lg border border-foreground/10 bg-muted/15 px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="DFD Levels">
                        {levels.length > 1 && (
                            <Button
                                type="button"
                                size="sm"
                                variant={activeTab === "all" ? "default" : "ghost"}
                                className="h-7 px-2.5 text-xs gap-1.5"
                                onClick={() => setActiveTab("all")}
                            >
                                <Layers className="h-3.5 w-3.5" />
                                All Levels ({levels.length})
                            </Button>
                        )}
                        {levels.map((lvl) => (
                            <Button
                                key={lvl.key}
                                type="button"
                                size="sm"
                                variant={activeTab === lvl.key || (levels.length === 1 && activeTab === "all") ? "default" : "ghost"}
                                className="h-7 px-2.5 text-xs"
                                onClick={() => setActiveTab(lvl.key)}
                            >
                                Level {lvl.level}
                                {lvl.parentProcessId ? ` (${lvl.parentProcessId})` : ""}
                            </Button>
                        ))}
                    </div>

                    <div className="flex items-center gap-0.5 rounded-md border border-foreground/10 bg-background p-0.5" role="group" aria-label="Flowchart Direction">
                        <Button
                            type="button"
                            size="sm"
                            variant={directionOverride === "auto" ? "secondary" : "ghost"}
                            className="h-6 px-2 text-[11px]"
                            onClick={() => setDirectionOverride("auto")}
                            title="Use default direction per level"
                        >
                            Auto
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={directionOverride === "LR" ? "secondary" : "ghost"}
                            className="h-6 px-2 text-[11px] gap-1"
                            onClick={() => setDirectionOverride("LR")}
                            title="Left to Right layout"
                        >
                            <ArrowLeftRight className="h-3 w-3" />
                            LR
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={directionOverride === "TB" ? "secondary" : "ghost"}
                            className="h-6 px-2 text-[11px] gap-1"
                            onClick={() => setDirectionOverride("TB")}
                            title="Top to Bottom layout"
                        >
                            <ArrowDownUp className="h-3 w-3" />
                            TB
                        </Button>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground border-t border-foreground/5 pt-2">
                    <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-2.5 w-3.5 rounded-[2px] border border-slate-800 bg-slate-100" />
                        External Entity
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-2.5 w-4 rounded-full border border-blue-600 bg-blue-50" />
                        Process
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                        <svg viewBox="0 0 16 12" className="h-3 w-4 shrink-0" aria-hidden="true">
                            <path d="M1.5 2.5C1.5 1.4 4.4 0.8 8 0.8s6.5 0.6 6.5 1.7v7c0 1.1-2.9 1.7-6.5 1.7s-6.5-0.6-6.5-1.7z" fill="#ecfdf5" stroke="#059669" strokeWidth="1.3" />
                            <ellipse cx="8" cy="2.5" rx="6.5" ry="1.7" fill="#ecfdf5" stroke="#059669" strokeWidth="1.3" />
                        </svg>
                        Data Store
                    </span>
                    <span className="ml-auto font-mono text-[10px] uppercase tracking-wider text-muted-foreground/75">
                        Gane-Sarson · Mermaid
                    </span>
                </div>
            </div>

            {/* Level Diagrams — matches MermaidRenderer card styling cleanly */}
            <div className="space-y-4">
                {renderedLevels.map((lvl) => {
                    const isSourceOpen = Boolean(openSourceKeys[lvl.key])
                    return (
                        <ErrorBoundary key={lvl.key} name={lvl.title}>
                            <div className="rounded-lg border border-foreground/10 bg-card overflow-hidden">
                                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-foreground/5">
                                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                                        <span className="inline-flex items-center rounded border border-foreground/15 bg-muted/40 px-1.5 py-0.5 text-[10px] font-mono font-medium uppercase tracking-wider text-foreground">
                                            L{lvl.level}
                                        </span>
                                        <h4 className="text-xs font-mono uppercase tracking-wider text-muted-foreground font-medium truncate">
                                            {lvl.title}
                                        </h4>
                                        {lvl.parentProcessId && (
                                            <span className="text-[11px] font-mono text-muted-foreground bg-muted/60 px-1.5 py-0.5 rounded">
                                                {lvl.parentProcessId}
                                            </span>
                                        )}
                                    </div>

                                    <div className="flex items-center gap-1.5">
                                        {lvl.nodes.length > 0 && (
                                            <span className="hidden sm:inline text-[11px] font-mono text-muted-foreground/80 mr-1">
                                                {lvl.nodes.length} nodes · {lvl.flows.length} flows
                                            </span>
                                        )}
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            className="h-6 px-2 text-[11px] gap-1"
                                            onClick={() => openMermaidLive(lvl.mermaidCode)}
                                            title="Open in Mermaid Live"
                                        >
                                            <ExternalLink className="h-3 w-3" />
                                            Live
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            className="h-6 px-2 text-[11px] gap-1"
                                            onClick={() => toggleSource(lvl.key)}
                                        >
                                            <Code2 className="h-3 w-3" />
                                            {isSourceOpen ? "Hide Source" : "Source"}
                                        </Button>
                                    </div>
                                </div>

                                <div className="p-3 sm:p-4">
                                    <MermaidRenderer
                                        chart={lvl.mermaidCode}
                                        title={lvl.title}
                                        variant="fluid"
                                    />
                                </div>

                                {isSourceOpen && (
                                    <div className="border-t border-foreground/10 bg-muted/20 p-3">
                                        <pre className="text-xs font-mono overflow-x-auto whitespace-pre-wrap text-foreground/90">
                                            {lvl.mermaidCode}
                                        </pre>
                                    </div>
                                )}
                            </div>
                        </ErrorBoundary>
                    )
                })}
            </div>
        </div>
    )
}

export default DFDViewer
