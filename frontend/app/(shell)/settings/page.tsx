"use client"

import { PAGE_COLUMN, PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style"
import { SecuritySettings } from "@/components/security-settings"
import { ApiKeyManager } from "@/components/api-key-manager"
import { ProviderKeyManager } from "@/components/provider-key-manager"
import { IndexingChoiceCard } from "@/components/indexing-choice-card"
import { SharedKnowledgeCard } from "@/components/shared-knowledge-card"
import { PrivacySettings } from "@/components/privacy-settings"
import { ModelQuotaPanel } from "@/components/model-quota-panel"
import { PlanUsageNotice } from "@/components/plan-usage-notice"
import { BillingPortalCard } from "@/components/billing-portal-card"
import { TokenUsageObservatory } from "@/components/token-usage-observatory"
import { AuditLogViewer } from "@/components/audit-log-viewer"
import { useAuth } from "@/lib/auth-context"
import { redirect } from "next/navigation"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { describeCheckoutReturn } from "@/lib/team-checkout"
import { usePlanUsage } from "@/lib/plan-usage"
import { StartWithoutKey } from "@/components/start-without-key"
import { useProviderKeyStatus } from "@/lib/use-provider-key-status"

const noSubscription = () => () => {}

export default function SettingsPage() {
    const { user, isLoading } = useAuth()
    const { usage, refresh } = usePlanUsage(Boolean(user) && !isLoading)
    const { status: keyStatus, refresh: refreshKeyStatus } = useProviderKeyStatus()
    // Saving from the guide card below must show up in the key list under it, which loads its own copy.
    const [keysVersion, setKeysVersion] = useState(0)
    // The query string is only known in the browser; the server render sees none.
    const search = useSyncExternalStore(noSubscription, () => window.location.search, () => "")
    const checkoutNote = describeCheckoutReturn(new URLSearchParams(search))

    // The page renders nothing while auth loads, so the browser's own jump to #ai-providers finds
    // no element. Do it once the page is there.
    // Once only: `user` is replaced on every profile load and silent token refresh, and each of those
    // must not drag someone who has since scrolled down to Billing back to the top.
    const scrolledToHash = useRef(false)
    const signedIn = Boolean(user)
    useEffect(() => {
        if (scrolledToHash.current || isLoading || !signedIn || window.location.hash !== "#ai-providers") return
        scrolledToHash.current = true
        document.getElementById("ai-providers")?.scrollIntoView({ block: "start" })
    }, [isLoading, signedIn])

    if (!isLoading && !user) {
        redirect("/auth/login")
    }

    if (isLoading) return null

    return (
        <div className={PAGE_CONTAINER}>
            <h1 className={`${PAGE_TITLE} mb-8 sm:mb-10`}>Settings</h1>

            {checkoutNote && (
                <p
                    role={checkoutNote.tone === "error" ? "alert" : "status"}
                    className={`${PAGE_COLUMN} mb-8 rounded-lg border px-4 py-3 text-sm ${
                        checkoutNote.tone === "error"
                            ? "border-destructive/40 text-destructive"
                            : "border-foreground/15 text-foreground"
                    }`}
                >
                    {checkoutNote.text}
                </p>
            )}

            <div className={`${PAGE_COLUMN} space-y-8 sm:space-y-10`}>
                {/* First on the page: the one setting a new account must change before it can write. */}
                <div id="ai-providers" className="min-w-0 scroll-mt-6 space-y-4">
                    <h2 className="text-xs font-mono uppercase tracking-wide text-muted-foreground">AI providers</h2>
                    {keyStatus === "none" && (
                        <StartWithoutKey onKeySaved={() => { refreshKeyStatus(); setKeysVersion((v) => v + 1) }} />
                    )}
                    <ProviderKeyManager key={keysVersion} />
                    <IndexingChoiceCard />
                    <SharedKnowledgeCard />
                </div>

                <div className="min-w-0 space-y-4">
                    <h2 className="text-xs font-mono uppercase tracking-wide text-muted-foreground">Account security</h2>
                    <SecuritySettings />
                </div>

                <div className="min-w-0 space-y-4">
                    <h2 className="text-xs font-mono uppercase tracking-wide text-muted-foreground">Activity &amp; Audit Trail</h2>
                    <AuditLogViewer />
                </div>

                <div className="min-w-0 space-y-4">
                    <h2 className="text-xs font-mono uppercase tracking-wide text-muted-foreground">Usage &amp; limits</h2>
                    <BillingPortalCard usage={usage} onRefresh={refresh} />
                    <PlanUsageNotice usage={usage} />
                    <ModelQuotaPanel />
                    <TokenUsageObservatory />
                </div>

                <div className="min-w-0 space-y-4">
                    <h2 className="text-xs font-mono uppercase tracking-wide text-muted-foreground">API access</h2>
                    <ApiKeyManager />
                </div>

                <div className="min-w-0 space-y-4">
                    <h2 className="text-xs font-mono uppercase tracking-wide text-muted-foreground">Privacy</h2>
                    <PrivacySettings />
                </div>
            </div>
        </div>
    )
}
