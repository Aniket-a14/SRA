"use client"

import React, { useState, useEffect, useMemo } from 'react';
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { MermaidRenderer } from "@/components/mermaid-renderer"
import { Edit2, Save, ExternalLink, Loader2, Sparkles, AlertTriangle, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { resolveDefaultProviderSettings } from "@/lib/default-provider"
import { extractErrorMessage } from "@/lib/api-response"
import { throttle } from "@/lib/utils"
import {
    MERMAID_DIAGRAM_CATALOG,
    detectMermaidType,
    formatDiagramTypeLabel,
    getDiagramStarterTemplate,
} from "@/lib/mermaid-theme"
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle,
    SheetTrigger,
} from "@/components/ui/sheet"

export interface DiagramMetadataUpdate {
    type?: string
    title?: string
    appliesTo?: string
    rationale?: string
    caption?: string
}

interface DiagramEditorProps {
    title: string
    initialCode: string
    diagramType?: string
    caption?: string
    appliesTo?: string
    rationale?: string
    syntaxExplanation?: string
    canEdit?: boolean
    allowMetadataEdit?: boolean
    onSave: (newCode: string, options?: { inPlace?: boolean; metadata?: DiagramMetadataUpdate }) => Promise<void>
    onDelete?: () => Promise<void>
    onOpenChange?: (isOpen: boolean) => void
}

