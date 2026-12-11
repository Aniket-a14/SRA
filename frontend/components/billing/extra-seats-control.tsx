"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { useAuthFetch } from "@/lib/hooks"
import type { PlanUsage } from "@/lib/plan-usage"
import {
    MAX_EXTRA_SEATS,
    clampExtraSeats,
    describeImmediateCharge,
    openBillingPortal,
    requestTeamSeatsChange,
    requestTeamSeatsPreview,
    type TeamSeatsPreviewResult,
} from "@/lib/team-checkout"

type SeatPreview = Extract<TeamSeatsPreviewResult, { kind: "preview" }>

/** What the confirm panel says is due now. Never a guessed number: Dodo's preview or nothing. */
export function describeSeatCharge(preview: SeatPreview): string {
    const charge = preview.immediateCharge
    if (!charge) return "Any difference for the rest of this billing period is settled when you confirm."
    return describeImmediateCharge(charge)
}

/**
 * Extra Team seats: pick a number, see what Dodo says it costs today (charges nothing), then
 * confirm. Used on the settings plan card and the billing page.
 */
export function ExtraSeatsControl({
    usage,
    onRefresh,
}: {
    usage: PlanUsage
    onRefresh?: () => Promise<void> | void
}) {
    const authFetch = useAuthFetch()
    const [savingSeats, setSavingSeats] = useState(false)
    const [seatPreview, setSeatPreview] = useState<SeatPreview | null>(null)
    const [draftExtraSeats, setDraftExtraSeats] = useState<number | null>(null)
    const [seatStatus, setSeatStatus] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    if (usage.plan !== "TEAM" || !usage.hasBillingPortal) return null

    const currentExtraSeats = usage.teamSeats?.extraSeats ?? 0
    const extraSeatsInput = draftExtraSeats ?? currentExtraSeats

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
            await onRefresh?.()
            return
        }
        if (result.kind === "signin") {
            setError("Please sign in again to update extra seats.")
            return
        }
        setError(result.message)
    }

    return (
        <>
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
        </>
    )
}
