import React from "react"
import { render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import SettingsPage from "@/app/(shell)/settings/page"

let isLoading = false
let keyStatus: "loading" | "none" | "has" | "error" = "has"
const refreshKeyStatus = vi.fn()
let user: { id: string } | null = { id: "u1" }
const scrollIntoView = vi.fn()

vi.mock("next/navigation", () => ({ redirect: vi.fn() }))
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user, isLoading }) }))
vi.mock("@/lib/plan-usage", () => ({ usePlanUsage: () => ({ usage: null, refresh: vi.fn() }) }))
vi.mock("@/lib/use-provider-key-status", () => ({
    useProviderKeyStatus: () => ({ status: keyStatus, refresh: refreshKeyStatus }),
}))
vi.mock("@/components/start-without-key", () => ({
    StartWithoutKey: ({ onKeySaved }: { onKeySaved: () => void }) => (
        <button type="button" data-testid="guide-card" onClick={onKeySaved}>Add an AI key to start writing</button>
    ),
}))
vi.mock("@/lib/team-checkout", () => ({ describeCheckoutReturn: () => null }))
vi.mock("@/components/security-settings", () => ({ SecuritySettings: () => <div data-testid="security-settings" /> }))
vi.mock("@/components/api-key-manager", () => ({ ApiKeyManager: () => <div data-testid="api-key-manager" /> }))
vi.mock("@/components/provider-key-manager", () => ({ ProviderKeyManager: () => <div data-testid="provider-key-manager" /> }))
vi.mock("@/components/indexing-choice-card", () => ({ IndexingChoiceCard: () => <div data-testid="indexing-choice-card" /> }))
vi.mock("@/components/shared-knowledge-card", () => ({ SharedKnowledgeCard: () => <div data-testid="shared-knowledge-card" /> }))
vi.mock("@/components/privacy-settings", () => ({ PrivacySettings: () => <div data-testid="privacy-settings" /> }))
vi.mock("@/components/model-quota-panel", () => ({ ModelQuotaPanel: () => <div data-testid="model-quota-panel" /> }))
vi.mock("@/components/plan-usage-notice", () => ({ PlanUsageNotice: () => <div data-testid="plan-usage-notice" /> }))
vi.mock("@/components/billing-portal-card", () => ({ BillingPortalCard: () => <div data-testid="billing-portal-card" /> }))
vi.mock("@/components/token-usage-observatory", () => ({ TokenUsageObservatory: () => <div data-testid="token-usage-observatory" /> }))
vi.mock("@/components/audit-log-viewer", () => ({ AuditLogViewer: () => <div data-testid="audit-log-viewer" /> }))

describe("Settings page", () => {
    beforeEach(() => {
        isLoading = false
        keyStatus = "has"
        refreshKeyStatus.mockClear()
        user = { id: "u1" }
        scrollIntoView.mockClear()
        Element.prototype.scrollIntoView = scrollIntoView
        window.history.replaceState(null, "", "/settings")
    })
    afterEach(() => window.history.replaceState(null, "", "/"))

    it("puts AI providers first, the one setting a new account must change before it can write", () => {
        render(<SettingsPage />)
        const headings = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)
        expect(headings[0]).toBe("AI providers")
        expect(headings.indexOf("AI providers")).toBeLessThan(headings.indexOf("Account security"))
        expect(document.getElementById("ai-providers")).toContainElement(screen.getByTestId("provider-key-manager"))
    })

    it("scrolls to the AI providers section when opened from the AI keys link", () => {
        window.history.replaceState(null, "", "/settings#ai-providers")
        render(<SettingsPage />)
        expect(scrollIntoView).toHaveBeenCalledTimes(1)
    })

    it("scrolls once, not again when the signed-in user object is replaced by a refresh", () => {
        window.history.replaceState(null, "", "/settings#ai-providers")
        const view = render(<SettingsPage />)
        expect(scrollIntoView).toHaveBeenCalledTimes(1)
        user = { id: "u1" } // same person, new object, as a token refresh produces
        view.rerender(<SettingsPage />)
        user = { id: "u1" }
        view.rerender(<SettingsPage />)
        expect(scrollIntoView).toHaveBeenCalledTimes(1)
    })

    it("does not scroll for a plain visit, and waits until the page has rendered", () => {
        render(<SettingsPage />)
        expect(scrollIntoView).not.toHaveBeenCalled()

        window.history.replaceState(null, "", "/settings#ai-providers")
        isLoading = true
        const view = render(<SettingsPage />)
        expect(scrollIntoView).not.toHaveBeenCalled()
        view.unmount()
    })

    it("shows the guided key card above the key list while no key is saved, and not otherwise", () => {
        keyStatus = "none"
        const view = render(<SettingsPage />)
        const card = screen.getByTestId("guide-card")
        expect(document.getElementById("ai-providers")).toContainElement(card)
        expect(card.compareDocumentPosition(screen.getByTestId("provider-key-manager")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        view.unmount()

        for (const status of ["has", "loading", "error"] as const) {
            keyStatus = status
            const v = render(<SettingsPage />)
            expect(screen.queryByTestId("guide-card")).toBeNull()
            v.unmount()
        }
    })

    it("refreshes the key status when a key is saved from the card", () => {
        keyStatus = "none"
        render(<SettingsPage />)
        screen.getByTestId("guide-card").click()
        expect(refreshKeyStatus).toHaveBeenCalledTimes(1)
    })
})
