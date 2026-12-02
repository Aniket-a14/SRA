"use client"

import dynamic from "next/dynamic"
import type { DFDInput } from "@/components/DFDViewer"
import { normalizeDfdLevels } from "@/lib/dfd-mermaid"
import type { Diagram } from "@/types/analysis"

const DFDViewer = dynamic(() => import("@/components/DFDViewer"), {
    loading: () => (
        <div className="h-[320px] w-full flex items-center justify-center border border-dashed border-foreground/10 rounded-lg bg-muted/10 text-xs font-mono uppercase tracking-wider text-muted-foreground">
            Loading Data Flow Diagram…
        </div>
    ),
    ssr: false,
})

interface DFDDiagramSectionProps {
    data?: (DFDInput & { caption?: string; syntaxExplanation?: string }) | Diagram | string | null
}

export function DFDDiagramSection({ data }: DFDDiagramSectionProps) {
    const normalizedLevels = normalizeDfdLevels(data as DFDInput | string | null | undefined)
    const isEmpty = normalizedLevels.length === 0
    const syntaxExplanation =
        typeof data === "object" && data !== null && "syntaxExplanation" in data
            ? String((data as { syntaxExplanation?: string }).syntaxExplanation || "").trim()
            : ""

    return (
        <div className="space-y-4">
            <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                        <h3 className="text-lg font-medium">Data Flow Diagram</h3>
                        {!isEmpty && (
                            <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground border border-foreground/10 rounded px-1.5 py-0.5 bg-muted/30">
                                L0–L{normalizedLevels[normalizedLevels.length - 1]?.level ?? 0}
                            </span>
                        )}
                    </div>
                </div>
                {syntaxExplanation && !isEmpty && (
                    <p className="text-xs text-muted-foreground">{syntaxExplanation}</p>
                )}
            </div>

            {isEmpty ? (
                <div className="rounded-lg border border-foreground/10 bg-card p-6 text-center text-xs text-muted-foreground">
                    No Data Flow Diagram available.
                </div>
            ) : (
                <DFDViewer data={data as DFDInput | string} />
            )}
        </div>
    )
}