export function DiagramEditor({
    title,
    initialCode,
    diagramType,
    caption,
    appliesTo,
    rationale,
    syntaxExplanation,
    canEdit = true,
    allowMetadataEdit = false,
    onSave,
    onDelete,
    onOpenChange,
}: DiagramEditorProps) {
    const [open, setOpen] = useState(false)
    const [code, setCode] = useState(initialCode)
    const [draftTitle, setDraftTitle] = useState(title)
    const [draftType, setDraftType] = useState(diagramType || detectMermaidType(initialCode))
    const [draftAppliesTo, setDraftAppliesTo] = useState(appliesTo || "")
    const [draftRationale, setDraftRationale] = useState(rationale || "")
    const [draftCaption, setDraftCaption] = useState(caption || "")
    const [isSaving, setIsSaving] = useState(false)
    const [isDeleting, setIsDeleting] = useState(false)
    const [lastError, setLastError] = useState<string | null>(null)
    const [isRepairing, setIsRepairing] = useState(false)
    const [failedCodes, setFailedCodes] = useState<Set<string>>(new Set())
    const { token } = useAuth()
    const authFetch = useAuthFetch()

    // Sync if props change externally
    useEffect(() => {
        Promise.resolve().then(() => {
            setCode(initialCode)
            setDraftTitle(title)
            setDraftType(diagramType || detectMermaidType(initialCode))
            setDraftAppliesTo(appliesTo || "")
            setDraftRationale(rationale || "")
            setDraftCaption(caption || "")
        })
    }, [initialCode, title, diagramType, appliesTo, rationale, caption])

    const handleOpenChange = (newOpen: boolean) => {
        setOpen(newOpen)
        onOpenChange?.(newOpen)
    }

    const handleSave = throttle(async () => {
        setIsSaving(true)
        try {
            const metadata: DiagramMetadataUpdate | undefined = allowMetadataEdit
                ? {
                      type: draftType,
                      title: draftTitle.trim() || title,
                      appliesTo: draftAppliesTo.trim() || undefined,
                      rationale: draftRationale.trim() || undefined,
                      caption: draftCaption.trim() || undefined,
                  }
                : undefined
            await onSave(code, metadata ? { metadata } : undefined)
            setOpen(false)
            onOpenChange?.(false)
            toast.success("Diagram saved successfully")
        } catch {
            toast.error("Failed to save diagram")
        } finally {
            setIsSaving(false)
        }
    }, 2000)

    const handleDelete = async () => {
        if (!onDelete || isDeleting) return
        setIsDeleting(true)
        try {
            await onDelete()
            toast.success("Diagram removed")
        } catch {
            toast.error("Failed to remove diagram")
        } finally {
            setIsDeleting(false)
        }
    }

    const openLiveEditor = () => {
        const state = {
            code: code,
            mermaid: { theme: 'base' },
            autoSync: true,
            updateDiagram: true
        }
        const json = JSON.stringify(state)
        // Browser-safe base64 encoding for UTF-8 strings
        const data = window.btoa(encodeURIComponent(json).replace(/%([0-9A-F]{2})/g,
            function toSolidBytes(match, p1) {
                return String.fromCharCode(parseInt(p1, 16));
            }))
        window.open(`https://mermaid.live/edit#base64:${data}`, '_blank')
    }

    const repairWithAI = useMemo(() => throttle(async () => {
        if (!lastError) return

        setIsRepairing(true)
        try {
            const settings = await resolveDefaultProviderSettings(authFetch)
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/analyze/repair-diagram`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({
                    code: code,
                    error: lastError,
                    syntaxExplanation: syntaxExplanation,
                    ...(settings ? { settings } : {})
                })
            })

            if (!res.ok) {
                const errBody = await res.json().catch(() => ({}))
                throw new Error(extractErrorMessage(errBody, "Repair failed"))
            }

            const json = await res.json()
            // repairDiagram responds with successResponse(res, { code }) → { data: { code } }.
            // Reading `json.code` here was always undefined, so the repaired diagram was
            // silently discarded and auto-repair appeared to do nothing.
            const data = json?.data ?? json
            if (data.code && data.code !== code) {
                const repairedCode = data.code
                // Mark the old code as failed so we don't try it again
                setFailedCodes(prev => new Set(prev).add(code))

                setCode(repairedCode)
                setLastError(null)

                toast.success("Intelligent repair successful", { id: "repair-status" })
                try {
                    await onSave(repairedCode, { inPlace: true })
                    toast.success("Diagram fixed and saved", { id: "repair-status" })
                } catch (saveErr) {
                    console.error("Auto-save failed:", saveErr)
                    toast.error("Fixed locally, but failed to save.", { id: "repair-status" })
                }
            } else {
                // If the AI returned the same code, it means it couldn't fix it.
                setFailedCodes(prev => new Set(prev).add(code))
                toast.error("AI couldn't repair this diagram automatically")
            }
        } catch (error) {
            console.error(error)
            setFailedCodes(prev => new Set(prev).add(code))
            toast.error("Failed to repair diagram")
        } finally {
            setIsRepairing(false)
        }
    }, 3000), [code, lastError, token, authFetch, onSave, syntaxExplanation])

    const [repairAttempts, setRepairAttempts] = useState(0)

    // Reset attempts when a new diagram is loaded
    useEffect(() => {
        Promise.resolve().then(() => {
            setRepairAttempts(0)
            setFailedCodes(new Set())
        })
    }, [initialCode])

    // Automatic Repair: only attempt auto-heal when user has edit access so read-only viewers never trigger LLM/PUT mutations
    useEffect(() => {
        if (canEdit && lastError && !isRepairing && !failedCodes.has(code) && repairAttempts < 3) {
            console.log(`Auto-repairing diagram error (Attempt ${repairAttempts + 1}/3)...`)
            Promise.resolve().then(() => {
                setRepairAttempts(prev => prev + 1)
                repairWithAI()
            })
        } else if (lastError && failedCodes.has(code)) {
            console.warn("Skipping repair for failed code.")
        }
    }, [canEdit, lastError, code, isRepairing, failedCodes, repairWithAI, repairAttempts])

    const resolvedType = diagramType || detectMermaidType(initialCode)

    return (
        <div className="space-y-3 flex flex-col">
            <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="inline-flex items-center rounded-sm border border-foreground/15 bg-muted/45 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                            {formatDiagramTypeLabel(resolvedType)}
                        </span>
                        <h3 className="text-base font-medium truncate">{title}</h3>
                        {appliesTo && (
                            <span className="text-xs font-mono text-muted-foreground bg-muted/50 px-1.5 py-0.5 rounded-sm">
                                {appliesTo}
                            </span>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button variant="outline" size="sm" onClick={openLiveEditor}>
                            <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
                            Mermaid Live
                        </Button>
                        {canEdit && (
                        <Sheet open={open} onOpenChange={handleOpenChange}>
                            <SheetTrigger asChild>
                                <Button size="sm">
                                    <Edit2 className="mr-1.5 h-3.5 w-3.5" />
                                    Edit Diagram
                                </Button>
                            </SheetTrigger>
                            <SheetContent side="right" className="w-full sm:max-w-4xl sm:w-[80vw] flex flex-col h-full p-0">
                                <div className="p-6 pb-3 shrink-0 space-y-3">
                                    <SheetHeader>
                                        <SheetTitle>Edit {title}</SheetTitle>
                                        <SheetDescription>
                                            Modify the Mermaid 12.x definition below. Live preview updates automatically.
                                        </SheetDescription>
                                    </SheetHeader>
                                    {allowMetadataEdit && (
                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                                            <div>
                                                <label className="text-[11px] font-mono uppercase text-muted-foreground block mb-1">Diagram Type</label>
                                                <select
                                                    value={draftType}
                                                    onChange={(e) => {
                                                        const nextType = e.target.value
                                                        setDraftType(nextType)
                                                        if (!code.trim() || code.trim() === getDiagramStarterTemplate(draftType).trim()) {
                                                            setCode(getDiagramStarterTemplate(nextType))
                                                        }
                                                    }}
                                                    className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs font-mono"
                                                >
                                                    {MERMAID_DIAGRAM_CATALOG.map((entry) => (
                                                        <option key={entry.type} value={entry.type}>
                                                            {entry.label} ({entry.type})
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>
                                            <div>
                                                <label className="text-[11px] font-mono uppercase text-muted-foreground block mb-1">Title</label>
                                                <Input
                                                    value={draftTitle}
                                                    onChange={(e) => setDraftTitle(e.target.value)}
                                                    className="h-8 text-xs"
                                                    placeholder="Diagram title"
                                                />
                                            </div>
                                            <div>
                                                <label className="text-[11px] font-mono uppercase text-muted-foreground block mb-1">Applies To</label>
                                                <Input
                                                    value={draftAppliesTo}
                                                    onChange={(e) => setDraftAppliesTo(e.target.value)}
                                                    className="h-8 text-xs font-mono"
                                                    placeholder="e.g. REQ-001 or Auth"
                                                />
                                            </div>
                                            <div className="sm:col-span-2">
                                                <label className="text-[11px] font-mono uppercase text-muted-foreground block mb-1">Selection Rationale</label>
                                                <Input
                                                    value={draftRationale}
                                                    onChange={(e) => setDraftRationale(e.target.value)}
                                                    className="h-8 text-xs"
                                                    placeholder="Why this diagram type fits this feature..."
                                                />
                                            </div>
                                            <div>
                                                <label className="text-[11px] font-mono uppercase text-muted-foreground block mb-1">Caption</label>
                                                <Input
                                                    value={draftCaption}
                                                    onChange={(e) => setDraftCaption(e.target.value)}
                                                    className="h-8 text-xs"
                                                    placeholder="Short figure caption"
                                                />
                                            </div>
                                        </div>
                                    )}
                                    {syntaxExplanation && (
                                        <div className="p-3 border rounded-md bg-muted/40 text-xs font-mono whitespace-pre-wrap">
                                            <p className="font-semibold mb-1">DIAGRAM NOTES:</p>
                                            {syntaxExplanation}
                                        </div>
                                    )}
                                </div>

                                <div className="flex-1 min-h-0 overflow-y-auto p-6 pt-0">
                                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 h-full min-h-[420px]">
                                        <div className="h-full flex flex-col gap-2">
                                            <div className="flex items-center justify-between">
                                                <h4 className="font-medium text-sm">Mermaid Code</h4>
                                                {allowMetadataEdit && (
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="sm"
                                                        className="h-6 px-2 text-[11px] font-mono"
                                                        onClick={() => setCode(getDiagramStarterTemplate(draftType))}
                                                    >
                                                        Insert Starter
                                                    </Button>
                                                )}
                                            </div>
                                            <Textarea
                                                value={code}
                                                onChange={(e) => setCode(e.target.value)}
                                                className="font-mono text-sm h-full min-h-[300px] resize-none p-4 leading-relaxed flex-1"
                                                placeholder="Enter Mermaid syntax here..."
                                            />
                                        </div>
                                        <div className="h-full flex flex-col gap-2">
                                            <div className="flex items-center justify-between">
                                                <h4 className="font-medium text-sm">Live Preview</h4>
                                                {lastError && (
                                                    <Button
                                                        variant="ghost"
                                                        size="sm"
                                                        onClick={() => repairWithAI()}
                                                        disabled={isRepairing}
                                                        className="h-6 text-xs text-amber-600 hover:text-amber-700 hover:bg-amber-50"
                                                    >
                                                        {isRepairing ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : <Sparkles className="h-3 w-3 mr-1" />}
                                                        Auto-Fix with AI
                                                    </Button>
                                                )}
                                            </div>
                                            <div className="border rounded-md overflow-hidden bg-muted/15 p-3 relative flex-1 flex flex-col min-h-[300px]">
                                                <div className="flex-1 overflow-auto min-h-0">
                                                    <MermaidRenderer
                                                        chart={code}
                                                        title={`${draftTitle || title} (Preview)`}
                                                        diagramType={draftType}
                                                        variant="fluid"
                                                        className="shadow-none border-0"
                                                        onError={(err) => setLastError(err)}
                                                    />
                                                </div>

                                                {/* Explicit Error Display */}
                                                {lastError && (
                                                    <div className="mt-2 p-3 bg-red-50 border border-red-200 rounded text-xs text-red-600 font-mono overflow-auto max-h-[100px] flex gap-2">
                                                        <AlertTriangle className="h-4 w-4 shrink-0" />
                                                        <div className="flex-1">
                                                            <p className="font-bold mb-1">Syntax Error:</p>
                                                            {lastError}
                                                        </div>
                                                    </div>
                                                )}

                                                {isRepairing && (
                                                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-card/80 z-20 backdrop-blur-sm transition-all duration-300">
                                                        <Loader2 className="h-8 w-8 animate-spin text-primary mb-2" />
                                                        <p className="text-sm font-medium animate-pulse">Intelligent Repair in Progress...</p>
                                                        <p className="text-xs text-muted-foreground mt-1">Applying Diagram Authority Rules</p>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <div className="p-6 border-t mt-auto bg-background z-10 flex justify-between gap-2">
                                    <div>
                                        {onDelete && (
                                            <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={handleDelete} disabled={isDeleting || isSaving}>
                                                <Trash2 className="h-4 w-4 mr-1.5" />
                                                {isDeleting ? "Removing..." : "Remove"}
                                            </Button>
                                        )}
                                    </div>
                                    <div className="flex gap-2">
                                        <Button variant="outline" onClick={() => { handleOpenChange(false); setCode(initialCode); }}>
                                            Cancel
                                        </Button>
                                        <Button onClick={handleSave} disabled={isSaving}>
                                            <Save className="h-4 w-4 mr-2" />
                                            {isSaving ? "Saving..." : "Save Changes"}
                                        </Button>
                                    </div>
                                </div>
                            </SheetContent>
                        </Sheet>
                        )}
                        {canEdit && onDelete && (
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 text-muted-foreground hover:text-destructive"
                                onClick={handleDelete}
                                disabled={isDeleting}
                                title="Remove diagram"
                                aria-label={`Remove ${title}`}
                            >
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        )}
                    </div>
                </div>
                {rationale && (
                    <p className="text-xs text-muted-foreground">{rationale}</p>
                )}
            </div>

            {/* Bounded editorial view in the main flow */}
            <div className="relative">
                <MermaidRenderer
                    key={initialCode}
                    chart={initialCode}
                    title={title}
                    diagramType={resolvedType}
                    caption={caption}
                    appliesTo={appliesTo}
                    variant="card"
                    onError={(err) => setLastError(err)}
                />
                {isRepairing && !open && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-card/80 z-20 backdrop-blur-sm transition-all duration-300">
                        <Loader2 className="h-8 w-8 animate-spin text-primary mb-2" />
                        <p className="text-sm font-medium animate-pulse">Repairing Syntax...</p>
                    </div>
                )}
            </div>
        </div>
    )
}
