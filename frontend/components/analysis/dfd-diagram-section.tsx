"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Network, RefreshCw } from "lucide-react"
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

    if (isLoading) {
        return (
            <Card className="bg-card border-border overflow-hidden">
                <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3 border-b border-border/60">
                    <CardTitle className="flex items-center gap-2 text-lg">
                        <Network className="h-5 w-5 text-primary" />
                        Data Flow Diagram
                    </CardTitle>
                    <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                        Generating L0–L{maxLevel}
                    </span>
                </CardHeader>
                <CardContent className="p-4 sm:p-6 bg-muted/5">
                    <DfdLoadingState maxLevel={maxLevel} />
                </CardContent>
            </Card>
        )
    }

    if (isEmpty) {
        return (
            <Card className="bg-card border-dashed">
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-lg">
                        <Network className="h-5 w-5 text-primary" />
                        Data Flow Diagram
                    </CardTitle>
                </CardHeader>
                <CardContent className="h-[220px] flex flex-col items-center justify-center gap-4">
                    <p className="text-sm text-muted-foreground">No DFD generated yet.</p>
                    {canEdit && (
                        <div className="flex flex-wrap items-center justify-center gap-2">
                            {([1, 2, 3] as const).map((lvl) => (
                                <Button
                                    key={lvl}
                                    type="button"
                                    size="sm"
                                    variant={maxLevel === lvl ? "default" : "outline"}
                                    className="h-8 px-2.5 text-xs"
                                    onClick={() => setMaxLevel(lvl)}
                                >
                                    L0–L{lvl}
                                </Button>
                            ))}
                            <Button onClick={handleGenerate} variant="outline" className="gap-2">
                                <Network className="h-4 w-4" />
                                Generate DFD
                            </Button>
                        </div>
                    )}
                </CardContent>
            </Card>
        )
    }

    return (
        <Card className="bg-card border-border overflow-hidden">
            <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-2 pb-3">
                <CardTitle className="flex items-center gap-2 text-lg">
                    <Network className="h-5 w-5 text-primary" />
                    Data Flow Diagram
                </CardTitle>
                {canEdit && (
                    <div className="flex items-center gap-1.5">
                        {([1, 2, 3] as const).map((lvl) => (
                            <Button
                                key={lvl}
                                type="button"
                                size="sm"
                                variant={maxLevel === lvl ? "secondary" : "ghost"}
                                className="h-7 px-2 text-xs"
                                onClick={() => setMaxLevel(lvl)}
                                title={`Generate up to Level ${lvl}`}
                            >
                                L0–L{lvl}
                            </Button>
                        ))}
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={handleGenerate}
                            title="Regenerate DFD"
                            className="h-7 gap-1.5 text-xs"
                        >
                            <RefreshCw className="h-3.5 w-3.5 text-muted-foreground" />
                            Regenerate
                        </Button>
                    </div>
                )}
            </CardHeader>
            <CardContent className="p-3 sm:p-6 bg-muted/5">
                <DFDViewer data={effectiveData} />
            </CardContent>
        </Card>
    )
}
