"use client"

import React, { useCallback, useEffect, useState, useMemo, useRef, memo } from "react"
import {
    ReactFlow,
    Background,
    Controls,
    MiniMap,
    useNodesState,
    useEdgesState,
    MarkerType,
    NodeProps,
    Position,
    ReactFlowProvider,
    useReactFlow,
    Handle,
    Node,
    Edge
} from "@xyflow/react"
import "@xyflow/react/dist/style.css"
import dagre from "@dagrejs/dagre"
import { motion, AnimatePresence } from "framer-motion"
import { toPng } from "html-to-image"
import {
    User,
    Server,
    Star,
    Database,
    Maximize2,
    RefreshCw,
    Search,
    ArrowRight,
    ArrowLeft,
    X,
    Layers,
    Info,
    Download,
    Copy,
    Check,
    Crosshair,
    Map as MapIcon,
    Sparkles
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { useAuthFetch } from "@/lib/hooks"
import { toast } from "sonner"
import { DIAGRAM_EDGE_THEME } from "@/lib/diagram-theme"
import { cn } from "@/lib/utils"

// --- Custom Nodes ---

interface GraphNodeData extends Record<string, unknown> {
    label: string;
    rawType?: string;
    inDegree?: number;
    outDegree?: number;
    dimmed?: boolean;
}

interface BaseNodeProps {
    title: string;
    icon: React.ElementType;
    borderClass: string;
    badgeBgClass: string;
    iconColorClass: string;
    type: string;
    selected?: boolean;
    inDegree?: number;
    outDegree?: number;
    dimmed?: boolean;
}

const BaseNode = ({
    title,
    icon: Icon,
    borderClass,
    badgeBgClass,
    iconColorClass,
    type,
    selected,
    inDegree = 0,
    outDegree = 0,
    dimmed = false,
}: BaseNodeProps) => (
    <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: dimmed ? 0.25 : 1, scale: 1 }}
        whileHover={{ y: -3, boxShadow: "0 10px 15px -3px rgba(0, 0, 0, 0.12)" }}
        className={cn(
            "flex flex-col items-center justify-center px-3.5 py-3 rounded-xl bg-card text-card-foreground border-2 min-w-[155px] max-w-[190px] shadow-sm relative group cursor-pointer transition-all",
            borderClass,
            selected && "ring-4 ring-primary/25 shadow-md scale-[1.03]"
        )}
    >
        <div className={cn("absolute -top-2.5 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider text-white shadow-xs", badgeBgClass)}>
            {type}
        </div>
        <Handle type="target" position={Position.Top} className="!bg-slate-400 dark:!bg-slate-600" />
        <div className="flex flex-col items-center gap-1.5 w-full">
            <Icon className={cn("h-4 w-4 shrink-0", iconColorClass)} />
            <div className="text-[11px] font-semibold text-foreground text-center leading-tight line-clamp-2 break-words">
                {title}
            </div>
            {(inDegree > 0 || outDegree > 0) && (
                <div className="text-[9px] font-mono text-muted-foreground/80 flex items-center gap-2 pt-0.5">
                    <span>{inDegree} in</span>
                    <span>·</span>
                    <span>{outDegree} out</span>
                </div>
            )}
        </div>
        <Handle type="source" position={Position.Bottom} className="!bg-slate-400 dark:!bg-slate-600" />
    </motion.div>
)

const ActorNode = ({ data, selected }: NodeProps) => {
    const d = data as GraphNodeData
    return <BaseNode title={d.label} icon={User} borderClass="border-emerald-500" badgeBgClass="bg-emerald-500" iconColorClass="text-emerald-500" type="Actor" selected={selected} inDegree={d.inDegree} outDegree={d.outDegree} dimmed={d.dimmed} />
}

const SystemNode = ({ data, selected }: NodeProps) => {
    const d = data as GraphNodeData
    return <BaseNode title={d.label} icon={Server} borderClass="border-blue-500" badgeBgClass="bg-blue-500" iconColorClass="text-blue-500" type="System" selected={selected} inDegree={d.inDegree} outDegree={d.outDegree} dimmed={d.dimmed} />
}

const FeatureNode = ({ data, selected }: NodeProps) => {
    const d = data as GraphNodeData
    return <BaseNode title={d.label} icon={Star} borderClass="border-purple-500" badgeBgClass="bg-purple-500" iconColorClass="text-purple-500" type="Feature" selected={selected} inDegree={d.inDegree} outDegree={d.outDegree} dimmed={d.dimmed} />
}

