"use client"

/** The five stages of the open document. Only meaningful on a document page. */
import { Bot, Database, FileText, Lock, ShieldCheck, Sparkles } from "lucide-react"
import { useParams, usePathname } from "next/navigation"
import { useLayer } from "@/lib/layer-context"
import { cn } from "@/lib/utils"

const layers = [
    { id: 1, label: "Structured Input", icon: FileText },
    { id: 2, label: "Validation Gate", icon: ShieldCheck },
    { id: 3, label: "Drafting", icon: Bot },
    { id: 4, label: "Refinement", icon: Sparkles },
    { id: 5, label: "Knowledge Base", icon: Database },
] as const

/** The id of the open document, or undefined on every other page (projects and teams have ids too). */
export function useOpenDocumentId(): string | undefined {
    const pathname = usePathname()
    const params = useParams()
    const id = params?.id as string | undefined
    return id && pathname?.startsWith("/analysis/") ? id : undefined
}

export function PipelineSteps() {
    const documentId = useOpenDocumentId()
    const { currentLayer, setLayer, isLayerLocked, maxAllowedLayer, isFinalized } = useLayer()
    if (!documentId) return null

    return (
        <div className="px-4 py-4 border-b border-foreground/10">
            <h2 className="mb-3 text-xs font-mono uppercase tracking-wide text-muted-foreground">
                Pipeline progress
            </h2>
            <div className="space-y-1">
                {layers.map((layer) => {
                    const Icon = layer.icon
                    const isLocked = isLayerLocked(layer.id)
                    const isActive = currentLayer === layer.id
                    const isDone = layer.id < maxAllowedLayer || (layer.id === 5 && isFinalized)

                    return (
                        <button
                            key={layer.id}
                            type="button"
                            disabled={isLocked}
                            onClick={() => !isLocked && setLayer(layer.id)}
                            className={cn(
                                "w-full flex items-center gap-2 px-2 py-2 text-sm text-left transition-colors",
                                isLocked && "opacity-40 cursor-not-allowed",
                                isActive ? "bg-foreground text-background" : "hover:bg-foreground/5"
                            )}
                        >
                            <span className={cn(
                                "h-1.5 w-1.5 rounded-full shrink-0",
                                isActive ? "bg-background" : isDone ? "bg-foreground" : "bg-foreground/20"
                            )} />
                            <Icon className="h-3.5 w-3.5 shrink-0" />
                            <span className="truncate">{layer.label}</span>
                            {isLocked && <Lock className="ml-auto h-3 w-3 opacity-50 shrink-0" />}
                        </button>
                    )
                })}
            </div>
        </div>
    )
}
