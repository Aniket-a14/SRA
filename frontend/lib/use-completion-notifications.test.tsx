import { describe, expect, it, vi, beforeEach } from "vitest"
import { act, renderHook, waitFor } from "@testing-library/react"
import { useCompletionNotifications, type NotifiableAnalysis } from "./use-completion-notifications"

const mocks = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), notify: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: mocks.error, success: mocks.success } }))
vi.mock("./notifications", () => ({ showNotification: mocks.notify }))

describe("useCompletionNotifications", () => {
    beforeEach(() => {
        localStorage.clear()
        vi.clearAllMocks()
    })

    it("announces completion if the page is reopened during a resumed run", async () => {
        localStorage.setItem("sra:notified-analyses", JSON.stringify(["same-id"]))
        const row = (status: string): NotifiableAnalysis[] => [{ id: "same-id", status }]
        const { rerender } = renderHook(({ analyses }) => useCompletionNotifications(analyses), {
            initialProps: { analyses: row("IN_PROGRESS") }
        })
        rerender({ analyses: row("COMPLETED") })
        await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
    })

    it("announces a successful completion after a failed analysis is resumed", async () => {
        const row = (status: string): NotifiableAnalysis[] => [{ id: "same-id", title: "Test", status }]
        const { rerender } = renderHook(({ analyses }) => useCompletionNotifications(analyses), {
            initialProps: { analyses: row("IN_PROGRESS") }
        })
        rerender({ analyses: row("FAILED") })
        await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
        rerender({ analyses: row("PENDING") })
        rerender({ analyses: row("COMPLETED") })
        await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
        rerender({ analyses: row("COMPLETED") })
        await act(async () => {})
        expect(mocks.success).toHaveBeenCalledTimes(1)
    })

    it("counts a resumed analysis only once in unreadCount when it finishes again", async () => {
        const row = (status: string): NotifiableAnalysis[] => [{ id: "same-id", title: "Test", status }]
        const { result, rerender } = renderHook(({ analyses }) => useCompletionNotifications(analyses), {
            initialProps: { analyses: row("IN_PROGRESS") }
        })
        rerender({ analyses: row("FAILED") })
        await waitFor(() => expect(result.current.unreadCount).toBe(1))
        rerender({ analyses: row("PENDING") })
        rerender({ analyses: row("COMPLETED") })
        await waitFor(() => expect(mocks.success).toHaveBeenCalledTimes(1))
        expect(result.current.unreadCount).toBe(1)
    })
})
