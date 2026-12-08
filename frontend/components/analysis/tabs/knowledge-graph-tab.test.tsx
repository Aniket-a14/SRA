import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import * as React from "react"

const mockAuthFetch = vi.fn()
const mockFitView = vi.fn()

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => mockAuthFetch,
}))

vi.mock("sonner", () => ({
    toast: {
        success: vi.fn(),
        error: vi.fn(),
    },
}))

vi.mock("html-to-image", () => ({
    toPng: vi.fn().mockResolvedValue("data:image/png;base64,fake"),
}))

vi.mock("@xyflow/react", () => ({
    ReactFlowProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    useReactFlow: () => ({ fitView: mockFitView }),
    useNodesState: (initial: unknown[]) => React.useState(initial),
    useEdgesState: (initial: unknown[]) => React.useState(initial),
    MarkerType: { ArrowClosed: "arrowclosed" },
    Position: { Top: "top", Bottom: "bottom" },
    Handle: () => null,
    Background: () => null,
    Controls: () => null,
    MiniMap: () => <div data-testid="kg-minimap" />,
    ReactFlow: ({
        nodes,
        edges,
        onNodeClick,
        onPaneClick,
    }: {
        nodes: Array<{ id: string; data: { label: string; dimmed?: boolean } }>;
        edges: Array<{ id: string; source: string; target: string; label?: string }>;
        onNodeClick?: (e: React.MouseEvent, node: { id: string }) => void;
        onPaneClick?: () => void;
    }) => (
        <div data-testid="rf-canvas" onClick={() => onPaneClick?.()}>
            <div data-testid="rf-nodes">
                {nodes.map((n) => (
                    <button
                        key={n.id}
                        type="button"
                        data-testid={`rf-node-${n.id}`}
                        data-dimmed={String(Boolean(n.data?.dimmed))}
                        onClick={(ev) => {
                            ev.stopPropagation()
                            onNodeClick?.(ev, n)
                        }}
                    >
                        {n.data?.label}
                    </button>
                ))}
            </div>
            <div data-testid="rf-edges">
                {edges.map((e) => (
                    <span key={e.id} data-testid={`rf-edge-${e.source}-${e.target}`}>
                        {e.label}
                    </span>
                ))}
            </div>
        </div>
    ),
}))

import { KnowledgeGraphTab } from "./knowledge-graph-tab"

const SAMPLE_GRAPH = {
    nodes: [
        { id: "n1", name: "Commuter", type: "ACTOR" },
        { id: "n2", name: "Tap In", type: "FEATURE" },
        { id: "n3", name: "Fare Ledger", type: "DATA_ENTITY" },
    ],
    edges: [
        { id: "e1", sourceId: "n1", targetId: "n2", relation: "USES" },
        { id: "e2", sourceId: "n2", targetId: "n3", relation: "UPDATES" },
    ],
}

