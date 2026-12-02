"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Network, RefreshCw, Sparkles, Binary, Shapes } from "lucide-react"
import { motion, AnimatePresence } from "framer-motion"
import { toast } from "sonner"
import { generateDFD } from "@/lib/analysis-api"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { resolveDefaultProviderSettings, type ProviderModelSettings } from "@/lib/default-provider"
import dynamic from "next/dynamic"
import type { DFDInput } from "@/components/DFDViewer"
import { normalizeDfdLevels } from "@/lib/dfd-mermaid"
import type { Diagram } from "@/types/analysis"

const DFDViewer = dynamic(() => import("@/components/DFDViewer"), {
    loading: () => (
        <div className="h-[400px] w-full flex items-center justify-center bg-muted/5 animate-pulse">
            Loading DFD...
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
    const [loadingPhase, setLoadingPhase] = useState(0)

    const loadingPhases = [
        { icon: <Sparkles className="h-5 w-5" />, text: "Contextualizing Requirements..." },
        { icon: <Binary className="h-5 w-5" />, text: "Extracting Data Entities..." },
        { icon: <Network className="h-5 w-5" />, text: `Architecting Level 0–${maxLevel} Flows...` },
        { icon: <Shapes className="h-5 w-5" />, text: "Compiling Mermaid DFD..." },
    ]

    const effectiveData = localData || (data as DFDInput | string | null | undefined)
    const normalizedLevels = normalizeDfdLevels(effectiveData)
    const isEmpty = normalizedLevels.length === 0

    const handleGenerate = async () => {
        if (!token) return

        setIsLoading(true)
        setLoadingPhase(0)

        const phaseInterval = setInterval(() => {
            setLoadingPhase((prev) => (prev + 1) % loadingPhases.length)
        }, 2500)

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
            clearInterval(phaseInterval)
            setIsLoading(false)
        }
    }

    if (isLoading) {
        return (
            <Card className="bg-slate-900 border-slate-800 w-full min-h-[400px] flex items-center justify-center relative overflow-hidden shadow-2xl">
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(59,130,246,0.1),transparent)]" />

                <div className="flex flex-col items-center gap-6 relative z-10">
                    <div className="relative h-20 w-20">
                        <motion.div
                            className="absolute inset-0 border-4 border-blue-500/20 rounded-full"
                            animate={{ rotate: 360 }}
                            transition={{ duration: 4, repeat: Infinity, ease: "linear" }}
                        />
                        <motion.div
                            className="absolute inset-0 border-t-4 border-blue-500 rounded-full"
                            animate={{ rotate: 360 }}
                            transition={{ duration: 1, repeat: Infinity, ease: "linear" }}
                        />
                        <div className="absolute inset-0 flex items-center justify-center">
                            <AnimatePresence mode="wait">
                                <motion.div
                                    key={loadingPhase}
                                    initial={{ opacity: 0, scale: 0.5 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0, scale: 0.5 }}
                                    className="text-blue-400"
                                >
                                    {loadingPhases[loadingPhase].icon}
                                </motion.div>
                            </AnimatePresence>
                        </div>
                    </div>

                    <div className="text-center space-y-1">
                        <AnimatePresence mode="wait">
                            <motion.p
                                key={loadingPhase}
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -10 }}
                                className="text-lg font-medium text-white tracking-tight"
                            >
                                {loadingPhases[loadingPhase].text}
                            </motion.p>
                        </AnimatePresence>
                        <p className="text-xs text-slate-500 uppercase tracking-widest font-bold">
                            Mermaid DFD Compiler
                        </p>
                    </div>
                </div>

                <motion.div
                    className="absolute bottom-0 left-0 h-1 bg-blue-500"
                    animate={{ width: "100%" }}
                    transition={{ duration: 10, ease: "easeInOut" }}
                />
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
