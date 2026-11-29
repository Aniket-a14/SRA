import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { ValidationReport } from "./validation-report"

const props = {
    issues: [],
    projectName: "Maintenance",
    description: "Track work orders",
    onProceed: vi.fn(),
    onBriefChange: vi.fn(),
    onRevalidate: vi.fn(),
}

describe("validation gate", () => {
    it("blocks generation for unresolved clarification, including when there are no issues", () => {
        render(<ValidationReport {...props} hasValidated validationStatus="CLARIFICATION_REQUIRED"
            clarificationQuestions={["Who can assign work?"]} />)
        expect(screen.getByRole("button", { name: "Generate specification" })).toBeDisabled()
    })

    it("blocks a failed verdict even if the finding is dismissed", () => {
        render(<ValidationReport {...props} hasValidated validationStatus="FAIL" />)
        expect(screen.getByRole("button", { name: "Generate specification" })).toBeDisabled()
    })

    it("requires a new check after edits to a previously checked brief", () => {
        render(<ValidationReport {...props} hasValidated validationStatus="PASS" briefChanged />)
        expect(screen.getByRole("button", { name: "Generate specification" })).toBeDisabled()
        expect(screen.getByText("Update your brief and re-run the check before generating.")).toBeInTheDocument()
    })

    it("lets the user explicitly generate without an unavailable check", () => {
        const proceed = vi.fn()
        render(<ValidationReport {...props} onProceed={proceed} validationError={{ title: "Check unavailable" }} />)
        fireEvent.click(screen.getByRole("button", { name: "Generate without check" }))
        expect(proceed).toHaveBeenCalledOnce()
    })

    it("blocks generation after saving an edited brief that previously failed until rechecked", () => {
        render(<ValidationReport {...props} recheckRequired />)
        expect(screen.getByRole("button", { name: "Generate without check" })).toBeDisabled()
        expect(screen.getByText("Update your brief and re-run the check before generating.")).toBeInTheDocument()
    })
})
