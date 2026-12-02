import { describe, it, expect, vi } from "vitest"
import { render, screen, fireEvent } from "@testing-library/react"
import { NextActionsPanel } from "./next-actions-panel"

describe("NextActionsPanel Component", () => {
    it("renders key AI action triggers", () => {
        const onOpenCliTraceability = vi.fn()

        render(
            <NextActionsPanel
                onOpenCliTraceability={onOpenCliTraceability}
            />
        )

        expect(screen.getByText("Code Traceability")).toBeInTheDocument()

        fireEvent.click(screen.getByText("Code Traceability"))
        expect(onOpenCliTraceability).toHaveBeenCalledTimes(1)
    })
})
