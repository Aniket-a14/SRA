import { render, screen, fireEvent, waitFor } from "@testing-library/react"
import { describe, test, expect, vi, beforeEach } from "vitest"
import { BaselineImpactBar } from "./baseline-impact-bar"

vi.mock("@/lib/hooks", () => ({
    useAuthFetch: () => fetch
}))

const mockFetchBaseline = vi.fn()
const mockSubmitBaseline = vi.fn()
const mockReviewBaseline = vi.fn()
const mockFetchImpact = vi.fn()
const mockFetchContracts = vi.fn()
const mockToastError = vi.fn()

vi.mock("sonner", () => ({
    toast: { error: (...args: unknown[]) => mockToastError(...args), success: vi.fn() }
}))

vi.mock("@/lib/analysis-api", () => ({
    fetchBaselineState: (...args: unknown[]) => mockFetchBaseline(...args),
    submitBaselineForReview: (...args: unknown[]) => mockSubmitBaseline(...args),
    reviewBaselineDecision: (...args: unknown[]) => mockReviewBaseline(...args),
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

    test.each([
        ["analysis", "Could not refresh the specification"],
        ["baseline", "Could not refresh the baseline. Review the latest revision before approving."],
    ])("reports a stale %s refresh failure without approving", async (failingRefresh, message) => {
        mockFetchBaseline.mockResolvedValueOnce({
            analysisId: "a-1",
            state: "IN_REVIEW",
            hashMatchesCurrent: false,
            events: [],
            requirementLinks: []
        })
        const refreshAnalysis = vi.fn().mockResolvedValue(undefined)
        if (failingRefresh === "analysis") refreshAnalysis.mockRejectedValueOnce(new Error(message))
        else mockFetchBaseline.mockRejectedValueOnce(new Error("Baseline endpoint failed"))
        render(
            <BaselineImpactBar
                analysisId="a-1"
                token="tok"
                canEdit={true}
                canFinalize={true}
                isCompleted={true}
                onRefreshAnalysis={refreshAnalysis}
            />
        )

        fireEvent.click(await screen.findByRole("button", { name: "Approve" }))

        await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(message))
        expect(mockReviewBaseline).not.toHaveBeenCalled()
        expect(refreshAnalysis).toHaveBeenCalledOnce()
    })

    test("requires another review after successfully refreshing a stale revision", async () => {
        mockFetchBaseline.mockResolvedValueOnce({
            analysisId: "a-1",
            state: "IN_REVIEW",
            analysisUpdatedAt: "2026-12-02T09:00:00.000Z",
            events: [],
            requirementLinks: []
        })
        const refreshAnalysis = vi.fn().mockResolvedValue(undefined)
        render(
            <BaselineImpactBar
                analysisId="a-1"
                token="tok"
                canEdit={true}
                canFinalize={true}
                isCompleted={true}
                renderedUpdatedAt="2026-12-02T08:00:00.000Z"
                onRefreshAnalysis={refreshAnalysis}
            />
        )

        fireEvent.click(await screen.findByRole("button", { name: "Approve" }))

        await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(expect.stringContaining("review the latest revision")))
        expect(refreshAnalysis).toHaveBeenCalledOnce()
        expect(mockFetchBaseline).toHaveBeenCalledTimes(2)
        expect(mockReviewBaseline).not.toHaveBeenCalled()
    })

    test("renders Contracts modal with sm:max-w-4xl width override, scrollable body, and copy button", async () => {
        mockFetchContracts.mockResolvedValueOnce({
            files: [{ path: "openapi.yaml", kind: "yaml", content: "openapi: 3.1.0\n# long comment line" }]
        })
        const writeText = vi.fn().mockResolvedValue(undefined)
        Object.assign(navigator, { clipboard: { writeText } })

        render(
            <BaselineImpactBar
                analysisId="a-1"
                token="tok"
                canEdit={true}
                canFinalize={true}
                isCompleted={true}
            />
        )

        fireEvent.click(await screen.findByRole("button", { name: /Contracts/i }))
        const title = await screen.findByText(/Deterministic Contracts & Test Scaffolds/)
        const dialog = title.closest('[role="dialog"]')
        expect(dialog?.className).toContain("sm:max-w-4xl")
        expect(dialog?.className).toContain("overflow-hidden")

        fireEvent.click(screen.getByRole("button", { name: /Copy/i }))
        await waitFor(() => expect(writeText).toHaveBeenCalledWith("openapi: 3.1.0\n# long comment line"))
        expect(await screen.findByText("Copied")).toBeInTheDocument()
    })
})
