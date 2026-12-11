"use client"

import { useState, type ReactNode } from "react"
import Link from "next/link"
import { ArrowRight, Check, ExternalLink, FileText, LifeBuoy, ReceiptText, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Skeleton } from "@/components/ui/skeleton"
import { ExtraSeatsControl } from "@/components/billing/extra-seats-control"
import { useAuthFetch } from "@/lib/hooks"
import { describeNextSlot, type PlanUsage } from "@/lib/plan-usage"
import {
    currentTier,
    describePaidThrough,
    describePlanPrice,
    describePlanStatus,
    nextTier,
    usageMeters,
    type PlanStatus,
} from "@/lib/billing-summary"
import { openBillingPortal, requestBillingPortal, teamUpgradePath } from "@/lib/team-checkout"
import { resolveTierAction } from "@/content/pricing"
import { SUPPORT_EMAIL } from "@/lib/contact"

const STATUS_STYLES: Record<PlanStatus["kind"], string> = {
    free: "border-foreground/15 text-muted-foreground",
    active: "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
    trial: "border-sky-500/40 text-sky-600 dark:text-sky-400",
    overdue: "border-amber-500/50 text-amber-600 dark:text-amber-400",
}

function Eyebrow({ children }: { children: ReactNode }) {
    return <p className="text-xs font-mono uppercase tracking-wide text-muted-foreground">{children}</p>
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="min-w-0 space-y-1">
            <dt className="text-xs font-mono uppercase tracking-wide text-muted-foreground">{label}</dt>
            <dd className="text-sm font-medium">{children}</dd>
        </div>
    )
}

