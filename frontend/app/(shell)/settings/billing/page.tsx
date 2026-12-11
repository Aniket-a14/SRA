"use client"

import Link from "next/link"
import { redirect } from "next/navigation"
import { useSyncExternalStore } from "react"
import { ArrowLeft } from "lucide-react"
import { BillingOverview } from "@/components/billing/billing-overview"
import { useAuth } from "@/lib/auth-context"
import { PAGE_COLUMN, PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style"
import { usePlanUsage } from "@/lib/plan-usage"
import { describeCheckoutReturn } from "@/lib/team-checkout"

const noSubscription = () => () => {}

export default function BillingPage() {
    const { user, isLoading } = useAuth()
    const { usage, refresh } = usePlanUsage(Boolean(user) && !isLoading)
    // The query string is only known in the browser; the server render sees none.
    const search = useSyncExternalStore(noSubscription, () => window.location.search, () => "")
    const checkoutNote = describeCheckoutReturn(new URLSearchParams(search))

    if (!isLoading && !user) {
        redirect("/auth/login")
    }

    if (isLoading) return null

    return (
        <div className={PAGE_CONTAINER}>
            <Link
                href="/settings"
                className="mb-4 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Settings
            </Link>
            <h1 className={`${PAGE_TITLE} mb-2`}>Billing</h1>
            <p className={`${PAGE_COLUMN} mb-8 max-w-2xl text-sm text-muted-foreground sm:mb-10`}>
                Your plan, what you have used, and where to find invoices.
            </p>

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

            <div className={PAGE_COLUMN}>
                <BillingOverview usage={usage} onRefresh={refresh} />
            </div>
        </div>
    )
}
