"use client"

import { useState } from "react"
import { CreditCard, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAuthFetch } from "@/lib/hooks"
import { usePlanUsage, type PlanUsage } from "@/lib/plan-usage"
import { openBillingPortal, requestBillingPortal } from "@/lib/team-checkout"

/**
 * Opens Dodo's hosted customer portal for users with a Team subscription.
 * Renders nothing when the account has no Dodo subscription.
 */
export function BillingPortalCard({ usage: provided }: { usage?: PlanUsage | null }) {
    const fetched = usePlanUsage(provided === undefined)
    const usage = provided === undefined ? fetched.usage : provided
    const authFetch = useAuthFetch()
    const [opening, setOpening] = useState(false)
    const [error, setError] = useState<string | null>(null)

    if (!usage?.hasBillingPortal) return null

    const handleManageBilling = async () => {
        setOpening(true)
        setError(null)
        const result = await requestBillingPortal(authFetch)
        if (result.kind === "redirect") {
            openBillingPortal(result.url)
            return
        }
        setOpening(false)
        if (result.kind === "signin") {
            setError("Please sign in again to manage billing.")
            return
        }
        setError(result.message)
    }

    return (
        <div className="border border-foreground/10 p-6">
            <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                    <h3 className="flex items-center gap-2 font-medium">
                        <CreditCard className="h-4 w-4" aria-hidden="true" />
                        Team subscription
                    </h3>
                    <p className="text-sm text-muted-foreground">
                        Update your payment method, download invoices, or cancel your subscription.
                    </p>
                </div>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="w-full sm:w-auto rounded-full shrink-0"
                    onClick={handleManageBilling}
                    disabled={opening}
                >
                    {opening ? "Opening..." : "Manage billing"}
                    <ExternalLink className="h-3.5 w-3.5 ml-2" aria-hidden="true" />
                </Button>
            </div>
            {error && (
                <p role="alert" className="mt-3 text-xs text-destructive">
                    {error}
                </p>
            )}
        </div>
    )
}
