import React from "react"
import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import ProjectsPage from "@/app/(shell)/projects/page"

let keyStatus: "loading" | "none" | "has" | "error" = "none"
const refreshKeyStatus = vi.fn()

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("next/link", () => ({
    default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}))
vi.mock("swr", () => ({ default: () => ({ data: [], isLoading: false, mutate: vi.fn() }) }))
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ token: "t", isLoading: false }) }))
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => vi.fn() }))
vi.mock("@/lib/use-analyses-list", () => ({ useAnalysesList: () => ({ items: [] }) }))
vi.mock("@/lib/workspace-context", () => ({
    useWorkspace: () => ({ activeTeam: null, activeTeamId: null, isTeamsMode: false, refreshTeams: vi.fn() }),
}))
vi.mock("@/lib/use-provider-key-status", () => ({
    useProviderKeyStatus: () => ({ status: keyStatus, refresh: refreshKeyStatus }),
}))
vi.mock("@/components/start-without-key", () => ({
    StartWithoutKey: ({ onKeySaved }: { onKeySaved: () => void }) => (
        <button type="button" onClick={onKeySaved}>Add a free Gemini key to start writing</button>
    ),
}))

describe("Projects page, the landing page after sign-in", () => {
    beforeEach(() => {
        keyStatus = "none"
        refreshKeyStatus.mockClear()
    })

    it("tells an account with no AI key how to add one, on the page it lands on", () => {
        render(<ProjectsPage />)
        expect(screen.getByTestId("first-run-key-card")).toBeInTheDocument()
        screen.getByRole("button", { name: /Add a free Gemini key/ }).click()
        expect(refreshKeyStatus).toHaveBeenCalledTimes(1)
    })

    it("shows nothing about keys once one is saved, while loading, or when the check failed", () => {
        for (const status of ["has", "loading", "error"] as const) {
            keyStatus = status
            const view = render(<ProjectsPage />)
            expect(screen.queryByTestId("first-run-key-card")).toBeNull()
            view.unmount()
        }
    })
})
