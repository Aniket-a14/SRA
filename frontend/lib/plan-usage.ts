"use client"

import { useCallback, useEffect, useState } from "react"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"

/**
 * The caller's plan and daily allowance, as reported by `GET /settings/plan`.
 * `limit`, `used`, `remaining` and `resetsAt` are null for plans with no daily limit.
 */
export interface TeamSeatsUsage {
    used: number
    limit: number
    extraSeats: number
    viewersUsed: number
    viewersLimit: number
}

export interface PlanUsage {
    plan: "PERSONAL" | "PRO" | "TEAM" | "ORGANIZATION"
    unlimited: boolean
    limit: number | null
    used: number | null
    remaining: number | null
    resetsAt: string | null
    /** Set while the person's unlimited access comes from an organization trial. */
    trialEndsAt?: string | null
    /** True when the account has a paid subscription managed through the Dodo customer portal. */
    hasBillingPortal?: boolean
    /** Last paid instant of an individual Pro or Team plan. Null for Personal, organizations and ops grants. */
    periodEnd?: string | null
    /** Seat and viewer usage for Team plan accounts. */
    teamSeats?: TeamSeatsUsage | null
}

export const PLAN_LABELS: Record<PlanUsage["plan"], string> = {
    PERSONAL: "Personal",
    PRO: "Pro",
    TEAM: "Team",
    ORGANIZATION: "Organization",
}

/** "in 40 minutes" / "in about 5 hours". Never reads as zero. */
export function describeNextSlot(resetsAt: string | null, now: number = Date.now()): string {
    if (!resetsAt) return "later today"
    const ms = new Date(resetsAt).getTime() - now
    if (!Number.isFinite(ms) || ms <= 60_000) return "in a few minutes"
    const minutes = Math.ceil(ms / 60_000)
    if (minutes <= 60) return `in ${minutes} minute${minutes === 1 ? "" : "s"}`
    const hours = Math.ceil(minutes / 60)
    return `in about ${hours} hour${hours === 1 ? "" : "s"}`
}

/** "3 days left" / "less than a day left". */
export function describeTrialLeft(trialEndsAt: string, now: number = Date.now()): string | null {
    const ms = new Date(trialEndsAt).getTime() - now
    if (!Number.isFinite(ms) || ms <= 0) return null
    const days = Math.ceil(ms / 86_400_000)
    return ms < 86_400_000 ? "less than a day left" : `${days} day${days === 1 ? "" : "s"} left`
}

/**
 * One line for an organization's billing card. A trial that has ended says what to do; a paid or
 * manually activated organization says nothing.
 */
export function describeOrgTrial(
    billing: { status?: string | null; trialEndsAt?: string | null } | null | undefined,
    now: number = Date.now()
): string | null {
    if (!billing || (billing.status && billing.status !== "TRIALING") || !billing.trialEndsAt) return null
    const left = describeTrialLeft(billing.trialEndsAt, now)
    return left
        ? `Free trial: ${left}. After that an owner needs to activate a plan to start new analyses.`
        : "Free trial ended. An owner needs to activate a plan to start new analyses. Everything already written stays available."
}

export type PlanNotice =
    | { kind: "none" }
    | { kind: "trial"; text: string }
    | { kind: "remaining"; text: string }
    | { kind: "exhausted"; text: string }

/**
 * What to tell the person, phrased for the plan they are on. Plans with no daily limit say
 * nothing: there is no number worth showing.
 */
export function describePlanUsage(usage: PlanUsage | null | undefined, now: number = Date.now()): PlanNotice {
    if (usage?.unlimited && usage.trialEndsAt) {
        const left = describeTrialLeft(usage.trialEndsAt, now)
        return left
            ? { kind: "trial", text: `Your organization's free trial: ${left}. Unlimited analyses until then.` }
            : { kind: "none" }
    }
    if (!usage || usage.unlimited || usage.limit === null || usage.remaining === null) return { kind: "none" }
    if (usage.remaining <= 0) {
        return {
            kind: "exhausted",
            text: `You have used your ${usage.limit} analyses for today on the Personal plan. Your next one is available ${describeNextSlot(usage.resetsAt, now)}.`,
        }
    }
    return {
        kind: "remaining",
        text: `${usage.remaining} of ${usage.limit} analyses left today on the Personal plan.`,
    }
}

/** Fetch the plan for the signed-in user. `refresh` re-reads after a run is started. */
export function usePlanUsage(enabled: boolean = true) {
    const { token } = useAuth()
    const authFetch = useAuthFetch()
    const [usage, setUsage] = useState<PlanUsage | null>(null)
    const [loading, setLoading] = useState<boolean>(false)

    const refresh = useCallback(async () => {
        if (!token || !enabled) return
        setLoading(true)
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/plan`, {
                headers: { Authorization: `Bearer ${token}` },
            })
            if (!res.ok) return
            const json = await res.json()
            setUsage((json.data || json) as PlanUsage)
        } catch {
            // Advisory only. Without it the page shows no notice, and the server still
            // enforces the limit when a run is started.
        } finally {
            setLoading(false)
        }
    }, [token, enabled, authFetch])

    useEffect(() => {
        if (!enabled) return
        void Promise.resolve().then(refresh)
    }, [enabled, refresh])

    return { usage, loading, refresh }
}

/**
 * Document suites (URS, FRS and design documents written together and linked) are on Pro, Team
 * and Organization. True only when the plan is known and is Personal, and the suite is for
 * the person's own workspace: inside an organization or a shared team the server decides by that
 * workspace's plan, so the page does not guess.
 */
export function suiteNeedsUpgrade(
    usage: PlanUsage | null | undefined,
    scope: { organizationId?: string | null; teamId?: string | null } = {}
): boolean {
    if (!usage || scope.organizationId || scope.teamId) return false
    return !usage.unlimited
}