describe("KnowledgeGraphTab", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockAuthFetch.mockResolvedValue({
            ok: true,
            json: async () => ({ data: SAMPLE_GRAPH }),
        })
    })

    it("loads scoped analysis graph by default, preserves 1-hop neighbors on search, and filters by relation", async () => {
        render(<KnowledgeGraphTab projectId="proj-1" analysisId="ana-1" canEdit={true} />)

        await waitFor(() => {
            expect(screen.getByTestId("rf-node-n1")).toBeInTheDocument()
        })

        expect(mockAuthFetch).toHaveBeenCalledWith(expect.stringContaining("/projects/proj-1/graph?analysisId=ana-1"))

        // Search for Commuter keeps Tap In (1-hop neighbor) when +Neighbors is active
        const search = screen.getByLabelText("Search knowledge graph nodes")
        fireEvent.change(search, { target: { value: "Commuter" } })
        expect(screen.getByTestId("rf-node-n1")).toBeInTheDocument()
        expect(screen.getByTestId("rf-node-n2")).toBeInTheDocument()
        expect(screen.queryByTestId("rf-node-n3")).toBeNull()

        // Toggle off +Neighbors -> isolates only matching Commuter node
        fireEvent.click(screen.getByRole("button", { name: "+Neighbors" }))
        expect(screen.queryByTestId("rf-node-n2")).toBeNull()

        // Clear search and filter by relation UPDATES -> keeps only UPDATES edge
        fireEvent.change(search, { target: { value: "" } })
        fireEvent.change(screen.getByLabelText("Filter by edge relation"), { target: { value: "UPDATES" } })
        expect(screen.queryByTestId("rf-edge-n1-n2")).toBeNull()
        expect(screen.getByTestId("rf-edge-n2-n3")).toBeInTheDocument()
    })

    it("opens clickable neighbor traversal in Inspector without snapping layout or resetting camera", async () => {
        render(<KnowledgeGraphTab projectId="proj-1" analysisId="ana-1" canEdit={false} />)

        await waitFor(() => {
            expect(screen.getByTestId("rf-node-n1")).toBeInTheDocument()
        })

        // Rebuild button hidden for read-only users
        expect(screen.queryByRole("button", { name: "Rebuild" })).toBeNull()

        const initialFitCalls = mockFitView.mock.calls.length
        fireEvent.click(screen.getByTestId("rf-node-n1"))

        // Clicking node opens Inspector & dims non-connected Fare Ledger (n3) without re-running fitView
        expect(screen.getByRole("button", { name: "Focus 1-Hop Neighborhood" })).toBeInTheDocument()
        expect(screen.getByTestId("rf-node-n3")).toHaveAttribute("data-dimmed", "true")
        expect(mockFitView.mock.calls.length).toBe(initialFitCalls)

        // Click outgoing neighbor "Tap In" in Inspector to traverse cleanly to n2
        const outgoingButton = screen.getAllByRole("button").find((b) => b.textContent?.includes("USES") && b.textContent?.includes("Tap In"))
        expect(outgoingButton).toBeDefined()
        fireEvent.click(outgoingButton!)

        // Now Fare Ledger (n3) is connected to Tap In (n2) so it is no longer dimmed
        expect(screen.getByTestId("rf-node-n3")).toHaveAttribute("data-dimmed", "false")
    })

    it("switches scope to All Project and triggers Rebuild Graph when canEdit is true", async () => {
        render(<KnowledgeGraphTab projectId="proj-1" analysisId="ana-1" canEdit={true} />)

        await waitFor(() => {
            expect(screen.getByTestId("rf-node-n1")).toBeInTheDocument()
        })

        fireEvent.click(screen.getByRole("button", { name: "All Project" }))
        await waitFor(() => {
            expect(mockAuthFetch).toHaveBeenCalledWith(expect.stringMatching(/\/projects\/proj-1\/graph$/))
        })

        mockAuthFetch.mockResolvedValueOnce({
            ok: true,
            json: async () => ({ data: { queued: true } }),
        })
        fireEvent.click(screen.getByRole("button", { name: "Rebuild" }))
        await waitFor(() => {
            expect(mockAuthFetch).toHaveBeenCalledWith(
                expect.stringContaining("/analyze/ana-1/graph/extract"),
                expect.objectContaining({ method: "POST" })
            )
        })
    })

    const graphWith = (extraction: Record<string, unknown>, graph: unknown = { nodes: [], edges: [] }) => ({
        ok: true,
        json: async () => ({ data: { ...(graph as object), extraction } }),
    })

    it("says why a build failed and lets an editor try again", async () => {
        mockAuthFetch.mockResolvedValue(graphWith({ state: "FAILED", reason: "Your AI provider's usage limit was reached. Try again later." }))
        render(<KnowledgeGraphTab projectId="proj-1" analysisId="ana-1" canEdit={true} />)

        const alert = await screen.findByRole("alert")
        expect(alert).toHaveTextContent("could not be built")
        expect(alert).toHaveTextContent("usage limit was reached")

        mockAuthFetch.mockClear()
        fireEvent.click(screen.getByRole("button", { name: "Try again" }))
        await waitFor(() => {
            expect(mockAuthFetch).toHaveBeenCalledWith(
                expect.stringContaining("/analyze/ana-1/graph/extract"),
                expect.objectContaining({ method: "POST" })
            )
        })
        expect(await screen.findByRole("status")).toHaveTextContent("Building the knowledge graph")
        expect(screen.queryByRole("alert")).toBeNull()
    })

    it("shows the failure to a viewer without offering a rebuild", async () => {
        mockAuthFetch.mockResolvedValue(graphWith({ state: "FAILED", reason: null }))
        render(<KnowledgeGraphTab projectId="proj-1" analysisId="ana-1" canEdit={false} />)

        expect(await screen.findByRole("alert")).toBeInTheDocument()
        expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
    })

    it("keeps checking while a build is running and draws the graph when it finishes", async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        try {
            mockAuthFetch
                .mockResolvedValueOnce(graphWith({ state: "RUNNING" }))
                .mockResolvedValue(graphWith({ state: "READY" }, SAMPLE_GRAPH))
            render(<KnowledgeGraphTab projectId="proj-1" analysisId="ana-1" canEdit={true} />)

            expect(await screen.findByRole("status")).toBeInTheDocument()
            await vi.advanceTimersByTimeAsync(4100)

            expect(await screen.findByTestId("rf-node-n1")).toBeInTheDocument()
            expect(screen.queryByRole("status")).toBeNull()
            const calls = mockAuthFetch.mock.calls.length
            await vi.advanceTimersByTimeAsync(12000)
            expect(mockAuthFetch.mock.calls.length).toBe(calls)
        } finally {
            vi.useRealTimers()
        }
    })
})
