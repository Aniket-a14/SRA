"use client"

import { useEffect, useRef, useState } from "react"
import {
    Copy,
    Check,
    Download,
    ZoomIn,
    ZoomOut,
    RotateCcw,
    Maximize2,
    Image as ImageIcon,
    Minimize2,
} from "lucide-react"
import { toast } from "sonner"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { MERMAID_BASE_CONFIG, sanitizeMermaidCode, enqueueMermaidRender } from "@/lib/mermaid-config"
import { detectMermaidType, formatDiagramTypeLabel, getMermaidThemeConfig } from "@/lib/mermaid-theme"

interface Diagram {
    code: string
    caption?: string
}

export interface MermaidRendererProps {
    chart: string | Diagram
    title?: string
    diagramType?: string
    caption?: string
    appliesTo?: string
    rationale?: string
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

interface NaturalSize {
    width: number
    height: number
}

function parseSvgNaturalSize(svgEl: SVGSVGElement): NaturalSize | null {
    const vb = svgEl.getAttribute("viewBox")
    if (vb) {
        const parts = vb.trim().split(/[\s,]+/).map(Number)
        if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
            return { width: parts[2], height: parts[3] }
        }
    }
    const w = parseFloat(svgEl.getAttribute("width") || "")
    const h = parseFloat(svgEl.getAttribute("height") || "")
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
        return { width: w, height: h }
    }
    return null
}

function applySvgViewportStyle(
    svgEl: SVGSVGElement,
    naturalSize: NaturalSize | null,
    zoom: number,
    fitMode: boolean,
    isExport: boolean,
    expanded = false
) {
    svgEl.removeAttribute("height")
    svgEl.style.display = "block"
    svgEl.style.margin = "0 auto"

    if (isExport) {
        svgEl.style.maxWidth = "100%"
        svgEl.style.height = "auto"
        svgEl.style.width = "100%"
        return
    }

    if (zoom !== 1 && naturalSize) {
        svgEl.style.width = `${Math.round(naturalSize.width * zoom)}px`
        svgEl.style.height = `${Math.round(naturalSize.height * zoom)}px`
        svgEl.style.maxWidth = "none"
        svgEl.style.maxHeight = "none"
        return
    }

    if (fitMode && naturalSize) {
        // Keep compact diagrams compact (avoid blowing up 250px pie/quadrant charts to full width)
        // while allowing tall flowcharts to preserve crisp readable node widths inside the scroll box.
        const capW = expanded ? Math.round(naturalSize.width * 1.35) : Math.max(naturalSize.width, 320)
        if (naturalSize.height <= (expanded ? 900 : 540)) {
            svgEl.style.width = `min(100%, ${Math.round(naturalSize.width * (naturalSize.width < 460 ? 1.15 : 1))}px)`
            svgEl.style.maxWidth = "100%"
            svgEl.style.maxHeight = expanded ? "76vh" : "480px"
            svgEl.style.height = "auto"
        } else {
            svgEl.style.width = `min(100%, ${capW}px)`
            svgEl.style.maxWidth = "100%"
            svgEl.style.maxHeight = "none"
            svgEl.style.height = "auto"
        }
        return
    }

    svgEl.style.maxWidth = "100%"
    svgEl.style.maxHeight = "none"
    svgEl.style.height = "auto"
    svgEl.style.width = naturalSize ? `${Math.round(naturalSize.width)}px` : "100%"
}

function ExpandedSvgHost({
    svg,
    naturalSize,
    modalZoom,
}: {
    svg: string | null
    naturalSize: NaturalSize | null
    modalZoom: number
}) {
    const hostRef = useRef<HTMLDivElement>(null)

    useEffect(() => {
        if (!hostRef.current || !svg) return
        hostRef.current.innerHTML = svg
        const svgEl = hostRef.current.querySelector("svg") as SVGSVGElement | null
        if (svgEl) {
            applySvgViewportStyle(svgEl, naturalSize, modalZoom, modalZoom === 1, false, true)
        }
    }, [svg, naturalSize, modalZoom])

    return <div ref={hostRef} className="min-w-fit" data-testid="expanded-svg-host" />
}

