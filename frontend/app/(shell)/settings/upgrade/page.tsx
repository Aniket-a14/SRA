"use client"

import { Suspense, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { PricingBillingCycle } from "@/content/pricing"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style"
import { usePlanUsage } from "@/lib/plan-usage"
import {
    MAX_EXTRA_SEATS,
    TEAM_BASE_SEATS,
    clampExtraSeats,
    formatChargeAmount,
    openCheckout,
    parseBillingCycle,
    parsePlanTier,
    requestProToTeamPreview,
    requestProToTeamUpgrade,
    requestTeamCheckout,
    teamUpgradePath,
    type ProToTeamPreviewResult,
    type UpgradePlanTier,
} from "@/lib/team-checkout"

type UpgradePreviewData = Extract<ProToTeamPreviewResult, { kind: "preview" }>

export function UpgradeWorkspace() {
    const router = useRouter()
    const searchParams = useSearchParams()
    const searchKey = searchParams.toString()
    const defaultPlan = parsePlanTier(searchParams.get("plan"))
    const defaultCycle = parseBillingCycle(searchParams.get("cycle"))
    const defaultSeats = defaultPlan === "team" ? clampExtraSeats(searchParams.get("seats")) : 0

    const [overrides, setOverrides] = useState<{
        forKey: string
        plan?: UpgradePlanTier
        cycle?: PricingBillingCycle
        extraSeats?: number
    }>({ forKey: searchKey })

    const activeOverrides = overrides.forKey === searchKey ? overrides : { forKey: searchKey }
    const plan = activeOverrides.plan ?? defaultPlan
    const cycle = activeOverrides.cycle ?? defaultCycle
    const extraSeats = activeOverrides.extraSeats ?? defaultSeats

    const [submitting, setSubmitting] = useState(false)
    const [previewing, setPreviewing] = useState(false)
    // A price belongs to the address it was shown for: if the URL's plan or seats change (a typed
    // URL, Back or Forward), the old price is no longer shown and cannot be confirmed.
    const [previewState, setPreviewState] = useState<{ forKey: string; data: UpgradePreviewData } | null>(null)
    const preview = previewState && previewState.forKey === searchKey ? previewState.data : null
    const setPreview = (data: UpgradePreviewData | null) => setPreviewState(data ? { forKey: searchKey, data } : null)
    // Bumped on every choice change, so a preview that was asked for before the change is dropped
    // when it arrives instead of showing a price for a choice the buyer no longer has.
    const previewRequest = useRef(0)
    // While a price is loading or shown, the choices it priced cannot change: Confirm must charge
    // exactly what the buyer saw.
    const choicesLocked = previewing || submitting || preview !== null

    const changeChoice = (next: { plan?: UpgradePlanTier; cycle?: PricingBillingCycle; extraSeats?: number }) => {
        if (choicesLocked) return
        previewRequest.current += 1
        setPreview(null)
        setOverrides({ ...activeOverrides, forKey: searchKey, ...next })
    }
    const setPlan = (nextPlan: UpgradePlanTier) => changeChoice({ plan: nextPlan })
    const setCycle = (nextCycle: PricingBillingCycle) => changeChoice({ cycle: nextCycle })
    const setExtraSeats = (nextSeats: number) => changeChoice({ extraSeats: nextSeats })
    const [alreadyTeamMessage, setAlreadyTeamMessage] = useState<string | null>(null)
    const [errorMessage, setErrorMessage] = useState<string | null>(null)

    const { token, isLoading } = useAuth()
    const authFetch = useAuthFetch()
    const { usage, loading: usageLoading } = usePlanUsage(Boolean(token) && !isLoading)

    const isTeamUser = usage?.plan === "TEAM"
    const isProUser = usage?.plan === "PRO"
    const proToTeamEligible = isProUser && plan === "team"

    useEffect(() => {
        if (isLoading) return
        if (!token) {
            const target = isProUser && plan === "team"
                ? teamUpgradePath(undefined, "team")
                : teamUpgradePath(cycle, plan)
            router.replace(`/auth/login?next=${encodeURIComponent(target)}`)
        }
    }, [isLoading, token, cycle, plan, router, isProUser])

    const totalSeats = TEAM_BASE_SEATS + extraSeats
    const monthlyBase = plan === "pro" ? (cycle === "annual" ? 10 : 12) : (cycle === "annual" ? 39 : 49)
    const extraSeatPrice = cycle === "annual" ? 8 : 10
    const estimatedMonthly = plan === "team" ? monthlyBase + extraSeats * extraSeatPrice : monthlyBase

    async function handlePreviewUpgrade() {
        const signIn = () => router.replace(`/auth/login?next=${encodeURIComponent(teamUpgradePath(undefined, "team"))}`)
        setPreviewing(true)
        setErrorMessage(null)
        setAlreadyTeamMessage(null)

        const requestId = ++previewRequest.current
        const result = await requestProToTeamPreview(authFetch, { extraSeats })
        setPreviewing(false)
        if (requestId !== previewRequest.current) return
        if (result.kind === "preview") {
            if (result.extraSeats !== extraSeats) {
                setErrorMessage("The price we got back does not match your choice. Please review it again.")
                return
            }
            setPreview(result)
        } else if (result.kind === "signin") {
            signIn()
        } else if (result.kind === "already-team") {
            setAlreadyTeamMessage(result.message || "You are already on this plan, so there is nothing to buy.")
        } else {
            setErrorMessage(result.message)
        }
    }

    async function handleContinue() {
        const signIn = () => router.replace(`/auth/login?next=${encodeURIComponent(teamUpgradePath(cycle, plan))}`)
        setSubmitting(true)
        setErrorMessage(null)
        setAlreadyTeamMessage(null)

        if (proToTeamEligible && usage?.hasBillingPortal) {
            // Charges at once, so only ever the seat count of the price the buyer confirmed.
            if (!preview) {
                setSubmitting(false)
                return
            }
            const result = await requestProToTeamUpgrade(authFetch, { extraSeats: preview.extraSeats })
            setSubmitting(false)
            if (result.kind === "redirect") {
                openCheckout(result.url)
            } else if (result.kind === "upgraded") {
                router.replace("/settings?billing=team&status=active")
            } else if (result.kind === "signin") {
                signIn()
            } else if (result.kind === "already-team") {
                setAlreadyTeamMessage(result.message || "You are already on this plan, so there is nothing to buy.")
            } else {
                setErrorMessage(result.message)
            }
            return
        }

        const result = await requestTeamCheckout(authFetch, {
            plan,
            cycle,
            extraSeats: plan === "team" ? extraSeats : 0,
        })
        setSubmitting(false)
        if (result.kind === "redirect") {
            openCheckout(result.url)
        } else if (result.kind === "signin") {
            signIn()
        } else if (result.kind === "already-team") {
            setAlreadyTeamMessage(result.message || "You are already on this plan, so there is nothing to buy.")
        } else {
            setErrorMessage(result.message)
        }
    }

    if (isLoading || !token || (usageLoading && !usage)) {
        return (
            <div className={PAGE_CONTAINER}>
                <h1 className={`${PAGE_TITLE} mb-6`}>Upgrade your plan</h1>
                <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    Loading plan options...
                </p>
            </div>
        )
    }

    return (
        <div className={PAGE_CONTAINER}>
            <h1 className={`${PAGE_TITLE} mb-6`}>
                {plan === "pro" ? "Upgrade to Pro" : "Upgrade to Team"}
            </h1>

            <div className="max-w-xl space-y-6 text-sm">
                {(isTeamUser || alreadyTeamMessage) ? (
                    <div className="space-y-4 border border-foreground/15 p-5">
                        <p>
                            {alreadyTeamMessage || (plan === "pro"
                                ? "You are on the Team plan. To cancel or change your subscription, use Manage billing in Settings."
                                : "You are already on the Team plan, so there is nothing to buy.")}
                        </p>
                        <Button asChild variant="outline" className="rounded-full">
                            <Link href="/settings">See your plan in Settings</Link>
                        </Button>
                    </div>
                ) : (isProUser && plan === "pro") ? (
                    <div className="space-y-4 border border-foreground/15 p-5">
                        <p>You are already on the Pro plan. Upgrade to Team anytime for shared workspaces.</p>
                        <div className="flex flex-wrap gap-3">
                            <Button
                                className="rounded-full"
                                onClick={() => setPlan("team")}
                            >
                                Switch to Team upgrade
                            </Button>
                            <Button asChild variant="outline" className="rounded-full">
                                <Link href="/settings">See your plan in Settings</Link>
                            </Button>
                        </div>
                    </div>
                ) : (
                    <div className="space-y-5 border border-foreground/15 p-6">
                        <div className="space-y-2">
                            <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                                Plan
                            </p>
                            <div className="grid grid-cols-2 gap-3">
                                <button
                                    type="button"
                                    onClick={() => setPlan("pro")}
                                    disabled={isProUser || choicesLocked}
                                    className={`border p-3 text-left transition-colors ${
                                        plan === "pro"
                                            ? "border-foreground bg-foreground/5"
                                            : "border-foreground/15 hover:border-foreground/30"
                                    } disabled:opacity-50`}
                                >
                                    <div className="font-medium">Pro</div>
                                    <div className="text-xs text-muted-foreground">Solo unlimited</div>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setPlan("team")}
                                    disabled={choicesLocked}
                                    className={`border p-3 text-left transition-colors ${
                                        plan === "team"
                                            ? "border-foreground bg-foreground/5"
                                            : "border-foreground/15 hover:border-foreground/30"
                                    } disabled:opacity-50`}
                                >
                                    <div className="font-medium">Team</div>
                                    <div className="text-xs text-muted-foreground">5 seats + 20 viewers</div>
                                </button>
                            </div>
                        </div>

                        {proToTeamEligible && usage?.hasBillingPortal ? (
                            <div className="space-y-1">
                                <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                                    Billing cycle
                                </p>
                                <p className="text-sm text-muted-foreground">
                                    {preview
                                        ? `${preview.cycle === "annual" ? "Annual" : "Monthly"} (matches your Pro subscription)`
                                        : "Matches your active Pro subscription."}
                                </p>
                            </div>
                        ) : (
                            <div className="space-y-2">
                                <p className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                                    Billing cycle
                                </p>
                                <div className="grid grid-cols-2 gap-3">
                                    <button
                                        type="button"
                                        onClick={() => setCycle("monthly")}
                                        disabled={choicesLocked}
                                        className={`border px-3 py-2 text-left transition-colors ${
                                            cycle === "monthly"
                                                ? "border-foreground bg-foreground/5"
                                                : "border-foreground/15 hover:border-foreground/30"
                                        }`}
                                    >
                                        Monthly
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setCycle("annual")}
                                        disabled={choicesLocked}
                                        className={`border px-3 py-2 text-left transition-colors ${
                                            cycle === "annual"
                                                ? "border-foreground bg-foreground/5"
                                                : "border-foreground/15 hover:border-foreground/30"
                                        }`}
                                    >
                                        Annual (save up to 20%)
                                    </button>
                                </div>
                            </div>
                        )}

                        {plan === "team" && (
                            <div className="space-y-2 border-t border-foreground/10 pt-4">
                                <div className="flex items-center justify-between gap-4">
                                    <div>
                                        <label htmlFor="upgrade-extra-seats" className="font-medium block">
                                            Extra seats
                                        </label>
                                        <p className="text-xs text-muted-foreground">
                                            {proToTeamEligible && usage?.hasBillingPortal
                                                ? "5 base seats included + 20 free viewers. Extra seats cost $10/month each ($8/month billed annually)."
                                                : `5 base seats included + 20 free viewers. Extra seats cost $${extraSeatPrice}/month each${cycle === "annual" ? " (billed annually)" : ""}.`}
                                        </p>
                                    </div>
                                    <input
                                        id="upgrade-extra-seats"
                                        aria-label="Extra seats"
                                        type="number"
                                        min={0}
                                        max={MAX_EXTRA_SEATS}
                                        value={extraSeats}
                                        onChange={(e) => setExtraSeats(clampExtraSeats(e.target.value))}
                                        disabled={choicesLocked}
                                        className="w-20 border border-foreground/20 bg-background px-2.5 py-1.5 text-right font-mono"
                                    />
                                </div>
                                <p className="text-xs font-mono text-muted-foreground">
                                    Total seats: {totalSeats} ({TEAM_BASE_SEATS} included + {extraSeats} extra)
                                </p>
                            </div>
                        )}

                        {proToTeamEligible && usage?.hasBillingPortal ? (
                            preview ? (
                                <div className="border-t border-foreground/10 pt-4 space-y-4">
                                    <div className="border border-foreground/15 bg-foreground/[0.02] p-4 space-y-2">
                                        <div className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                                            Upgrade summary
                                        </div>
                                        {preview.immediateCharge ? (
                                            <div className="text-xl font-display">
                                                Due today: {formatChargeAmount(preview.immediateCharge.amount, preview.immediateCharge.currency)}
                                            </div>
                                        ) : (
                                            <div className="text-base font-medium">
                                                {preview.cycle === "annual"
                                                    ? `$${(39 + preview.extraSeats * 8) * 12}/year`
                                                    : `$${49 + preview.extraSeats * 10}/month`}{" "}
                                                prorated for the rest of your billing period
                                            </div>
                                        )}
                                        <p className="text-xs text-muted-foreground">
                                            Team ({preview.cycle === "annual" ? "annual" : "monthly"}), {preview.seatLimit} seats total. Your renewal date stays the same.
                                        </p>
                                    </div>
                                    <div className="flex flex-wrap items-center justify-end gap-3">
                                        <Button
                                            type="button"
                                            variant="outline"
                                            className="rounded-full"
                                            disabled={submitting}
                                            onClick={() => setPreview(null)}
                                        >
                                            Cancel
                                        </Button>
                                        <Button
                                            type="button"
                                            className="rounded-full"
                                            disabled={submitting}
                                            onClick={handleContinue}
                                        >
                                            {submitting ? (
                                                <>
                                                    <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden />
                                                    Upgrading...
                                                </>
                                            ) : (
                                                "Confirm upgrade"
                                            )}
                                        </Button>
                                    </div>
                                </div>
                            ) : (
                                <div className="border-t border-foreground/10 pt-4 flex items-center justify-between gap-4">
                                    <div>
                                        <div className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                                            Prorated upgrade
                                        </div>
                                        <div className="text-sm text-muted-foreground">
                                            Review the exact prorated charge before confirming.
                                        </div>
                                    </div>
                                    <Button
                                        type="button"
                                        className="rounded-full"
                                        disabled={previewing}
                                        onClick={handlePreviewUpgrade}
                                    >
                                        {previewing ? (
                                            <>
                                                <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden />
                                                Loading preview...
                                            </>
                                        ) : (
                                            "Review upgrade"
                                        )}
                                    </Button>
                                </div>
                            )
                        ) : (
                            <div className="border-t border-foreground/10 pt-4 flex items-center justify-between gap-4">
                                <div>
                                    <div className="font-mono text-xs uppercase tracking-wider text-muted-foreground">
                                        Estimated rate
                                    </div>
                                    <div className="text-xl font-display">
                                        ${estimatedMonthly}/month
                                        {cycle === "annual" && (
                                            <span className="ml-2 text-xs font-mono text-muted-foreground">
                                                (${estimatedMonthly * 12}/year)
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <Button
                                    type="button"
                                    className="rounded-full"
                                    disabled={submitting}
                                    onClick={handleContinue}
                                >
                                    {submitting ? (
                                        <>
                                            <Loader2 className="h-4 w-4 mr-2 animate-spin" aria-hidden />
                                            Processing...
                                        </>
                                    ) : (
                                        "Continue to checkout"
                                    )}
                                </Button>
                            </div>
                        )}

                        {errorMessage && (
                            <p role="alert" className="text-sm text-destructive">
                                {errorMessage}
                            </p>
                        )}
                    </div>
                )}

                <div>
                    <Button asChild variant="outline" className="rounded-full">
                        <Link href="/pricing">Back to pricing</Link>
                    </Button>
                </div>
            </div>
        </div>
    )
}

export default function UpgradePage() {
    return (
        <Suspense fallback={null}>
            <UpgradeWorkspace />
        </Suspense>
    )
}
