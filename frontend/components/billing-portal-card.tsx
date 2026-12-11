"use client"

import { useState } from "react"
import Link from "next/link"
import { CreditCard, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAuthFetch } from "@/lib/hooks"
import { PLAN_LABELS, usePlanUsage, type PlanUsage } from "@/lib/plan-usage"
import {
    openBillingPortal,
    requestBillingPortal,
    teamUpgradePath,
} from "@/lib/team-checkout"
import { ExtraSeatsControl, describeSeatCharge } from "@/components/billing/extra-seats-control"

export { describeSeatCharge }

/**
 * Settings plan card showing the user's current plan, Team seat/viewer counts and extra-seat
 * controls, Pro-to-Team upgrade CTA, and Dodo hosted Manage billing portal link.
 */
export function BillingPortalCard({
    usage: provided,
    onRefresh,
}: {
    usage?: PlanUsage | null
    onRefresh?: () => Promise<void> | void
}) {
    const fetched = usePlanUsage(provided === undefined)
    const usage = provided === undefined ? fetched.usage : provided
    const refresh = onRefresh ?? fetched.refresh
    const authFetch = useAuthFetch()

    const [opening, setOpening] = useState(false)
    const [error, setError] = useState<string | null>(null)

    if (!usage) return null

    const planName = PLAN_LABELS[usage.plan] || usage.plan
    const seatLimitDisplay = usage.teamSeats?.limit ?? 5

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
        <div className="border border-foreground/10 p-6 space-y-4">
            <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                    <h3 className="flex items-center gap-2 font-medium">
                        <CreditCard className="h-4 w-4" aria-hidden="true" />
                        <span>{planName}</span>
                    </h3>
                    {usage.plan === "TEAM" && usage.teamSeats ? (
                        <p className="text-sm text-muted-foreground">
                            {usage.teamSeats.used} of {seatLimitDisplay} seats used, {usage.teamSeats.viewersUsed} of {usage.teamSeats.viewersLimit} viewers
                        </p>
                    ) : usage.plan === "PRO" ? (
                        <p className="text-sm text-muted-foreground">
                            Unlimited solo analyses. Upgrade to Team for shared workspaces.
                        </p>
                    ) : usage.plan === "PERSONAL" ? (
                        <p className="text-sm text-muted-foreground">
                            3 analyses per day. Upgrade to Pro or Team for unlimited analyses.
                        </p>
                    ) : (
                        <p className="text-sm text-muted-foreground">
                            Organization workspace billing is managed by your organization admins.
                        </p>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {usage.plan === "PRO" && (
                        <Button asChild size="sm" className="rounded-full">
                            <Link href={teamUpgradePath(undefined, "team")}>Upgrade to Team</Link>
                        </Button>
                    )}
                    {usage.plan === "PERSONAL" && (
                        <Button asChild variant="outline" size="sm" className="rounded-full">
                            <Link href="/pricing">View plans</Link>
                        </Button>
                    )}
                    <Button asChild variant="ghost" size="sm" className="rounded-full">
                        <Link href="/settings/billing">Billing details</Link>
                    </Button>
                    {usage.hasBillingPortal && (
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
                    )}
                </div>
            </div>

            <ExtraSeatsControl usage={usage} onRefresh={refresh} />

            {error && (
                <p role="alert" className="text-xs text-destructive">
                    {error}
                </p>
            )}
        </div>
    )
}
