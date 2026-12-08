import { describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { getAnalysisQualityState } from "./analysis-quality"
import { TaskInspectorDialog } from "@/components/analysis/task-inspector-dialog"
import { ActivityCenter } from "@/components/activity-center"
import type { Analysis } from "@/types/analysis"

const activityMocks = vi.hoisted(() => ({
    tasks: [
        {
            id: "needs-work-1",
            status: "COMPLETED",
            resultQuality: "PARTIAL",
            qualityGateStatus: "NEEDS_WORK",
            needsWorkReasons: [
                "Feature 'Librarian Overrides' had placeholder requirement IDs.",
                "Quality score 82/100 is below the 85 approval threshold."
            ],
            title: "Library System",
            inputPreview: "Build library room booking system",
            createdAt: new Date().toISOString()
        },
        {
            id: "complete-1",
            status: "COMPLETED",
            resultQuality: "FULL",
            qualityGateStatus: "PASSED",
            title: "Billing App",
            inputPreview: "Build billing platform",
            createdAt: new Date().toISOString()
        }
    ]
}))

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ token: "test" }) }))
vi.mock("@/lib/hooks", () => ({ useAuthFetch: () => vi.fn() }))
vi.mock("@/lib/use-analyses-list", () => ({
    useAnalysesList: () => ({ items: activityMocks.tasks, mutate: vi.fn(), isValidating: false })
}))
vi.mock("@/components/ui/sheet", () => ({
    Sheet: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    SheetTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    SheetDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>
}))
vi.mock("@/components/ui/dialog", () => ({
    Dialog: ({ children, open }: { children: React.ReactNode; open?: boolean }) => (open ? <div>{children}</div> : null),
    DialogContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DialogHeader: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    DialogTitle: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    DialogDescription: ({ children }: { children: React.ReactNode }) => <p>{children}</p>
}))
vi.mock("@/components/ui/tabs", () => ({
    Tabs: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    TabsList: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    TabsTrigger: ({ children }: { children: React.ReactNode }) => <button>{children}</button>
}))
vi.mock("@/components/ui/scroll-area", () => ({ ScrollArea: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }))

describe("getAnalysisQualityState and Needs work UI", () => {
    it("identifies NEEDS_WORK both from new qualityGateStatus and legacy qualityAudit records", () => {
        const legacyNeedsWork = getAnalysisQualityState({
            status: "COMPLETED",
            resultQuality: "FULL",
            resultJson: {
                qualityAudit: {
                    score: 82,
                    status: "NEEDS_WORK",
                    issues: ["Feature 'Librarian Overrides' contains placeholder requirement IDs."]
                }
            }
        })
        expect(legacyNeedsWork.isNeedsWork).toBe(true)
        expect(legacyNeedsWork.label).toBe("Needs work")
        expect(legacyNeedsWork.reasons).toEqual([
            "Feature 'Librarian Overrides' contains placeholder requirement IDs.",
            "Quality score 82/100 is below the 85 approval threshold."
        ])

        const complete = getAnalysisQualityState({
            status: "COMPLETED",
            resultQuality: "FULL",
            qualityGateStatus: "PASSED"
        })
        expect(complete.isNeedsWork).toBe(false)
        expect(complete.label).toBe("Complete")
    })

    it("renders Needs work badge and rejection reasons in TaskInspectorDialog", () => {
        const analysis = {
            id: "a1",
            userId: "u1",
            version: 1,
            title: "Library System",
            status: "COMPLETED",
            resultQuality: "PARTIAL",
            qualityGateStatus: "NEEDS_WORK",
            needsWorkReasons: [
                "Feature 'Librarian Overrides' lacks specification prose.",
                "Quality score 82/100 is below the 85 approval threshold."
            ],
            metadata: {
                qualityAudit: {
                    score: 82,
                    status: "NEEDS_WORK",
                    issues: ["Feature 'Librarian Overrides' lacks specification prose."]
                }
            },
            createdAt: new Date().toISOString()
        } as unknown as Analysis

        render(<TaskInspectorDialog analysis={analysis} open onOpenChange={vi.fn()} />)
        expect(screen.getAllByText("Needs work").length).toBeGreaterThanOrEqual(1)
        expect(screen.getByText("Why it needs work:")).toBeInTheDocument()
        expect(screen.getByText("Feature 'Librarian Overrides' lacks specification prose.")).toBeInTheDocument()
        expect(screen.getByText("82/100")).toBeInTheDocument()
    })

    it("renders Needs work badge and reasons in ActivityCenter instead of Completed", () => {
        render(<ActivityCenter open onOpenChange={vi.fn()} />)
        expect(screen.getAllByText("Needs work").length).toBeGreaterThanOrEqual(1)
        expect(screen.getByText("Feature 'Librarian Overrides' had placeholder requirement IDs.")).toBeInTheDocument()
        expect(screen.getByText("Completed")).toBeInTheDocument()
    })
})
