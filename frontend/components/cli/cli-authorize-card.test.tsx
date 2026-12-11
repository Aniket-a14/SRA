import React from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { ApprovedCard, AskCard, CancelledCard, CheckingCard, InvalidCard } from "@/components/cli/cli-authorize-card"
import type { CliAuthorizeRequest } from "@/lib/cli-authorize"

const request: CliAuthorizeRequest = {
    port: 41234,
    state: "s".repeat(32),
    challenge: "c".repeat(43),
    name: "sra-cli on laptop",
    scopes: ["read", "write"],
    days: 90,
}

const handlers = () => ({ onApprove: vi.fn(), onCancel: vi.fn(), onSignOut: vi.fn() })

describe("approval page cards", () => {
    it("shows the command that started the sign-in and where it stands, in every state", () => {
        const states: [React.ReactElement, string][] = [
            [<AskCard key="a" request={request} working={false} error="" {...handlers()} />, "Waiting for you"],
            [<ApprovedCard key="b" />, "Approved"],
            [<CancelledCard key="c" />, "Cancelled"],
            [<CheckingCard key="d" />, "Checking"],
            [<InvalidCard key="e" reason="The port is missing or not valid." />, "Not valid"],
        ]
        for (const [card, status] of states) {
            const { container, unmount } = render(card)
            expect(container.textContent).toContain("sra auth login --browser")
            expect(screen.getAllByText(status).length).toBeGreaterThan(0)
            unmount()
        }
    })

    it("asks plainly and wires the three actions", () => {
        const h = handlers()
        render(<AskCard request={request} email="me@example.com" working={false} error="" {...h} />)
        fireEvent.click(screen.getByRole("button", { name: /Approve/ }))
        fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
        fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
        expect(h.onApprove).toHaveBeenCalledTimes(1)
        expect(h.onCancel).toHaveBeenCalledTimes(1)
        expect(h.onSignOut).toHaveBeenCalledTimes(1)
    })

    it("only warns about admin access when admin was asked for", () => {
        const { rerender } = render(<AskCard request={request} working={false} error="" {...handlers()} />)
        expect(screen.queryByText(/widest access SRA offers/)).not.toBeInTheDocument()
        rerender(<AskCard request={{ ...request, scopes: ["read", "write", "admin"] }} working={false} error="" {...handlers()} />)
        expect(screen.getByText(/widest access SRA offers/)).toBeInTheDocument()
        expect(screen.getByText("--admin")).toBeInTheDocument()
        expect(screen.getByRole("heading", { name: "Give the SRA command line admin access?" })).toBeInTheDocument()
        expect(screen.getByText("Admin requested")).toBeInTheDocument()
        expect(screen.getByRole("button", { name: /Approve admin access/ })).toBeInTheDocument()
    })

    it("puts the warning above the details, so it is read before the choice", () => {
        render(<AskCard request={{ ...request, scopes: ["read", "write", "admin"] }} working={false} error="" {...handlers()} />)
        const warning = screen.getByText(/widest access SRA offers/)
        const details = screen.getByText("It can")
        expect(warning.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it("moves focus to the title of each state, so a screen reader announces the change", () => {
        render(<ApprovedCard />)
        expect(screen.getByRole("heading", { name: "Approved" })).toHaveFocus()
    })

    it("says the key name comes from the command, not from SRA", () => {
        render(<AskCard request={request} working={false} error="" {...handlers()} />)
        expect(screen.getByText(/chosen by the command/i)).toBeInTheDocument()
    })

    it("disables both choices while the approval is in flight, and shows an error as an alert", () => {
        const { rerender } = render(<AskCard request={request} working error="" {...handlers()} />)
        expect(screen.getByRole("button", { name: /Approve/ })).toBeDisabled()
        expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled()
        expect(screen.queryByRole("alert")).not.toBeInTheDocument()
        rerender(<AskCard request={request} working={false} error="Could not approve this sign-in." {...handlers()} />)
        expect(screen.getByRole("alert")).toHaveTextContent("Could not approve this sign-in. Try again, or run the command again.")
        expect(screen.getByRole("button", { name: /Approve/ })).toBeEnabled()
    })

    it("explains an invalid link and how to get a new one", () => {
        render(<InvalidCard reason="The port is missing or not valid." />)
        expect(screen.getByRole("heading", { name: "This link is not valid" })).toBeInTheDocument()
        expect(screen.getByText(/The port is missing or not valid\./)).toBeInTheDocument()
        expect(screen.getByText(/again to get a new one/)).toBeInTheDocument()
    })
})
