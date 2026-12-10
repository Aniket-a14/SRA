"use client"

import { useState } from "react"
import Link from "next/link"
import { CreditCard, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAuthFetch } from "@/lib/hooks"
import { PLAN_LABELS, usePlanUsage, type PlanUsage } from "@/lib/plan-usage"
import {
    MAX_EXTRA_SEATS,
    clampExtraSeats,
    formatChargeAmount,
    openBillingPortal,
    requestBillingPortal,
    requestTeamSeatsChange,
    requestTeamSeatsPreview,
    teamUpgradePath,
    type TeamSeatsPreviewResult,
} from "@/lib/team-checkout"

type SeatPreview = Extract<TeamSeatsPreviewResult, { kind: "preview" }>

/** What the confirm panel says is due now. Never a guessed number: Dodo's preview or nothing. */
export function describeSeatCharge(preview: SeatPreview): string {
    const charge = preview.immediateCharge
    if (!charge) return "Any difference for the rest of this billing period is settled when you confirm."
    if (charge.amount <= 0) return "Nothing is due today."
    return `Due today: ${formatChargeAmount(charge.amount, charge.currency)}`
}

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
    const [savingSeats, setSavingSeats] = useState(false)
    const [seatPreview, setSeatPreview] = useState<SeatPreview | null>(null)
    const [draftExtraSeats, setDraftExtraSeats] = useState<number | null>(null)
    const [seatStatus, setSeatStatus] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    if (!usage) return null

    const planName = PLAN_LABELS[usage.plan] || usage.plan
    const currentExtraSeats = usage.teamSeats?.extraSeats ?? 0
    const extraSeatsInput = draftExtraSeats ?? currentExtraSeats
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

    // Step 1: ask Dodo what the change costs today. Charges nothing.
    const handleReviewSeats = async () => {
        setSavingSeats(true)
        setError(null)
        setSeatStatus(null)
        setSeatPreview(null)
        const result = await requestTeamSeatsPreview(authFetch, extraSeatsInput)
        setSavingSeats(false)
        if (result.kind === "preview") {
            setSeatPreview(result)
            return
        }
        if (result.kind === "signin") {
            setError("Please sign in again to update extra seats.")
            return
        }
        setError(result.message)
    }

    // Step 2: only after Confirm. This charges at once.
    const handleConfirmSeats = async () => {
        if (!seatPreview) return
        setSavingSeats(true)
        setError(null)
        setSeatStatus(null)
        const result = await requestTeamSeatsChange(authFetch, seatPreview.extraSeats)
        setSeatPreview(null)
        if (result.kind === "redirect") {
            openBillingPortal(result.url)
            return
        }
        setSavingSeats(false)
        if (result.kind === "pending") {
            setDraftExtraSeats(null)
            setSeatStatus(`Seat change to ${result.limit} seats requested. Your limit updates as soon as payment is confirmed.`)
            await refresh?.()
            return
        }
        if (result.kind === "signin") {
            setError("Please sign in again to update extra seats.")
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

            {usage.plan === "TEAM" && usage.hasBillingPortal && (
                <div className="border-t border-foreground/10 pt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="text-xs text-muted-foreground">
                        Extra seats ($10/month or $8/month billed annually each)
                    </div>
                    <div className="flex items-center gap-2">
                        <label htmlFor="settings-extra-seats" className="text-xs font-mono">
                            Extra seats
                        </label>
                        <input
                            id="settings-extra-seats"
                            aria-label="Extra seats"
                            type="number"
                            min={0}
                            max={MAX_EXTRA_SEATS}
                            value={extraSeatsInput}
                            onChange={(e) => {
                                setDraftExtraSeats(clampExtraSeats(e.target.value))
                                setSeatPreview(null)
                                setSeatStatus(null)
                                setError(null)
                            }}
                            disabled={savingSeats || seatPreview !== null}
                            className="w-20 border border-foreground/20 bg-background px-2 py-1 text-right text-sm font-mono"
                        />
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="rounded-full"
                            onClick={handleReviewSeats}
                            disabled={savingSeats || seatPreview !== null || extraSeatsInput === currentExtraSeats}
                        >
                            {savingSeats && !seatPreview ? "Checking..." : "Update seats"}
                        </Button>
                    </div>
                </div>
            )}

            {seatPreview && (
                <div className="border border-foreground/15 bg-foreground/[0.02] p-4 space-y-3" aria-label="Confirm seat change">
                    <p className="text-sm font-medium">{describeSeatCharge(seatPreview)}</p>
                    <p className="text-xs text-muted-foreground">
                        {seatPreview.seatLimit} seats total ({seatPreview.extraSeats} extra). Your renewal date stays the same.
                    </p>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="rounded-full"
                            disabled={savingSeats}
                            onClick={() => setSeatPreview(null)}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            className="rounded-full"
                            disabled={savingSeats}
                            onClick={handleConfirmSeats}
                        >
                            {savingSeats ? "Saving..." : "Confirm"}
                        </Button>
                    </div>
                </div>
            )}

            {seatStatus && (
                <p role="status" className="text-xs text-foreground">
                    {seatStatus}
                </p>
            )}

            {error && (
                <p role="alert" className="text-xs text-destructive">
                    {error}
                </p>
            )}
        </div>
    )
}