export function MermaidRenderer({
    chart,
    title,
    diagramType,
    caption,
    appliesTo,
    rationale,
    className,
    onError,
    isExport = false,
    variant = "fluid",
}: MermaidRendererProps) {
    const ref = useRef<HTMLDivElement>(null)
    const scrollBoxRef = useRef<HTMLDivElement>(null)
    const panOrigin = useRef<{ x: number; y: number; scrollLeft: number; scrollTop: number } | null>(null)

    const [mermaidInstance, setMermaidInstance] = useState<MermaidInstance | null>(null)
    const [hasError, setHasError] = useState(false)
    const [errorDetail, setErrorDetail] = useState<string | null>(null)
    const [renderedSvg, setRenderedSvg] = useState<string | null>(null)
    const [naturalSize, setNaturalSize] = useState<NaturalSize | null>(null)
    const [zoom, setZoom] = useState(1)
    const [fitMode, setFitMode] = useState(true)
    const [expanded, setExpanded] = useState(false)
    const [modalZoom, setModalZoom] = useState(1)
    const [copied, setCopied] = useState(false)
    const [isDownloadingPng, setIsDownloadingPng] = useState(false)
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
    const resolvedCaption = caption || (typeof chart === "object" && chart !== null ? chart.caption : undefined)
    const sanitizedCode = sanitizeMermaidCode(rawCode)
    const resolvedType = diagramType || (sanitizedCode ? detectMermaidType(sanitizedCode) : undefined)
    const typeLabel = formatDiagramTypeLabel(resolvedType)

    useEffect(() => {
        if (!sanitizedCode || !mermaidInstance) return
        let cancelled = false

        const applyRenderedSvg = (svg: string, bindFunctions?: (el: Element) => void) => {
            if (!ref.current || cancelled) return
            ref.current.innerHTML = svg
            const svgEl = ref.current.querySelector("svg") as SVGSVGElement | null
            if (svgEl) {
                const parsed = parseSvgNaturalSize(svgEl)
                setNaturalSize(parsed)
                applySvgViewportStyle(svgEl, parsed, 1, true, isExport, false)
            } else {
                setNaturalSize(null)
            }
            bindFunctions?.(ref.current)
            setRenderedSvg(svg)
            setZoom(1)
            setFitMode(true)
        }

        const renderDiagram = async () => {
            setHasError(false)
            setErrorDetail(null)
            setRenderedSvg(null)

            try {
                await enqueueMermaidRender(async () => {
                    if (cancelled) return
                    const themeConfig = getMermaidThemeConfig({ dark: isDarkTheme, isExport })
                    mermaidInstance.initialize({
                        ...MERMAID_BASE_CONFIG,
                        ...themeConfig,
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
                setNaturalSize(null)
                if (ref.current) ref.current.innerHTML = ""
                onError?.(errorMessage)
            }
        }

        void renderDiagram()
        return () => {
            cancelled = true
        }
    }, [sanitizedCode, mermaidInstance, isExport, isDarkTheme, onError])

    // Apply zoom / fit changes smoothly to the rendered SVG without triggering Mermaid re-render
    useEffect(() => {
        if (!ref.current) return
        const svgEl = ref.current.querySelector("svg") as SVGSVGElement | null
        if (svgEl) {
            applySvgViewportStyle(svgEl, naturalSize, zoom, fitMode, isExport, false)
        }
    }, [zoom, fitMode, naturalSize, isExport, renderedSvg])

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

    const handleDownloadPng = async () => {
        if (!sanitizedCode || !mermaidInstance || isDownloadingPng) return
        setIsDownloadingPng(true)
        try {
            const exportSvg = await enqueueMermaidRender(async () => {
                mermaidInstance.initialize({
                    ...MERMAID_BASE_CONFIG,
                    ...getMermaidThemeConfig({ dark: false, isExport: true }),
                })
                const id = "png-export-" + Math.random().toString(36).substring(2, 9)
                const { svg } = await mermaidInstance.render(id, sanitizedCode)
                return svg
            })

            const parser = new DOMParser()
            const parsedDoc = parser.parseFromString(exportSvg, "image/svg+xml")
            const svgEl = parsedDoc.documentElement as unknown as SVGSVGElement
            const size = parseSvgNaturalSize(svgEl) || { width: 1200, height: 800 }
            const scale = 2
            const canvas = document.createElement("canvas")
            canvas.width = Math.max(200, Math.round(size.width * scale))
            canvas.height = Math.max(150, Math.round(size.height * scale))
            const ctx = canvas.getContext("2d")
            if (!ctx) throw new Error("Canvas context unavailable")

            const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(exportSvg)}`
            await new Promise<void>((resolve, reject) => {
                const img = new window.Image()
                img.onload = () => {
                    ctx.fillStyle = "#ffffff"
                    ctx.fillRect(0, 0, canvas.width, canvas.height)
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
                    resolve()
                }
                img.onerror = () => reject(new Error("PNG rasterization failed"))
                img.src = svgUrl
            })

            canvas.toBlob((blob) => {
                if (!blob) {
                    toast.error("Failed to generate PNG")
                    return
                }
                const url = URL.createObjectURL(blob)
                const link = document.createElement("a")
                link.href = url
                link.download = `${(title || "diagram").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`
                link.click()
                URL.revokeObjectURL(url)
            }, "image/png")
        } catch {
            toast.error("Could not export PNG; try SVG download instead.")
        } finally {
            setIsDownloadingPng(false)
        }
    }

    const handlePanStart = (e: React.MouseEvent<HTMLDivElement>) => {
        if (isExport || !scrollBoxRef.current) return
        if ((e.target as HTMLElement).closest("button")) return
        const box = scrollBoxRef.current
        if (box.scrollWidth <= box.clientWidth && box.scrollHeight <= box.clientHeight) return
        panOrigin.current = {
            x: e.clientX,
            y: e.clientY,
            scrollLeft: box.scrollLeft,
            scrollTop: box.scrollTop,
        }
    }

    const handlePanMove = (e: React.MouseEvent<HTMLDivElement>) => {
        const origin = panOrigin.current
        const box = scrollBoxRef.current
        if (!origin || !box) return
        box.scrollLeft = origin.scrollLeft - (e.clientX - origin.x)
        box.scrollTop = origin.scrollTop - (e.clientY - origin.y)
    }

    const handlePanEnd = () => {
        panOrigin.current = null
    }

    const isTall = Boolean(naturalSize && naturalSize.height > 540 && fitMode && zoom === 1)
    const viewportBg = isDarkTheme ? "bg-[#191815]" : "bg-[#faf9f5]"

    const interactiveToolbar = !isExport && variant !== "inline" && renderedSvg && !hasError ? (
        <div className="flex flex-wrap items-center gap-0.5 opacity-85 group-hover:opacity-100 transition-opacity">
            <Button
                type="button"
                variant={fitMode && zoom === 1 ? "secondary" : "ghost"}
                size="sm"
                className="h-6 px-1.5 text-[10px] font-mono"
                onClick={() => {
                    setZoom(1)
                    setFitMode((f) => !f)
                }}
                title={fitMode ? "Switch to 1:1 native pixel size" : "Fit to viewport"}
                aria-label="Toggle fit diagram"
            >
                {fitMode && zoom === 1 ? "Fit" : "1:1"}
            </Button>
            <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => {
                    setFitMode(false)
                    setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))
                }}
                title="Zoom out"
                aria-label="Zoom out diagram"
            >
                <ZoomOut className="h-3.5 w-3.5" />
            </Button>
            <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-1.5 text-[10px] font-mono tabular-nums"
                onClick={() => {
                    setZoom(1)
                    setFitMode(true)
                }}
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
                onClick={() => {
                    setFitMode(false)
                    setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))
                }}
                title="Zoom in"
                aria-label="Zoom in diagram"
            >
                <ZoomIn className="h-3.5 w-3.5" />
            </Button>
            {(zoom !== 1 || !fitMode) && (
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6"
                    onClick={() => {
                        setZoom(1)
                        setFitMode(true)
                    }}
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
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            </Button>
            <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={handleDownloadPng}
                disabled={isDownloadingPng}
                title="Download PNG"
                aria-label="Download PNG"
            >
                <ImageIcon className="h-3.5 w-3.5" />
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
            <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-6 w-6"
                onClick={() => {
                    setModalZoom(1)
                    setExpanded(true)
                }}
                title="Expand diagram fullscreen"
                aria-label="Expand diagram"
            >
                <Maximize2 className="h-3.5 w-3.5" />
            </Button>
        </div>
    ) : null

    const expandedModal = !isExport && (
        <Dialog open={expanded} onOpenChange={setExpanded}>
            <DialogContent className="max-w-[95vw] sm:max-w-[92vw] w-[92vw] h-[88vh] flex flex-col p-0 gap-0">
                <DialogHeader className="px-5 py-3 border-b border-border/80 flex flex-row items-center justify-between space-y-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                        <span className="inline-flex items-center rounded-sm border border-foreground/15 bg-muted/50 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider text-muted-foreground shrink-0">
                            {typeLabel}
                        </span>
                        <DialogTitle className="text-sm font-medium truncate">
                            {title || "Diagram"}
                        </DialogTitle>
                        {appliesTo && (
                            <span className="text-xs font-mono text-muted-foreground truncate hidden sm:inline">
                                · {appliesTo}
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-1 pr-6">
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => setModalZoom((z) => Math.max(0.4, Number((z - 0.2).toFixed(2))))}
                            aria-label="Fullscreen zoom out"
                        >
                            <ZoomOut className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-xs font-mono tabular-nums"
                            onClick={() => setModalZoom(1)}
                        >
                            {Math.round(modalZoom * 100)}%
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => setModalZoom((z) => Math.min(3, Number((z + 0.2).toFixed(2))))}
                            aria-label="Fullscreen zoom in"
                        >
                            <ZoomIn className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={handleDownloadPng}
                            disabled={isDownloadingPng}
                            title="Download PNG"
                        >
                            <ImageIcon className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={handleDownloadSvg}
                            title="Download SVG"
                        >
                            <Download className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => setExpanded(false)}
                            aria-label="Close expanded diagram"
                        >
                            <Minimize2 className="h-3.5 w-3.5" />
                        </Button>
                    </div>
                </DialogHeader>
                <div className={cn("flex-1 overflow-auto p-6 flex items-start justify-center", viewportBg)}>
                    <ExpandedSvgHost svg={renderedSvg} naturalSize={naturalSize} modalZoom={modalZoom} />
                </div>
                {(resolvedCaption || rationale) && (
                    <div className="px-5 py-2.5 border-t border-border/80 bg-card text-xs text-muted-foreground flex flex-wrap items-center justify-between gap-2">
                        <span>{rationale || resolvedCaption}</span>
                        {resolvedCaption && rationale && (
                            <span className="font-mono text-[11px]">{resolvedCaption}</span>
                        )}
                    </div>
                )}
            </DialogContent>
        </Dialog>
    )

    if (isExport || variant === "inline" || variant === "fluid") {
        return (
            <div className={cn("w-full flex flex-col group relative", className)}>
                {interactiveToolbar && (
                    <div className="w-full flex items-center justify-between gap-2 mb-1.5 px-1">
                        <span className="inline-flex items-center rounded-sm border border-foreground/10 bg-muted/40 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                            {typeLabel}
                        </span>
                        {interactiveToolbar}
                    </div>
                )}
                <div
                    ref={scrollBoxRef}
                    onMouseDown={handlePanStart}
                    onMouseMove={handlePanMove}
                    onMouseUp={handlePanEnd}
                    onMouseLeave={handlePanEnd}
                    className={cn(
                        "w-full overflow-auto rounded-sm",
                        !isExport && variant !== "inline" && cn("max-h-[520px] border border-foreground/10 p-4 cursor-grab active:cursor-grabbing", viewportBg)
                    )}
                >
                    <div
                        ref={ref}
                        role="img"
                        aria-label={title ? `Diagram: ${title}` : "Diagram"}
                        className={cn(
                            "w-full flex justify-center items-start min-w-fit",
                            (hasError || !sanitizedCode) ? "opacity-0 pointer-events-none h-0 overflow-hidden" : "opacity-100"
                        )}
                    />
                </div>
                {isTall && !hasError && (
                    <p className="text-[11px] font-mono text-muted-foreground mt-1.5 text-right">
                        Scroll inside frame or click Expand for full view
                    </p>
                )}
                {hasError && (
                    <p className="text-red-500 text-xs py-2 text-center">
                        Unable to render diagram{errorDetail ? `: ${errorDetail}` : "."}
                    </p>
                )}
                {expandedModal}
            </div>
        )
    }

    return (
        <Card className={cn("w-full bg-card border border-foreground/10 group flex flex-col relative rounded-sm", className)}>
            {(title || interactiveToolbar) && (
                <CardHeader className="pb-2 px-4 pt-3 border-b border-foreground/10 flex flex-row items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                        <span className="inline-flex items-center rounded-sm border border-foreground/15 bg-muted/50 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider text-muted-foreground shrink-0">
                            {typeLabel}
                        </span>
                        <CardTitle className="text-xs font-mono uppercase tracking-wider text-foreground/85 font-medium truncate">
                            {title || "Diagram"}
                        </CardTitle>
                        {appliesTo && (
                            <span className="text-[11px] font-mono text-muted-foreground truncate hidden sm:inline">
                                · {appliesTo}
                            </span>
                        )}
                    </div>
                    {interactiveToolbar}
                </CardHeader>
            )}
            <CardContent className="p-0 relative">
                {rationale && (
                    <div className="px-4 py-2 border-b border-foreground/5 text-xs text-muted-foreground bg-muted/15">
                        {rationale}
                    </div>
                )}
                <div
                    ref={scrollBoxRef}
                    onMouseDown={handlePanStart}
                    onMouseMove={handlePanMove}
                    onMouseUp={handlePanEnd}
                    onMouseLeave={handlePanEnd}
                    className={cn("overflow-auto max-h-[520px] min-h-[120px] p-4 flex items-start justify-center cursor-grab active:cursor-grabbing", viewportBg)}
                >
                    {hasError || !sanitizedCode ? (
                        <div className="text-muted-foreground text-xs p-4 text-center">
                            {hasError ? `Unable to render diagram${errorDetail ? `: ${errorDetail}` : ". Please check syntax."}` : "No diagram available"}
                        </div>
                    ) : null}
                    <div
                        ref={ref}
                        role="img"
                        aria-label={title ? `Diagram: ${title}` : "Diagram"}
                        className={cn(
                            "flex justify-center items-start min-w-fit w-full",
                            (hasError || !sanitizedCode) ? "opacity-0 pointer-events-none h-0 overflow-hidden" : "opacity-100"
                        )}
                    />
                </div>
                {(resolvedCaption || isTall) && !hasError && (
                    <div className="px-4 py-2 border-t border-foreground/5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground bg-card">
                        <span className="italic">{resolvedCaption || ""}</span>
                        {isTall && <span className="font-mono">Scroll or Expand for full diagram</span>}
                    </div>
                )}
            </CardContent>
            {expandedModal}
        </Card>
    )
}
