"use client"

import { useEffect, useRef, useState } from "react"
import { Copy, Check, Download, ZoomIn, ZoomOut, RotateCcw } from "lucide-react"
import { toast } from "sonner"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { MERMAID_BASE_CONFIG, sanitizeMermaidCode, enqueueMermaidRender } from "@/lib/mermaid-config"

interface Diagram {
    code: string
    caption?: string
}

export interface MermaidRendererProps {
    chart: string | Diagram
    title?: string
    className?: string
    onError?: (error: string) => void
    isExport?: boolean
    variant?: "card" | "inline" | "fluid"
}

interface MermaidInstance {
    initialize: (config: Record<string, unknown>) => void
    parse?: (text: string) => Promise<unknown>
    render: (id: string, text: string) => Promise<{ svg: string; bindFunctions?: (el: Element) => void }>
}

export function MermaidRenderer({
    chart,
    title,
    className,
    onError,
    isExport = false,
    variant = "fluid"
}: MermaidRendererProps) {
    const ref = useRef<HTMLDivElement>(null)
    const [mermaidInstance, setMermaidInstance] = useState<MermaidInstance | null>(null)
    const [hasError, setHasError] = useState(false)
    const [errorDetail, setErrorDetail] = useState<string | null>(null)
    const [renderedSvg, setRenderedSvg] = useState<string | null>(null)
    const [zoom, setZoom] = useState(1)
    const [copied, setCopied] = useState(false)
    const [isDarkTheme, setIsDarkTheme] = useState(() =>
        typeof document !== "undefined" ? document.documentElement.classList.contains("dark") : false
    )

    useEffect(() => {
        if (isExport || typeof document === "undefined") return
        const root = document.documentElement
        const syncTheme = () => setIsDarkTheme(root.classList.contains("dark"))
        syncTheme()
        const observer = new MutationObserver(syncTheme)
        observer.observe(root, { attributes: true, attributeFilter: ["class"] })
        return () => observer.disconnect()
    }, [isExport])

    useEffect(() => {
        let cancelled = false
        import("mermaid").then((m) => {
            if (!cancelled) {
                setMermaidInstance(m.default as unknown as MermaidInstance)
            }
        })
        return () => {
            cancelled = true
        }
    }, [])

    const rawCode = typeof chart === "string" ? chart : (chart?.code || "")
    const sanitizedCode = sanitizeMermaidCode(rawCode)

    useEffect(() => {
        if (!sanitizedCode || !mermaidInstance) return
        let cancelled = false

        const applyRenderedSvg = (svg: string, bindFunctions?: (el: Element) => void) => {
            if (!ref.current || cancelled) return
            ref.current.innerHTML = svg
            const svgEl = ref.current.querySelector("svg")
            if (svgEl) {
                svgEl.removeAttribute("height")
                svgEl.style.maxWidth = "100%"
                svgEl.style.height = "auto"
                svgEl.style.display = "block"
                svgEl.style.margin = "0 auto"
            }
            bindFunctions?.(ref.current)
            setRenderedSvg(svg)
        }

        const renderDiagram = async () => {
            setHasError(false)
            setErrorDetail(null)
            setRenderedSvg(null)

            try {
                await enqueueMermaidRender(async () => {
                    if (cancelled) return
                    mermaidInstance.initialize({
                        ...MERMAID_BASE_CONFIG,
                        theme: isExport ? "neutral" : (isDarkTheme ? "dark" : "default"),
                        themeVariables: isExport ? {
                            fontFamily: "arial, sans-serif",
                            fontSize: "16px",
                            nodeBorder: "#000000",
                            mainBkg: "#ffffff",
                            textColor: "#000000",
                            lineColor: "#000000"
                        } : undefined,
                        fontFamily: "arial, sans-serif",
                        flowchart: { useMaxWidth: true, htmlLabels: true }
                    })

                    const id = "diagram-" + Math.random().toString(36).substring(2, 9)
                    let candidate = sanitizedCode
                    try {
                        if (typeof mermaidInstance.parse === "function") {
                            await mermaidInstance.parse(candidate)
                        }
                        const { svg, bindFunctions } = await mermaidInstance.render(id, candidate)
                        applyRenderedSvg(svg, bindFunctions)
                    } catch (renderError) {
                        const errString = String(renderError)
                        if (errString.includes("Trying to inactivate an inactive participant")) {
                            candidate = candidate.replace(/^\s*deactivate\s+.*$/gim, "%% Fixed: deactivated removed")
                            const { svg, bindFunctions } = await mermaidInstance.render(id + "-retry", candidate)
                            applyRenderedSvg(svg, bindFunctions)
                        } else {
                            throw renderError
                        }
                    }
                })
            } catch (err) {
                if (cancelled) return
                console.error("Mermaid Render Error:", err)
                const errorMessage = err instanceof Error ? err.message : String(err)
                setHasError(true)
                setErrorDetail(errorMessage)
                setRenderedSvg(null)
                if (ref.current) ref.current.innerHTML = ""
                onError?.(errorMessage)
            }
        }

        void renderDiagram()
        return () => {
            cancelled = true
        }
    }, [sanitizedCode, mermaidInstance, isExport, isDarkTheme, onError])

    const handleCopySource = async () => {
        if (!sanitizedCode) return
        try {
            await navigator.clipboard.writeText(sanitizedCode)
            setCopied(true)
            toast.success("Mermaid source copied")
            setTimeout(() => setCopied(false), 1800)
        } catch {
            toast.error("Failed to copy Mermaid source")
        }
    }

    const handleDownloadSvg = () => {
        if (!renderedSvg) return
        const blob = new Blob([renderedSvg], { type: "image/svg+xml;charset=utf-8" })
        const url = URL.createObjectURL(blob)
        const link = document.createElement("a")
        link.href = url
        link.download = `${(title || "diagram").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.svg`
        link.click()
        URL.revokeObjectURL(url)
    }

    const interactiveToolbar = !isExport && variant !== "inline" && renderedSvg && !hasError ? (
        <div className="flex items-center gap-1 opacity-75 group-hover:opacity-100 transition-opacity">
            <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                title="Zoom out"
                aria-label="Zoom out diagram"
            >
                <ZoomOut className="h-3.5 w-3.5" />
            </Button>
            <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-[10px] font-mono"
                onClick={() => setZoom(1)}
                title="Reset zoom"
                aria-label="Reset diagram zoom"
            >
                {Math.round(zoom * 100)}%
            </Button>
            <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
                title="Zoom in"
                aria-label="Zoom in diagram"
            >
                <ZoomIn className="h-3.5 w-3.5" />
            </Button>
            {zoom !== 1 && (
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    onClick={() => setZoom(1)}
                    title="Reset view"
                    aria-label="Reset zoom"
                >
                    <RotateCcw className="h-3 w-3" />
                </Button>
            )}
            <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={handleCopySource}
                title="Copy Mermaid source"
                aria-label="Copy Mermaid source"
            >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            </Button>
            <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={handleDownloadSvg}
                title="Download SVG"
                aria-label="Download SVG"
            >
                <Download className="h-3.5 w-3.5" />
            </Button>
        </div>
    ) : null

    if (isExport || variant === "inline" || variant === "fluid") {
        return (
            <div className={cn("w-full flex flex-col items-center justify-center overflow-x-auto group relative", className)}>
                {interactiveToolbar && (
                    <div className="w-full flex justify-end mb-1">{interactiveToolbar}</div>
                )}
                <div
                    ref={ref}
                    role="img"
                    aria-label={title ? `Diagram: ${title}` : "Diagram"}
                    style={zoom !== 1 ? { transform: `scale(${zoom})`, transformOrigin: "top center" } : undefined}
                    className={cn(
                        "w-full flex justify-center items-center py-2 transition-transform",
                        (hasError || !sanitizedCode) ? "opacity-0 pointer-events-none" : "opacity-100"
                    )}
                />
                {hasError && (
                    <p className="text-red-500 text-xs py-2 text-center">
                        Unable to render diagram{errorDetail ? `: ${errorDetail}` : "."}
                    </p>
                )}
            </div>
        )
    }

    return (
        <Card className={cn(
            "w-full bg-card border border-foreground/10 group flex flex-col relative",
            className
        )}>
            {(title || interactiveToolbar) && (
                <CardHeader className="pb-2 px-4 pt-3 border-b border-foreground/5 flex flex-row items-center justify-between gap-2">
                    <CardTitle className="text-xs font-mono uppercase tracking-wider text-muted-foreground font-medium">
                        {title || "Diagram"}
                    </CardTitle>
                    {interactiveToolbar}
                </CardHeader>
            )}
            <CardContent className="overflow-x-auto p-4 relative flex items-center justify-center min-h-[100px]">
                {hasError || !sanitizedCode ? (
                    <div className="text-muted-foreground text-xs p-4 text-center">
                        {hasError ? `Unable to render diagram${errorDetail ? `: ${errorDetail}` : ". Please check syntax."}` : "No diagram available"}
                    </div>
                ) : null}
                <div
                    ref={ref}
                    role="img"
                    aria-label={title ? `Diagram: ${title}` : "Diagram"}
                    style={zoom !== 1 ? { transform: `scale(${zoom})`, transformOrigin: "top center" } : undefined}
                    className={cn(
                        "flex justify-center items-center w-full transition-transform",
                        (hasError || !sanitizedCode) ? "opacity-0 pointer-events-none" : "opacity-100"
                    )}
                />
            </CardContent>
        </Card>
    )
}