/** The billing page body: plan, what is used, what to do next, and where invoices live. */
export function BillingOverview({
    usage,
    onRefresh,
    now: nowOverride,
}: {
    usage: PlanUsage | null
    onRefresh?: () => Promise<void> | void
    now?: number
}) {
    const authFetch = useAuthFetch()
    const [loadedAt] = useState(() => Date.now())
    const now = nowOverride ?? loadedAt
    const [opening, setOpening] = useState(false)
    const [portalError, setPortalError] = useState<string | null>(null)

    if (!usage) {
        return (
            <div className="space-y-6" aria-busy="true" aria-label="Loading billing">
                <Skeleton className="h-56 w-full rounded-2xl" />
                <Skeleton className="h-40 w-full rounded-2xl" />
            </div>
        )
    }

    const tier = currentTier(usage)
    const status = describePlanStatus(usage, now)
    // A plan whose paid period has ended needs a renewal, not a sales pitch for the next one.
    const overdue = status.kind === "overdue"
    const next = overdue ? null : nextTier(usage)
    const price = describePlanPrice(tier)
    const paidThrough = describePaidThrough(usage, now)
    const meters = usageMeters(usage)
    const fromOrganization = usage.plan === "ORGANIZATION"

    const handleManageBilling = async () => {
        setOpening(true)
        setPortalError(null)
        const result = await requestBillingPortal(authFetch)
        if (result.kind === "redirect") {
            openBillingPortal(result.url)
            return
        }
        setOpening(false)
        setPortalError(result.kind === "signin" ? "Please sign in again to manage billing." : result.message)
    }

    return (
        <div className="grid gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
                <section aria-labelledby="billing-plan" className="rounded-2xl border border-foreground/10 p-6 sm:p-8 space-y-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="space-y-2">
                            <Eyebrow>Current plan</Eyebrow>
                            <div className="flex flex-wrap items-center gap-3">
                                <h2 id="billing-plan" className="text-3xl font-display tracking-tight sm:text-4xl">
                                    {tier.name}
                                </h2>
                                <span
                                    data-testid="plan-status"
                                    className={`rounded-full border px-2.5 py-0.5 text-xs font-mono ${STATUS_STYLES[status.kind]}`}
                                >
                                    {status.label}
                                </span>
                            </div>
                            <p className="max-w-md text-sm text-muted-foreground">{tier.tagline}</p>
                        </div>
                        <div className="text-left sm:text-right">
                            <p className="text-3xl font-display tracking-tight">{price.amount}</p>
                            <p className="text-xs text-muted-foreground">{price.note}</p>
                        </div>
                    </div>

                    <dl className="grid gap-5 border-t border-foreground/10 pt-5 sm:grid-cols-3">
                        <Fact label="Analyses">
                            {usage.unlimited ? "Unlimited" : usage.limit !== null ? `${usage.limit} a day` : "Limited"}
                        </Fact>
                        {paidThrough && <Fact label={paidThrough.label}>{paidThrough.value}</Fact>}
                        {fromOrganization && <Fact label="Billed by">Your organization</Fact>}
                        {usage.plan === "PERSONAL" && !usage.hasBillingPortal && <Fact label="Billing">No card on file</Fact>}
                    </dl>

                    {meters.length > 0 && (
                        <div className="space-y-4 border-t border-foreground/10 pt-5">
                            {meters.map((meter) => (
                                <div key={meter.id} className="space-y-2">
                                    <div className="flex items-baseline justify-between gap-3">
                                        <Eyebrow>{meter.label}</Eyebrow>
                                        <span className="text-xs text-muted-foreground">{meter.caption}</span>
                                    </div>
                                    <Progress value={meter.percent} aria-label={meter.label} className="h-1.5" />
                                </div>
                            ))}
                            {usage.plan === "PERSONAL" && usage.remaining === 0 && (
                                <p role="status" className="text-xs text-muted-foreground">
                                    Your next analysis is available {describeNextSlot(usage.resetsAt, now)}.
                                </p>
                            )}
                        </div>
                    )}

                    {overdue && (
                        <p role="status" className="border-t border-foreground/10 pt-5 text-sm text-amber-700 dark:text-amber-400">
                            Your paid period ended{paidThrough ? ` on ${paidThrough.value}` : ""}. Renew or update your card in the billing
                            portal to keep {tier.name}.
                        </p>
                    )}

                    {fromOrganization && (
                        <p className="border-t border-foreground/10 pt-5 text-sm text-muted-foreground">
                            Your plan, seats and invoices are managed by your organization. An owner can change them in the
                            organization&apos;s settings, under Billing.
                        </p>
                    )}

                    <ExtraSeatsControl usage={usage} onRefresh={onRefresh} />
                </section>

                {next && (
                    <section aria-labelledby="billing-next" className="rounded-2xl border border-foreground/10 p-6 sm:p-8 space-y-5">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="space-y-1">
                                <Eyebrow>Next step up</Eyebrow>
                                <h2 id="billing-next" className="flex items-center gap-2 text-xl font-display tracking-tight">
                                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                                    {next.name}
                                </h2>
                                <p className="max-w-md text-sm text-muted-foreground">{next.tagline}</p>
                            </div>
                            <div className="text-left sm:text-right">
                                <p className="text-xl font-display tracking-tight">{next.customPriceLabel ?? `$${next.monthlyPrice}`}</p>
                                <p className="text-xs text-muted-foreground">{next.customPriceLabel ? next.priceNote : "a month"}</p>
                            </div>
                        </div>
                        <ul className="grid gap-2 sm:grid-cols-2">
                            {next.highlights.slice(0, 4).map((line) => (
                                <li key={line} className="flex items-start gap-2 text-sm">
                                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                                    <span>{line}</span>
                                </li>
                            ))}
                        </ul>
                        <div className="flex flex-wrap items-center gap-3">
                            <Button asChild size="sm" className="rounded-full">
                                <Link
                                    href={
                                        next.upgradePlan
                                            ? usage.plan === "PRO"
                                                ? teamUpgradePath(undefined, "team")
                                                : resolveTierAction(next, "annual").href
                                            : next.fallbackHref
                                    }
                                >
                                    {next.ctaLabel}
                                    <ArrowRight className="ml-2 h-3.5 w-3.5" aria-hidden="true" />
                                </Link>
                            </Button>
                            <Link href="/pricing" className="text-xs text-muted-foreground underline underline-offset-2">
                                Compare every plan
                            </Link>
                        </div>
                    </section>
                )}
            </div>

            <aside className="space-y-6">
                <section aria-labelledby="billing-manage" className="rounded-2xl border border-foreground/10 p-6 space-y-4">
                    <div className="space-y-1">
                        <h2 id="billing-manage" className="flex items-center gap-2 font-medium">
                            <ReceiptText className="h-4 w-4" aria-hidden="true" />
                            Invoices and payment
                        </h2>
                        <p className="text-sm text-muted-foreground">
                            {usage.hasBillingPortal
                                ? "Download invoices, change your card, switch between monthly and yearly, or cancel in the secure billing portal."
                                : "Invoices and card details appear here once you have a paid plan."}
                        </p>
                    </div>
                    {usage.hasBillingPortal && (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="w-full rounded-full"
                            onClick={handleManageBilling}
                            disabled={opening}
                        >
                            {opening ? "Opening..." : "Manage billing"}
                            <ExternalLink className="ml-2 h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                    )}
                    {portalError && (
                        <p role="alert" className="text-xs text-destructive">
                            {portalError}
                        </p>
                    )}
                </section>

                {usage.hasBillingPortal && (
                    <section aria-labelledby="billing-terms" className="rounded-2xl border border-foreground/10 p-6 space-y-3">
                        <h2 id="billing-terms" className="flex items-center gap-2 font-medium">
                            <FileText className="h-4 w-4" aria-hidden="true" />
                            Refunds and terms
                        </h2>
                        <p className="text-sm text-muted-foreground">
                            Paid plans can be refunded within 14 days of the first payment. Cancelling keeps your plan until the end of the
                            period you paid for.
                        </p>
                        <Link href="/terms" className="text-xs underline underline-offset-2">
                            Read the terms
                        </Link>
                    </section>
                )}

                <section aria-labelledby="billing-help" className="rounded-2xl border border-foreground/10 p-6 space-y-3">
                    <h2 id="billing-help" className="flex items-center gap-2 font-medium">
                        <LifeBuoy className="h-4 w-4" aria-hidden="true" />
                        Question about a charge?
                    </h2>
                    <p className="text-sm text-muted-foreground">Write to us and a person will answer.</p>
                    <a href={`mailto:${SUPPORT_EMAIL}`} className="text-xs underline underline-offset-2">
                        {SUPPORT_EMAIL}
                    </a>
                </section>
            </aside>
        </div>
    )
}
