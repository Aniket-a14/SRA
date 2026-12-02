"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { RefreshCw, Network } from "lucide-react"
import { toast } from "sonner"
import { generateDFD } from "@/lib/analysis-api"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { resolveDefaultProviderSettings, type ProviderModelSettings } from "@/lib/default-provider"
import dynamic from "next/dynamic"
import type { DFDInput } from "@/components/DFDViewer"
import { DfdLoadingState } from "@/components/analysis/dfd-loading-state"
import { normalizeDfdLevels } from "@/lib/dfd-mermaid"
import type { Diagram } from "@/types/analysis"

const DFDViewer = dynamic(() => import("@/components/DFDViewer"), {
    loading: () => (
        <div className="h-[320px] w-full flex items-center justify-center border border-dashed border-foreground/10 rounded-lg bg-muted/10 text-xs font-mono uppercase tracking-wider text-muted-foreground">
            Loading Data Flow Diagram…
        </div>
    ),
    ssr: false, // Mermaid uses DOM measurement APIs
})

interface DFDDiagramSectionProps {
    data?: (DFDInput & { caption?: string; syntaxExplanation?: string }) | Diagram | string | null
    projectId?: string
    projectTitle: string
    description: string
    srsContent?: string
    settings?: ProviderModelSettings
    canEdit?: boolean
    onUpdate?: (newData: DFDInput) => void
}

export function DFDDiagramSection({
    data,
    projectTitle,
    description,
    srsContent,
    settings,
    canEdit = true,
    onUpdate,
}: DFDDiagramSectionProps) {
    const { token } = useAuth()
    const authFetch = useAuthFetch()
    const [isLoading, setIsLoading] = useState(false)
    const [localData, setLocalData] = useState<DFDInput | null>(null)
    const [maxLevel, setMaxLevel] = useState<1 | 2 | 3>(2)

    const effectiveData = localData || (data as DFDInput | string | null | undefined)
    const normalizedLevels = normalizeDfdLevels(effectiveData)
    const isEmpty = normalizedLevels.length === 0
    const syntaxExplanation =
        typeof effectiveData === "object" && effectiveData !== null && "syntaxExplanation" in effectiveData
            ? String((effectiveData as { syntaxExplanation?: string }).syntaxExplanation || "").trim()
            : ""

    const handleGenerate = async () => {
        if (!token) return

        setIsLoading(true)
        try {
            const resolvedSettings = await resolveDefaultProviderSettings(authFetch, settings)
            const result = await generateDFD(
                token,
                {
                    projectName: projectTitle,
                    description,
                    srsContent,
                    maxLevel,
                    ...(resolvedSettings ? { settings: resolvedSettings } : {}),
                },
                authFetch
            )

            setLocalData(result)
            if (onUpdate) {
                onUpdate(result)
            }
            toast.success(`Generated Mermaid DFD (Level 0 to Level ${maxLevel})`)
        } catch (err) {
            console.error("[DFD] Generation failed:", err)
            toast.error("Failed to generate DFD")
        } finally {
            setIsLoading(false)
        }
    }

    const header = (
        <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                    <h3 className="text-lg font-medium">Data Flow Diagram</h3>
                    {!isEmpty && !isLoading && (
                        <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground border border-foreground/10 rounded px-1.5 py-0.5 bg-muted/30">
                            L0–L{normalizedLevels[normalizedLevels.length - 1]?.level ?? 0}
                        </span>
                    )}
                </div>

                {canEdit && (
                    <div className="flex items-center gap-2">
                        <div className="inline-flex items-center rounded-md border border-foreground/10 bg-muted/20 p-0.5">
                            {([1, 2, 3] as const).map((lvl) => (
                                <Button
                                    key={lvl}
                                    type="button"
                                    size="sm"
                                    variant={maxLevel === lvl ? "secondary" : "ghost"}
                                    className="h-6 px-2 text-[11px]"
                                    onClick={() => setMaxLevel(lvl)}
                                    disabled={isLoading}
                                    title={`Generate Level 0 through Level ${lvl}`}
                                >
                                    L0–L{lvl}
                                </Button>
                            ))}
                        </div>
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={handleGenerate}
                            disabled={isLoading}
                            title={isEmpty ? "Generate DFD" : "Regenerate DFD with selected depth"}
                            className="h-8 gap-1.5 text-xs"
                        >
                            {isEmpty ? (
                                <Network className="h-3.5 w-3.5" />
                            ) : (
                                <RefreshCw className="h-3.5 w-3.5" />
                            )}
                            {isEmpty ? "Generate DFD" : "Regenerate"}
                        </Button>
                    </div>
                )}
            </div>
            {syntaxExplanation && !isLoading && (
                <p className="text-xs text-muted-foreground">{syntaxExplanation}</p>
            )}
        </div>
    )

    if (isLoading) {
        return (
            <div className="space-y-4">
                {header}
                <DfdLoadingState maxLevel={maxLevel} />
            </div>
        )
    }

    if (isEmpty) {
        return (
            <div className="space-y-4">
                {header}
                <div className="rounded-lg border border-dashed border-foreground/15 bg-card/50 p-8 text-center space-y-3">
                    <p className="text-sm text-muted-foreground">
                        No Data Flow Diagram included in this legacy specification. Generate Level 0–{maxLevel} Mermaid models above.
                    </p>
                </div>
            </div>
        )
    }

    return (
        <div className="space-y-4">
            {header}
            <DFDViewer data={effectiveData} />
        </div>
    )
}
