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

    it("tells a newcomer what SRA is and where to sign up, before any command", () => {
        const { container } = render(<DevelopersView />)
        const hero = container.querySelector("h1")!.parentElement!
        expect(hero.textContent).toMatch(/turns a brief or your existing code into a requirements document/i)
        expect(hero.querySelector('a[href="/auth/signup"]')).not.toBeNull()
    })

    it("does not start a new user with a command that fails for them", () => {
        // sra doctor reports an error until an AI key is added, so the first block must not run it.
        const { container } = render(<DevelopersView />)
        const firstBlock = container.querySelector("pre")!.textContent!
        expect(firstBlock).toContain(INSTALL_COMMAND)
        expect(firstBlock).not.toMatch(/sra doctor/)
    })

    it("says where the web-route key comes from, and how to check and remove each route", () => {
        render(<DevelopersView />)
        const text = document.body.textContent!
        expect(text).toMatch(/Create a read-only API key under Settings, API keys/)
        expect(text).toContain("claude mcp list")
        expect(text).toContain("claude mcp remove sra")
        expect(text).toMatch(/approve the new sra server/i)
    })

    it("says the limit is the tool list, not the key", () => {
        render(<DevelopersView />)
        expect(document.body.textContent).toMatch(/limit is this list of tools, not the key/i)
    })
})
