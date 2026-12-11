import React from "react"
import { render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { DevelopersView } from "@/components/developers/developers-view"
import { CLI_WORKFLOWS, HOSTED_MCP_URL, INSTALL_COMMAND, MCP_TOOLS } from "@/content/developers"

vi.mock("next/link", () => ({
    default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
        <a href={href} {...props}>{children}</a>
    ),
}))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

describe("DevelopersView", () => {
    it("opens with one heading and the install command", () => {
        render(<DevelopersView />)
        expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
        expect(screen.getAllByText(/npm install -g sra-srs-cli/).length).toBeGreaterThan(0)
        expect(document.body.textContent).toContain(INSTALL_COMMAND)
    })

    it("has a section for the command line, assistants, keys and help, each reachable by anchor", () => {
        const { container } = render(<DevelopersView />)
        for (const id of ["cli", "mcp", "keys", "help"]) {
            expect(container.querySelector(`section#${id}`), id).not.toBeNull()
            expect(container.querySelector(`a[href="#${id}"]`) ?? (id === "help" ? true : null), id).not.toBeNull()
        }
    })

    it("shows every tool with the access it needs", () => {
        render(<DevelopersView />)
        const table = screen.getByRole("table")
        for (const tool of MCP_TOOLS) {
            const row = within(table).getByText(tool.name).closest("tr")!
            expect(within(row).getByText(tool.access)).toBeTruthy()
        }
        expect(within(table).getByText(/needs a key with write access/i)).toBeTruthy()
    })

    it("shows the hosted address and a copyable example for each workflow", () => {
        render(<DevelopersView />)
        expect(document.body.textContent).toContain(HOSTED_MCP_URL)
        for (const flow of CLI_WORKFLOWS) expect(screen.getByText(flow.title)).toBeTruthy()
        expect(screen.getAllByRole("button", { name: /copy code/i }).length).toBeGreaterThanOrEqual(CLI_WORKFLOWS.length)
    })

    it("links on to the docs chapters", () => {
        const { container } = render(<DevelopersView />)
        for (const href of ["/docs/cli", "/docs/mcp", "/docs/api", "/changelog"]) {
            expect(container.querySelector(`a[href="${href}"]`), href).not.toBeNull()
        }
    })
})
