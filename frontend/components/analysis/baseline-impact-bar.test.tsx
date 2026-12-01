import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { describe, test, expect, vi, beforeEach } from "vitest"
import { BaselineImpactBar } from "./baseline-impact-bar"

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => fetch
}))

const mockFetchBaseline = vi.fn()
const mockSubmitBaseline = vi.fn()
const mockFetchImpact = vi.fn()
const mockFetchContracts = vi.fn()

vi.mock("@/lib/analysis-api", () => ({
    fetchBaselineState: (...args: unknown[]) => mockFetchBaseline(...args),
    submitBaselineForReview: (...args: unknown[]) => mockSubmitBaseline(...args),
    reviewBaselineDecision: vi.fn(),
    fetchChangeImpact: (...args: unknown[]) => mockFetchImpact(...args),
    fetchAnalysisContracts: (...args: unknown[]) => mockFetchContracts(...args)
}))

describe("BaselineImpactBar", () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockFetchBaseline.mockResolvedValue({
            analysisId: "a-1",
            state: "DRAFT",
            events: [],
            requirementLinks: []
        })
        mockSubmitBaseline.mockResolvedValue({ success: true })
        mockFetchImpact.mockResolvedValue({
            analysisId: "a-1",
            disclaimer: "Candidate paths",
            impactedEntities: [{ nodeId: "n1", name: "AuthService", type: "SYSTEM", depth: 0, path: ["AuthService"], confidence: "candidate" }],
            impactedRequirements: [],
            impactedFiles: [{ reqId: "FR-1", filePath: "src/auth.ts", status: "VERIFIED", source: "requirement_links" }],
            impactedDiagrams: []
        })
    })

    test("renders baseline state and allows editor submission + impact modal preview", async () => {
        render(
            <BaselineImpactBar
                analysisId="a-1"
                token="tok"
                canEdit={true}
                canFinalize={true}
                isCompleted={true}
            />
        )

        expect(await screen.findByTestId("baseline-state-badge")).toHaveTextContent("DRAFT")

        fireEvent.click(screen.getByText("Submit review"))
        await waitFor(() => expect(mockSubmitBaseline).toHaveBeenCalledTimes(1))

        fireEvent.click(screen.getByText("Impact"))
        expect(await screen.findByText("Graph Change Impact Preview")).toBeInTheDocument()
        expect(screen.getByText(/AuthService \(SYSTEM\)/)).toBeInTheDocument()
    })
})
