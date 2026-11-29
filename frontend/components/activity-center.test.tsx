import { describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { ActivityCenter } from "./activity-center"

const fixtures = vi.hoisted(() => ({
    tasks: [
        { id: "queued", status: "PENDING", title: "Queued job", createdAt: new Date().toISOString() },
        { id: "failed", status: "FAILED", title: "Not resumable", resumable: false, createdAt: new Date().toISOString() },
        { id: "resume", status: "FAILED", title: "Resumable job", resumable: true, createdAt: new Date().toISOString() },
        { id: "partial", status: "COMPLETED", resultQuality: "PARTIAL", title: "Partial job", createdAt: new Date().toISOString() },
    ],
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ token: "test" }) }))
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => vi.fn() }))
vi.mock("swr", () => ({ default: () => ({ data: fixtures.tasks, mutate: vi.fn(), isValidating: false }) }))
vi.mock("@/lib/swr-utils", () => ({ createAuthFetcher: () => vi.fn(), swrOptions: {} }))
vi.mock("@/components/ui/sheet", () => ({
    Sheet: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    SheetDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
}))
vi.mock("@/components/ui/tabs", () => ({
    Tabs: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    TabsList: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    TabsTrigger: ({ children }: { children: React.ReactNode }) => <button>{children}</button>,
}))
vi.mock("@/components/ui/scroll-area", () => ({ ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))

describe("ActivityCenter", () => {
    it("reports queue state, partial results, and only permits resumable failures", () => {
        render(<ActivityCenter open onOpenChange={vi.fn()} />)
        expect(screen.getByText("Queued")).toBeInTheDocument()
        expect(screen.getByText("Partial")).toBeInTheDocument()
        expect(screen.getAllByRole("button", { name: "Resume" })).toHaveLength(1)
        expect(screen.queryByRole("progressbar")).not.toBeInTheDocument()
    })
})
