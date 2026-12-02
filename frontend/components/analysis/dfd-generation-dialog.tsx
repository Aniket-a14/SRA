"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog"
import { Check, Loader2, Network, RefreshCw, Save, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { generateDFD } from "@/lib/analysis-api"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { resolveDefaultProviderSettings, type ProviderModelSettings } from "@/lib/default-provider"
import DFDViewer, { type DFDDirection, type DFDInput } from "@/components/DFDViewer"

interface BaseDFDGenerationDialogProps {
    projectName: string
    description: string
    srsContent?: string
    settings?: ProviderModelSettings
    initialData?: DFDInput | null
    canSave?: boolean
    onSave?: (dfd: DFDInput) => Promise<void> | void
    trigger?: React.ReactElement | null
}

interface ControlledDFDGenerationDialogProps extends BaseDFDGenerationDialogProps {
    open: boolean
    onOpenChange: (open: boolean) => void
}

interface UncontrolledDFDGenerationDialogProps extends BaseDFDGenerationDialogProps {
    open?: never
    onOpenChange?: never
}

export type DFDGenerationDialogProps = ControlledDFDGenerationDialogProps | UncontrolledDFDGenerationDialogProps

const DEPTH_OPTIONS: Array<{ value: 1 | 2 | 3; label: string; hint: string }> = [
    { value: 1, label: "Standard (Level 0 & 1)", hint: "Context boundary + top-level processes" },
    { value: 2, label: "Detailed (Level 0–2)", hint: "Adds Level 2 sub-process decompositions" },
    { value: 3, label: "Deep (Up to Level 3)", hint: "Adds Level 2 & Level 3 granular flows" },
]

export function DFDGenerationDialog({
    projectName,
    description,
    srsContent,
    settings,
    initialData = null,
    canSave = false,
    onSave,
    open: controlledOpen,
    onOpenChange: setControlledOpen,
    trigger,
}: DFDGenerationDialogProps) {
    const { token } = useAuth()
    const authFetch = useAuthFetch()
    const [internalOpen, setInternalOpen] = useState(false)
    const isControlled = controlledOpen !== undefined
    const isOpen = isControlled ? controlledOpen : internalOpen
    const setIsOpen = (nextOpen: boolean) => {
        if (setControlledOpen) {
            setControlledOpen(nextOpen)
        } else {
            setInternalOpen(nextOpen)
        }
    }

    const [maxLevel, setMaxLevel] = useState<1 | 2 | 3>(2)
    const [direction, setDirection] = useState<"auto" | DFDDirection>("auto")
    const [focusProcess, setFocusProcess] = useState("")
    const [isLoading, setIsLoading] = useState(false)
    const [isSaving, setIsSaving] = useState(false)
    const [savedJustNow, setSavedJustNow] = useState(false)
    const [generatedData, setGeneratedData] = useState<DFDInput | null>(null)
    const [isCleared, setIsCleared] = useState(false)

    const data = isCleared ? null : (generatedData ?? initialData)

    const handleGenerate = async () => {
        if (!token) {
            toast.error("Sign in to generate a DFD")
            return
        }
        setIsLoading(true)
        setSavedJustNow(false)
        try {
            const resolvedSettings = await resolveDefaultProviderSettings(authFetch, settings)
            const result = await generateDFD(token, {
                projectName,
                description,
                srsContent,
                maxLevel,
                ...(direction !== "auto" ? { direction: direction as "LR" | "TB" } : {}),
                ...(focusProcess.trim() ? { focusProcess: focusProcess.trim() } : {}),
                ...(resolvedSettings ? { settings: resolvedSettings } : {}),
            }, authFetch)
            setGeneratedData(result)
            setIsCleared(false)
            toast.success(`Generated multi-level Mermaid DFD (Level 0 to Level ${maxLevel})`)
        } catch (err: unknown) {
            console.error(err)
            const errorMessage = err instanceof Error ? err.message : "Failed to generate DFD"
            toast.error(errorMessage)
        } finally {
            setIsLoading(false)
        }
    }

    const handleSaveToSpec = async () => {
        if (!data || !onSave) return
        setIsSaving(true)
        try {
            await onSave(data)
            setSavedJustNow(true)
            toast.success("DFD saved to specification appendices")
        } catch (err: unknown) {
            console.error(err)
            const errorMessage = err instanceof Error ? err.message : "Failed to save DFD"
            toast.error(errorMessage)
        } finally {
            setIsSaving(false)
        }
    }

    return (
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
            {trigger !== null && (
                <DialogTrigger asChild>
                    {trigger || (
                        <Button variant="outline" className="gap-2">
                            <Network className="h-4 w-4" />
                            Generate DFD
                        </Button>
                    )}
                </DialogTrigger>
            )}
            <DialogContent className="w-[calc(100vw-2rem)] sm:max-w-5xl max-h-[88vh] p-0 overflow-hidden flex flex-col gap-0">
                <DialogHeader className="px-6 pt-6 pb-4 border-b shrink-0">
                    <DialogTitle className="flex items-center gap-2">
                        <Network className="h-5 w-5 text-primary" />
                        Multi-Level Data Flow Diagram (Mermaid)
                    </DialogTitle>
                    <DialogDescription>
                        Generate hierarchical Gane-Sarson DFDs from Level 0 Context through Level 1 and Level 2+ sub-process decompositions.
                    </DialogDescription>
                </DialogHeader>

                <div className="flex-1 min-h-0 min-w-0 overflow-y-auto px-6 py-4 space-y-4">
                    {/* Options Bar */}
                    <div className="rounded-lg border border-border bg-muted/20 p-4 space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div className="space-y-1.5">
                                <Label className="text-xs font-medium">Decomposition Depth</Label>
                                <div className="flex flex-wrap gap-1.5">
                                    {DEPTH_OPTIONS.map((opt) => (
                                        <Button
                                            key={opt.value}
                                            type="button"
                                            size="sm"
                                            variant={maxLevel === opt.value ? "default" : "outline"}
                                            className="h-7 px-2.5 text-xs"
                                            onClick={() => setMaxLevel(opt.value)}
                                            disabled={isLoading}
                                            title={opt.hint}
                                        >
                                            L0–L{opt.value}
                                        </Button>
                                    ))}
                                </div>
                                <p className="text-[11px] text-muted-foreground">
                                    {DEPTH_OPTIONS.find((o) => o.value === maxLevel)?.hint}
                                </p>
                            </div>

                            <div className="space-y-1.5">
                                <Label className="text-xs font-medium">Layout Direction</Label>
                                <div className="flex flex-wrap gap-1.5">
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant={direction === "auto" ? "default" : "outline"}
                                        className="h-7 px-2.5 text-xs"
                                        onClick={() => setDirection("auto")}
                                        disabled={isLoading}
                                    >
                                        Auto
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant={direction === "LR" ? "default" : "outline"}
                                        className="h-7 px-2.5 text-xs"
                                        onClick={() => setDirection("LR")}
                                        disabled={isLoading}
                                    >
                                        Left → Right (LR)
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant={direction === "TB" ? "default" : "outline"}
                                        className="h-7 px-2.5 text-xs"
                                        onClick={() => setDirection("TB")}
                                        disabled={isLoading}
                                    >
                                        Top → Bottom (TB)
                                    </Button>
                                </div>
                                <p className="text-[11px] text-muted-foreground">
                                    Auto uses LR for Context (Level 0) and TB for deeper levels.
                                </p>
                            </div>

                            <div className="space-y-1.5">
                                <Label htmlFor="dfd-focus-process" className="text-xs font-medium">
                                    Focus Process (Optional)
                                </Label>
                                <Input
                                    id="dfd-focus-process"
                                    value={focusProcess}
                                    onChange={(e) => setFocusProcess(e.target.value)}
                                    placeholder="e.g. Payment Gateway, Auth Flow"
                                    className="h-8 text-xs"
                                    disabled={isLoading}
                                />
                                <p className="text-[11px] text-muted-foreground">
                                    Prioritizes which process gets expanded in Level 2+.
                                </p>
                            </div>
                        </div>
                    </div>

                    {!data && !isLoading && (
                        <div className="flex flex-col items-center justify-center py-12 px-4 rounded-lg border border-dashed bg-muted/10 text-center gap-4">
                            <p className="text-sm text-muted-foreground max-w-md">
                                Choose your decomposition depth above and generate crisp, balanced Mermaid Data Flow Diagrams for{" "}
                                <span className="font-medium text-foreground">{projectName}</span>.
                            </p>
                            <Button onClick={handleGenerate} size="lg" className="gap-2">
                                <Sparkles className="h-4 w-4" />
                                Generate Multi-Level DFD
                            </Button>
                        </div>
                    )}

                    {isLoading && (
                        <div className="flex flex-col items-center justify-center py-16 gap-3 rounded-lg border bg-muted/10">
                            <Loader2 className="h-8 w-8 animate-spin text-primary" />
                            <p className="text-sm text-muted-foreground">
                                Generating Level 0 through Level {maxLevel} Mermaid DFDs...
                            </p>
                        </div>
                    )}

                    {data && !isLoading && (
                        <DFDViewer data={data} />
                    )}
                </div>

                <DialogFooter className="px-6 py-3 border-t bg-muted/10 shrink-0 flex flex-wrap items-center justify-between gap-2 sm:justify-between">
                    <div className="flex items-center gap-2">
                        {data && (
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                    setGeneratedData(null)
                                    setIsCleared(true)
                                    setSavedJustNow(false)
                                }}
                                disabled={isLoading || isSaving}
                            >
                                Reset
                            </Button>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {onSave && canSave && data && (
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="gap-1.5"
                                onClick={handleSaveToSpec}
                                disabled={isLoading || isSaving}
                            >
                                {isSaving ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : savedJustNow ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                    <Save className="h-3.5 w-3.5" />
                                )}
                                {savedJustNow ? "Saved to Spec" : "Save to Specification"}
                            </Button>
                        )}
                        <Button
                            type="button"
                            size="sm"
                            className="gap-1.5"
                            onClick={handleGenerate}
                            disabled={isLoading || isSaving}
                        >
                            {isLoading ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                                <RefreshCw className="h-3.5 w-3.5" />
                            )}
                            {data ? "Regenerate DFD" : "Generate DFD"}
                        </Button>
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