const DataEntityNode = ({ data, selected }: NodeProps) => {
    const d = data as GraphNodeData
    return <BaseNode title={d.label} icon={Database} borderClass="border-orange-500" badgeBgClass="bg-orange-500" iconColorClass="text-orange-500" type="Data" selected={selected} inDegree={d.inDegree} outDegree={d.outDegree} dimmed={d.dimmed} />
}

const nodeTypes = {
    ACTOR: ActorNode,
    SYSTEM: SystemNode,
    FEATURE: FeatureNode,
    DATA_ENTITY: DataEntityNode,
}

// --- Layout Logic ---

const NODE_WIDTH = 175
const NODE_HEIGHT = 96

const getLayoutedElements = (nodes: Node[], edges: Edge[], direction: "TB" | "LR" = "TB") => {
    const dagreGraph = new dagre.graphlib.Graph()
    dagreGraph.setDefaultEdgeLabel(() => ({}))
    dagreGraph.setGraph({ rankdir: direction, nodesep: 72, ranksep: 105 })

    const validIds = new Set(nodes.map((n) => n.id))
    nodes.forEach((node) => {
        dagreGraph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT })
    })

    edges.forEach((edge) => {
        if (validIds.has(edge.source) && validIds.has(edge.target)) {
            dagreGraph.setEdge(edge.source, edge.target)
        }
    })

    dagre.layout(dagreGraph)

    const layoutedNodes = nodes.map((node) => {
        const nodeWithPosition = dagreGraph.node(node.id)
        return {
            ...node,
            position: {
                x: nodeWithPosition ? nodeWithPosition.x - NODE_WIDTH / 2 : 0,
                y: nodeWithPosition ? nodeWithPosition.y - NODE_HEIGHT / 2 : 0,
            },
        }
    })

    return { nodes: layoutedNodes, edges }
}

// --- Types ---

interface GraphNode {
    id: string;
    name: string;
    type: "ACTOR" | "SYSTEM" | "FEATURE" | "DATA_ENTITY";
    inDegree?: number;
    outDegree?: number;
}

interface GraphEdge {
    id?: string;
    sourceId: string;
    targetId: string;
    relation: string;
}

