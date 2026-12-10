"use client"

import Link from "next/link"
import { Gauge } from "lucide-react"
import { describePlanUsage, usePlanUsage, type PlanUsage } from "@/lib/plan-usage"

/**
 * Shows how many analyses are left today. Plans with no daily limit render nothing.
 * A spent allowance is an alert with the way out (Team) next to it; a partly used one is a
 * quiet line, so it informs without nagging.
 */
export function PlanUsageNotice({ usage: provided }: { usage?: PlanUsage | null }) {
    const fetched = usePlanUsage(provided === undefined)
    const usage = provided === undefined ? fetched.usage : provided
    const notice = describePlanUsage(usage)

    if (notice.kind === "none") return null

    if (notice.kind === "exhausted") {
        return (
            <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 px-3 py-2 text-xs">
                <span>{notice.text}</span>
                <Link href="/pricing" className="font-medium underline underline-offset-2">
                    Upgrade to Team for unlimited analyses
                </Link>
            </div>
        )
    }

    return (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid={notice.kind === "trial" ? "plan-usage-trial" : "plan-usage-remaining"}>
            <Gauge className="h-3.5 w-3.5" aria-hidden="true" />
            {notice.text}
        </p>
    )
}