function buildMermaidFlowchart(nodes: GraphNode[], edges: GraphEdge[]): string {
    const lines = ["flowchart TD"]
    const idMap = new Map<string, string>()
    nodes.forEach((node, idx) => {
        const safeId = `N${idx + 1}`
        idMap.set(node.id, safeId)
        const safeLabel = String(node.name || "Node").replace(/"/g, "'")
        lines.push(`  ${safeId}["${safeLabel}"]`)
    })
    edges.forEach((edge) => {
        const s = idMap.get(edge.sourceId)
        const t = idMap.get(edge.targetId)
        if (!s || !t) return
        const rel = String(edge.relation || "RELATES_TO").replace(/"/g, "'")
        lines.push(`  ${s} -->|"${rel}"| ${t}`)
    })
    return lines.join("\n")
}

/** Where the build for this version stands, as the graph endpoint reports it. */
interface GraphExtraction {
    state: "RUNNING" | "RETRYING" | "READY" | "FAILED";
    reason?: string | null;
}

const BUILD_POLL_MS = 4000

interface KnowledgeGraphCanvasProps {
    projectId: string;
    analysisId?: string;
    canEdit?: boolean;
}

const KnowledgeGraphCanvas = ({ projectId, analysisId, canEdit = false }: KnowledgeGraphCanvasProps) => {
    const [rawNodes, setRawNodes] = useState<GraphNode[]>([])
    const [rawEdges, setRawEdges] = useState<GraphEdge[]>([])
    const [nodes, setNodes, onNodesChange] = useNodesState<Node>([])
    const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([])
    const [loading, setLoading] = useState(true)
    const [isRebuilding, setIsRebuilding] = useState(false)
    const [extraction, setExtraction] = useState<GraphExtraction | null>(null)
    const [scopeMode, setScopeMode] = useState<"project" | "analysis">(analysisId ? "analysis" : "project")
    const [selectedType, setSelectedType] = useState<string>("ALL")
    const [selectedRelation, setSelectedRelation] = useState<string>("ALL")
    const [searchQuery, setSearchQuery] = useState<string>("")
    const [includeNeighbors, setIncludeNeighbors] = useState<boolean>(true)
    const [layoutDir, setLayoutDir] = useState<"TB" | "LR">("TB")
    const [showMiniMap, setShowMiniMap] = useState<boolean>(false)
    const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
    const [focusNodeId, setFocusNodeId] = useState<string | null>(null)
    const [copiedMermaid, setCopiedMermaid] = useState<boolean>(false)

    const canvasRef = useRef<HTMLDivElement>(null)
    const { fitView } = useReactFlow()
    const authFetch = useAuthFetch()

    const fetchGraph = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
        if (!silent) setLoading(true)
        try {
            const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || ""
            const query = scopeMode === "analysis" && analysisId
                ? `?analysisId=${encodeURIComponent(analysisId)}`
                : ""
            const res = await authFetch(`${backendUrl}/projects/${projectId}/graph${query}`)
            if (!res.ok) throw new Error("Failed to fetch graph data")
            const result = await res.json()
            const graphData = result.data || result
            const status: GraphExtraction | null = graphData.extraction || null
            setExtraction(status)
            // While a build is still going, a background check leaves the drawing alone so
            // it does not re-lay itself out every few seconds.
            if (silent && (status?.state === "RUNNING" || status?.state === "RETRYING")) return

            const fetchedNodes: GraphNode[] = graphData.nodes || []
            const fetchedEdges: GraphEdge[] = graphData.edges || []

            setRawNodes(fetchedNodes)
            setRawEdges(fetchedEdges)
        } catch (error) {
            console.error(error)
            if (!silent) toast.error("Failed to load Knowledge Graph")
        } finally {
            if (!silent) setLoading(false)
        }
    }, [projectId, analysisId, scopeMode, authFetch])

    useEffect(() => {
        Promise.resolve().then(() => fetchGraph())
    }, [fetchGraph])

    const isBuilding = extraction?.state === "RUNNING" || extraction?.state === "RETRYING"

    useEffect(() => {
        if (!isBuilding) return
        const timer = setInterval(() => void fetchGraph({ silent: true }), BUILD_POLL_MS)
        return () => clearInterval(timer)
    }, [isBuilding, fetchGraph])

    const availableRelations = useMemo(() => {
        return Array.from(new Set(rawEdges.map((e) => e.relation).filter(Boolean))).sort()
    }, [rawEdges])

    const degreeById = useMemo(() => {
        const map = new Map<string, { inDegree: number; outDegree: number }>()
        rawEdges.forEach((e) => {
            const s = map.get(e.sourceId) || { inDegree: 0, outDegree: 0 }
            s.outDegree += 1
            map.set(e.sourceId, s)
            const t = map.get(e.targetId) || { inDegree: 0, outDegree: 0 }
            t.inDegree += 1
            map.set(e.targetId, t)
        })
        return map
    }, [rawEdges])

    const visibleSubgraph = useMemo(() => {
        if (rawNodes.length === 0) return { filteredNodes: [] as GraphNode[], filteredEdges: [] as GraphEdge[] }

        // Optional relation filter first
        const candidateEdges = selectedRelation === "ALL"
            ? rawEdges
            : rawEdges.filter((e) => e.relation === selectedRelation)

        // Focus ego subgraph if active
        let scopeNodeIds: Set<string> | null = null
        if (focusNodeId) {
            scopeNodeIds = new Set([focusNodeId])
            candidateEdges.forEach((e) => {
                if (e.sourceId === focusNodeId) scopeNodeIds!.add(e.targetId)
                if (e.targetId === focusNodeId) scopeNodeIds!.add(e.sourceId)
            })
        }

        const q = searchQuery.trim().toLowerCase()
        const matchedIds = new Set<string>()
        rawNodes.forEach((n) => {
            if (scopeNodeIds && !scopeNodeIds.has(n.id)) return
            const matchesType = selectedType === "ALL" || n.type === selectedType
            const matchesSearch = !q || n.name.toLowerCase().includes(q)
            if (matchesType && matchesSearch) {
                matchedIds.add(n.id)
            }
        })

        // Include 1-hop connected neighbors when searching so results stay contextual
        if (q && includeNeighbors) {
            const seedIds = new Set(matchedIds)
            candidateEdges.forEach((e) => {
                if (seedIds.has(e.sourceId)) matchedIds.add(e.targetId)
                if (seedIds.has(e.targetId)) matchedIds.add(e.sourceId)
            })
        }

        const filteredNodes = rawNodes.filter((n) => matchedIds.has(n.id))
        const activeIds = new Set(filteredNodes.map((n) => n.id))
        const filteredEdges = candidateEdges.filter((e) => activeIds.has(e.sourceId) && activeIds.has(e.targetId))

        return { filteredNodes, filteredEdges }
    }, [rawNodes, rawEdges, selectedType, selectedRelation, searchQuery, includeNeighbors, focusNodeId])

    // Structural Dagre layout effect: deliberately excludes `selectedNodeId` so clicking a node never resets camera/dragged positions
    useEffect(() => {
        const { filteredNodes, filteredEdges } = visibleSubgraph
        if (filteredNodes.length === 0) {
            setNodes([])
            setEdges([])
            return
        }

        const rfNodes: Node[] = filteredNodes.map((n) => {
            const deg = degreeById.get(n.id) || { inDegree: n.inDegree || 0, outDegree: n.outDegree || 0 }
            return {
                id: n.id,
                type: n.type,
                data: {
                    label: n.name,
                    rawType: n.type,
                    inDegree: deg.inDegree,
                    outDegree: deg.outDegree,
                    dimmed: false,
                },
                position: { x: 0, y: 0 },
            }
        })

        const rfEdges: Edge[] = filteredEdges.map((e, i) => ({
            id: e.id || `e-${i}-${e.sourceId}-${e.targetId}-${e.relation}`,
            source: e.sourceId,
            target: e.targetId,
            label: e.relation,
            type: "smoothstep",
            markerEnd: {
                type: MarkerType.ArrowClosed,
                color: DIAGRAM_EDGE_THEME.edgeStroke,
            },
            style: {
                stroke: DIAGRAM_EDGE_THEME.edgeStrokeLight,
                strokeWidth: 1.5,
                opacity: 1,
            },
            labelStyle: {
                fontSize: 9,
                fill: DIAGRAM_EDGE_THEME.edgeStroke,
                fontWeight: 600,
            },
            animated: false,
        }))

        const { nodes: layoutedNodes, edges: layoutedEdges } = getLayoutedElements(rfNodes, rfEdges, layoutDir)
        setNodes(layoutedNodes)
        setEdges(layoutedEdges)

        const timer = setTimeout(() => fitView({ padding: 0.18 }), 80)
        return () => clearTimeout(timer)
    }, [visibleSubgraph, degreeById, layoutDir, setNodes, setEdges, fitView])

    // Selection highlight pass: highlights active neighborhood & dims unrelated elements in place
    useEffect(() => {
        const neighborIds = new Set<string>()
        if (selectedNodeId) {
            neighborIds.add(selectedNodeId)
            visibleSubgraph.filteredEdges.forEach((e) => {
                if (e.sourceId === selectedNodeId) neighborIds.add(e.targetId)
                if (e.targetId === selectedNodeId) neighborIds.add(e.sourceId)
            })
        }

        setNodes((prev) =>
            prev.map((node) => {
                const isSelected = node.id === selectedNodeId
                const isDimmed = Boolean(selectedNodeId && !neighborIds.has(node.id))
                return {
                    ...node,
                    selected: isSelected,
                    data: {
                        ...node.data,
                        dimmed: isDimmed,
                    },
                }
            })
        )

        setEdges((prev) =>
            prev.map((edge) => {
                const isConnected = Boolean(selectedNodeId && (edge.source === selectedNodeId || edge.target === selectedNodeId))
                const isDimmed = Boolean(selectedNodeId && !isConnected)
                return {
                    ...edge,
                    markerEnd: {
                        type: MarkerType.ArrowClosed,
                        color: isConnected ? "#6366f1" : DIAGRAM_EDGE_THEME.edgeStroke,
                    },
                    style: {
                        stroke: isConnected ? "#6366f1" : DIAGRAM_EDGE_THEME.edgeStrokeLight,
                        strokeWidth: isConnected ? 2.5 : 1.5,
                        opacity: isDimmed ? 0.18 : 1,
                    },
                    labelStyle: {
                        fontSize: 9,
                        fill: isConnected ? "#4f46e5" : DIAGRAM_EDGE_THEME.edgeStroke,
                        fontWeight: isConnected ? 700 : 600,
                        opacity: isDimmed ? 0.2 : 1,
                    },
                    animated: isConnected,
                }
            })
        )
    }, [selectedNodeId, visibleSubgraph.filteredEdges, setNodes, setEdges])

    const selectedNodeDetails = useMemo(() => {
        if (!selectedNodeId) return null
        const node = rawNodes.find((n) => n.id === selectedNodeId)
        if (!node) return null

        const outgoing = rawEdges
            .filter((e) => e.sourceId === selectedNodeId)
            .map((e) => ({
                id: e.targetId,
                relation: e.relation,
                target: rawNodes.find((n) => n.id === e.targetId)?.name || e.targetId,
            }))

        const incoming = rawEdges
            .filter((e) => e.targetId === selectedNodeId)
            .map((e) => ({
                id: e.sourceId,
                relation: e.relation,
                source: rawNodes.find((n) => n.id === e.sourceId)?.name || e.sourceId,
            }))

        return {
            ...node,
            outgoing,
            incoming,
        }
    }, [selectedNodeId, rawNodes, rawEdges])

    const selectNodeById = useCallback((nodeId: string) => {
        setSelectedNodeId(nodeId)
    }, [])

    const handleRebuildGraph = async () => {
        if (!analysisId || !canEdit) return
        setIsRebuilding(true)
        try {
            const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || ""
            const res = await authFetch(`${backendUrl}/analyze/${analysisId}/graph/extract`, {
                method: "POST",
            })
            if (!res.ok) {
                const body = await res.json().catch(() => ({}))
                throw new Error(body?.message || "Could not start building the graph")
            }
            // Progress is reported per version, so watch it there.
            setScopeMode("analysis")
            setExtraction({ state: "RUNNING" })
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not start building the graph")
        } finally {
            setIsRebuilding(false)
        }
    }

    const handleExportPng = async () => {
        if (!canvasRef.current) return
        try {
            const dataUrl = await toPng(canvasRef.current, {
                backgroundColor: DIAGRAM_EDGE_THEME.canvasExportBackground,
                pixelRatio: 2,
                quality: 1,
                filter: (el) => {
                    const cls = el.classList
                    if (!cls) return true
                    return !cls.contains("react-flow__controls") && !cls.contains("react-flow__minimap") && !cls.contains("kg-inspector-panel")
                },
            })
            const link = document.createElement("a")
            link.download = `knowledge-graph-${projectId.slice(0, 8)}.png`
            link.href = dataUrl
            link.click()
            toast.success("Knowledge graph exported as PNG")
        } catch {
            toast.error("Failed to export PNG")
        }
    }

    const handleCopyMermaid = async () => {
        const mermaidCode = buildMermaidFlowchart(visibleSubgraph.filteredNodes, visibleSubgraph.filteredEdges)
        try {
            await navigator.clipboard.writeText(mermaidCode)
            setCopiedMermaid(true)
            toast.success("Mermaid flowchart copied")
            setTimeout(() => setCopiedMermaid(false), 1800)
        } catch {
            toast.error("Failed to copy Mermaid syntax")
        }
    }

    const typeCounts = useMemo(() => {
        const counts: Record<string, number> = { ALL: rawNodes.length }
        rawNodes.forEach((n) => {
            counts[n.type] = (counts[n.type] || 0) + 1
        })
        return counts
    }, [rawNodes])

    return (
        <div className="h-[680px] w-full bg-slate-50/60 dark:bg-slate-900/30 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden relative flex flex-col">
            {/* Top Toolbar */}
            <div className="bg-background/95 backdrop-blur-sm border-b p-3 flex flex-col gap-2.5 z-10">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                    {/* Search & Neighbor Toggle */}
                    <div className="flex items-center gap-2 flex-1 min-w-[240px] max-w-md">
                        <div className="relative flex-1">
                            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                            <Input
                                type="text"
                                placeholder="Search entities..."
                                aria-label="Search knowledge graph nodes"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="h-8 pl-8 pr-7 text-xs bg-muted/40"
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    aria-label="Clear search"
                                    onClick={() => setSearchQuery("")}
                                    className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
                                >
                                    <X className="h-3.5 w-3.5" />
                                </button>
                            )}
                        </div>
                        {searchQuery.trim() && (
                            <Button
                                type="button"
                                variant={includeNeighbors ? "secondary" : "outline"}
                                size="sm"
                                className="h-8 text-[11px] px-2.5 shrink-0"
                                onClick={() => setIncludeNeighbors((prev) => !prev)}
                                title="Include 1-hop connected neighbors in search results"
                            >
                                +Neighbors
                            </Button>
                        )}
                    </div>

                    {/* Scope Switcher + Relation Filter + Actions */}
                    <div className="flex flex-wrap items-center gap-1.5">
                        {analysisId && (
                            <div className="inline-flex items-center rounded-md border bg-muted/40 p-0.5 mr-1">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setScopeMode("analysis")
                                        setSelectedNodeId(null)
                                        setFocusNodeId(null)
                                    }}
                                    className={cn(
                                        "px-2 py-1 rounded text-[11px] font-medium transition-colors",
                                        scopeMode === "analysis" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                                    )}
                                >
                                    This Version
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setScopeMode("project")
                                        setSelectedNodeId(null)
                                        setFocusNodeId(null)
                                    }}
                                    className={cn(
                                        "px-2 py-1 rounded text-[11px] font-medium transition-colors",
                                        scopeMode === "project" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                                    )}
                                >
                                    All Project
                                </button>
                            </div>
                        )}

                        {availableRelations.length > 0 && (
                            <select
                                aria-label="Filter by edge relation"
                                value={selectedRelation}
                                onChange={(e) => setSelectedRelation(e.target.value)}
                                className="h-8 rounded-md border border-input bg-background px-2 text-xs font-mono text-foreground"
                            >
                                <option value="ALL">All Relations ({rawEdges.length})</option>
                                {availableRelations.map((rel) => (
                                    <option key={rel} value={rel}>{rel}</option>
                                ))}
                            </select>
                        )}

                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setLayoutDir((prev) => (prev === "TB" ? "LR" : "TB"))}
                            className="h-8 text-xs font-mono gap-1"
                            title="Switch layout direction"
                        >
                            <Layers className="h-3.5 w-3.5" />
                            {layoutDir === "TB" ? "Vertical" : "Horizontal"}
                        </Button>
                        <Button
                            type="button"
                            variant={showMiniMap ? "secondary" : "outline"}
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => setShowMiniMap((prev) => !prev)}
                            title="Toggle minimap"
                            aria-label="Toggle minimap"
                        >
                            <MapIcon className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8"
                            onClick={handleCopyMermaid}
                            disabled={visibleSubgraph.filteredNodes.length === 0}
                            title="Copy Mermaid flowchart"
                            aria-label="Copy Mermaid flowchart"
                        >
                            {copiedMermaid ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8"
                            onClick={handleExportPng}
                            disabled={visibleSubgraph.filteredNodes.length === 0}
                            title="Export PNG"
                            aria-label="Export PNG"
                        >
                            <Download className="h-3.5 w-3.5" />
                        </Button>
                        {analysisId && canEdit && (
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 text-xs gap-1"
                                onClick={handleRebuildGraph}
                                disabled={isRebuilding || isBuilding || loading}
                                title="Re-extract knowledge graph from this analysis"
                            >
                                <Sparkles className={cn("h-3.5 w-3.5", isRebuilding && "animate-pulse")} />
                                {isRebuilding || isBuilding ? "Building..." : "Rebuild"}
                            </Button>
                        )}
                        <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => fetchGraph()}
                            disabled={loading}
                            title="Reload Graph"
                            aria-label="Reload Graph"
                        >
                            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => fitView({ padding: 0.18 })}
                            title="Fit View"
                            aria-label="Fit View"
                        >
                            <Maximize2 className="h-3.5 w-3.5" />
                        </Button>
                    </div>
                </div>

                {/* Second Row: Node Type Filter Pills + Stats & Focus Indicator */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 overflow-x-auto">
                        {[
                            { id: "ALL", label: "All", count: typeCounts.ALL || 0 },
                            { id: "ACTOR", label: "Actors", count: typeCounts.ACTOR || 0 },
                            { id: "SYSTEM", label: "Systems", count: typeCounts.SYSTEM || 0 },
                            { id: "FEATURE", label: "Features", count: typeCounts.FEATURE || 0 },
                            { id: "DATA_ENTITY", label: "Data", count: typeCounts.DATA_ENTITY || 0 },
                        ].map((f) => (
                            <button
                                key={f.id}
                                type="button"
                                onClick={() => setSelectedType(f.id)}
                                className={`px-2.5 py-1 rounded-full text-xs font-mono transition-all flex items-center gap-1.5 ${
                                    selectedType === f.id
                                        ? "bg-primary text-primary-foreground font-semibold shadow-xs"
                                        : "bg-muted hover:bg-muted/80 text-muted-foreground"
                                }`}
                            >
                                <span>{f.label}</span>
                                <span className="text-[10px] opacity-75">({f.count})</span>
                            </button>
                        ))}
                    </div>

                    <div className="flex items-center gap-2 text-[11px] font-mono text-muted-foreground">
                        {focusNodeId && (
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="h-6 px-2 text-[11px] gap-1"
                                onClick={() => setFocusNodeId(null)}
                            >
                                <Crosshair className="h-3 w-3" />
                                Exit 1-Hop Focus
                            </Button>
                        )}
                        <span>
                            {visibleSubgraph.filteredNodes.length} nodes · {visibleSubgraph.filteredEdges.length} edges
                        </span>
                    </div>
                </div>
            </div>

            {scopeMode === "analysis" && isBuilding && (
                <div role="status" className="border-b bg-muted/40 px-3 py-2 text-xs text-muted-foreground flex items-center gap-2">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
                    {extraction?.state === "RETRYING"
                        ? "The first try did not work. Trying again..."
                        : "Building the knowledge graph. This can take a minute."}
                </div>
            )}
            {scopeMode === "analysis" && extraction?.state === "FAILED" && (
                <div role="alert" className="border-b border-destructive/30 bg-destructive/5 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span className="text-destructive">
                        The knowledge graph for this version could not be {rawNodes.length > 0 ? "updated" : "built"}.
                        {extraction.reason ? ` ${extraction.reason}` : ""}
                    </span>
                    {analysisId && canEdit && (
                        <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={handleRebuildGraph} disabled={isRebuilding}>
                            Try again
                        </Button>
                    )}
                </div>
            )}

            {/* Canvas Area */}
            <div ref={canvasRef} className="flex-1 relative">
                {loading && (
                    <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/80 backdrop-blur-sm">
                        <div className="flex flex-col items-center gap-3">
                            <RefreshCw className="h-8 w-8 text-primary animate-spin" />
                            <p className="text-sm font-medium text-muted-foreground font-mono">Mapping Architecture...</p>
                        </div>
                    </div>
                )}

                {rawNodes.length === 0 && !loading ? (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center bg-muted/10 gap-3">
                        <Info className="h-10 w-10 text-muted-foreground/40" />
                        <h3 className="text-base font-semibold text-foreground">No Architecture Nodes Indexed</h3>
                        <p className="text-xs text-muted-foreground max-w-sm">
                            {scopeMode === "analysis"
                                ? "This analysis version has no extracted graph edges yet. Switch to All Project or trigger a rebuild."
                                : "Finalize an analysis under this project or rebuild the graph to map actors, systems, features, and data entities."}
                        </p>
                        <div className="flex items-center gap-2 mt-1">
                            {scopeMode === "analysis" && (
                                <Button type="button" variant="outline" size="sm" onClick={() => setScopeMode("project")}>
                                    View All Project
                                </Button>
                            )}
                            {analysisId && canEdit && (
                                <Button type="button" size="sm" onClick={handleRebuildGraph} disabled={isRebuilding || isBuilding} className="gap-1.5">
                                    <Sparkles className="h-3.5 w-3.5" />
                                    {isRebuilding || isBuilding ? "Building..." : "Build knowledge graph"}
                                </Button>
                            )}
                        </div>
                    </div>
                ) : (
                    <ReactFlow
                        nodes={nodes}
                        edges={edges}
                        onNodesChange={onNodesChange}
                        onEdgesChange={onEdgesChange}
                        onNodeClick={(_, node) => selectNodeById(node.id)}
                        onPaneClick={() => setSelectedNodeId(null)}
                        nodeTypes={nodeTypes}
                        fitView
                        nodesConnectable={false}
                    >
                        <Background color={DIAGRAM_EDGE_THEME.gridDot} gap={20} />
                        <Controls />
                        {showMiniMap && <MiniMap pannable zoomable className="!bg-background/90 !border !rounded-lg" />}
                    </ReactFlow>
                )}

                {/* Interactive Node Inspector Panel */}
                <AnimatePresence>
                    {selectedNodeDetails && (
                        <motion.div
                            initial={{ opacity: 0, x: 20 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={{ opacity: 0, x: 20 }}
                            className="kg-inspector-panel absolute right-3 top-3 w-80 bg-card/95 backdrop-blur-md rounded-xl border shadow-lg p-4 z-30 space-y-3"
                        >
                            <div className="flex items-start justify-between gap-2">
                                <div>
                                    <Badge variant="outline" className="text-[10px] font-mono uppercase mb-1">
                                        {selectedNodeDetails.type}
                                    </Badge>
                                    <h4 className="font-semibold text-sm leading-snug text-card-foreground">
                                        {selectedNodeDetails.name}
                                    </h4>
                                </div>
                                <button
                                    type="button"
                                    aria-label="Close inspector"
                                    onClick={() => setSelectedNodeId(null)}
                                    className="text-muted-foreground hover:text-foreground p-1 rounded-md"
                                >
                                    <X className="h-4 w-4" />
                                </button>
                            </div>

                            <div className="flex items-center gap-2">
                                <Button
                                    type="button"
                                    variant={focusNodeId === selectedNodeDetails.id ? "default" : "outline"}
                                    size="sm"
                                    className="h-7 text-[11px] gap-1.5 flex-1"
                                    onClick={() =>
                                        setFocusNodeId((prev) => (prev === selectedNodeDetails.id ? null : selectedNodeDetails.id))
                                    }
                                >
                                    <Crosshair className="h-3 w-3" />
                                    {focusNodeId === selectedNodeDetails.id ? "Show Full Graph" : "Focus 1-Hop Neighborhood"}
                                </Button>
                            </div>

                            {/* Outgoing Relations */}
                            <div className="space-y-1.5 pt-1">
                                <span className="text-[10px] font-mono uppercase text-muted-foreground tracking-wider flex items-center gap-1">
                                    <ArrowRight className="h-3 w-3 text-primary" />
                                    Outgoing ({selectedNodeDetails.outgoing.length})
                                </span>
                                {selectedNodeDetails.outgoing.length === 0 ? (
                                    <p className="text-[11px] text-muted-foreground italic pl-2">No outgoing connections</p>
                                ) : (
                                    <div className="space-y-1 max-h-28 overflow-y-auto">
                                        {selectedNodeDetails.outgoing.map((rel, i) => (
                                            <button
                                                key={`${rel.id}-${rel.relation}-${i}`}
                                                type="button"
                                                onClick={() => selectNodeById(rel.id)}
                                                className="w-full text-left text-xs p-1.5 rounded bg-muted/40 hover:bg-muted/80 transition-colors flex items-center justify-between gap-2"
                                            >
                                                <span className="font-mono text-[10px] text-primary shrink-0">{rel.relation}</span>
                                                <span className="font-medium truncate">{rel.target}</span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Incoming Relations */}
                            <div className="space-y-1.5 pt-1">
                                <span className="text-[10px] font-mono uppercase text-muted-foreground tracking-wider flex items-center gap-1">
                                    <ArrowLeft className="h-3 w-3 text-emerald-500" />
                                    Incoming ({selectedNodeDetails.incoming.length})
                                </span>
                                {selectedNodeDetails.incoming.length === 0 ? (
                                    <p className="text-[11px] text-muted-foreground italic pl-2">No incoming connections</p>
                                ) : (
                                    <div className="space-y-1 max-h-28 overflow-y-auto">
                                        {selectedNodeDetails.incoming.map((rel, i) => (
                                            <button
                                                key={`${rel.id}-${rel.relation}-${i}`}
                                                type="button"
                                                onClick={() => selectNodeById(rel.id)}
                                                className="w-full text-left text-xs p-1.5 rounded bg-muted/40 hover:bg-muted/80 transition-colors flex items-center justify-between gap-2"
                                            >
                                                <span className="font-medium truncate">{rel.source}</span>
                                                <span className="font-mono text-[10px] text-emerald-600 shrink-0">{rel.relation}</span>
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        </div>
    )
}

// --- Exported Tab ---

export interface KnowledgeGraphTabProps {
    projectId: string;
    analysisId?: string;
    canEdit?: boolean;
}

export const KnowledgeGraphTab = memo(function KnowledgeGraphTab({
    projectId,
    analysisId,
    canEdit = false,
}: KnowledgeGraphTabProps) {
    if (!projectId) {
        return <div className="p-12 text-center text-muted-foreground italic">No project associated with this analysis.</div>
    }

    return (
        <div className="space-y-6 outline-none">
            <Card className="border-none shadow-none bg-transparent">
                <CardHeader className="px-0">
                    <CardTitle className="text-xl font-semibold flex items-center gap-2">
                        Knowledge Graph
                        <span className="text-[10px] bg-primary/10 text-primary px-2 py-0.5 rounded-full uppercase tracking-widest font-bold">
                            Interactive
                        </span>
                    </CardTitle>
                    <p className="text-sm text-muted-foreground mt-1">
                        Explore interconnected architectural actors, system components, functional requirements, and data entities.
                    </p>
                </CardHeader>
                <CardContent className="px-0">
                    <ReactFlowProvider>
                        <KnowledgeGraphCanvas projectId={projectId} analysisId={analysisId} canEdit={canEdit} />
                    </ReactFlowProvider>
                </CardContent>
            </Card>
        </div>
    )
})
