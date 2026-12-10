"use client"

import { Suspense, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { PAGE_CONTAINER, PAGE_TITLE } from "@/lib/page-style"
import { openCheckout, parseBillingCycle, requestTeamCheckout, teamUpgradePath } from "@/lib/team-checkout"

type View =
    | { state: "working" }
    | { state: "already-team" }
    | { state: "error"; message: string }

function UpgradeToTeam() {
    const router = useRouter()
    const searchParams = useSearchParams()
    const cycle = parseBillingCycle(searchParams.get("cycle"))
    const { token, isLoading } = useAuth()
    const authFetch = useAuthFetch()
    const [view, setView] = useState<View>({ state: "working" })
    const [attempt, setAttempt] = useState(0)
    // One checkout session per attempt, even when React runs the effect twice.
    const startedFor = useRef<number | null>(null)

    useEffect(() => {
        if (isLoading) return
        const signIn = () => router.replace(`/auth/login?next=${encodeURIComponent(teamUpgradePath(cycle))}`)
        if (!token) {
            signIn()
            return
        }
        if (startedFor.current === attempt) return
        startedFor.current = attempt
        setView({ state: "working" })

        requestTeamCheckout(authFetch, cycle).then((result) => {
            if (result.kind === "redirect") openCheckout(result.url)
            else if (result.kind === "signin") signIn()
            else if (result.kind === "already-team") setView({ state: "already-team" })
            else setView({ state: "error", message: result.message })
        })
    }, [isLoading, token, cycle, attempt, authFetch, router])

    return (
        <div className={PAGE_CONTAINER}>
            <h1 className={`${PAGE_TITLE} mb-6`}>Upgrade to Team</h1>
            <div className="max-w-xl space-y-4 text-sm">
                {view.state === "working" && (
                    <p className="flex items-center gap-2 text-muted-foreground" role="status">
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                        Opening secure checkout for Team, billed {cycle === "annual" ? "annually" : "monthly"}…
                    </p>
                )}
                {view.state === "already-team" && (
                    <>
                        <p>You are already on the Team plan, so there is nothing to buy.</p>
                        <Button asChild variant="outline" className="rounded-full">
                            <Link href="/settings">See your plan in Settings</Link>
                        </Button>
                    </>
                )}
                {view.state === "error" && (
                    <>
                        <p role="alert">{view.message}</p>
                        <div className="flex gap-3">
                            <Button className="rounded-full" onClick={() => setAttempt((n) => n + 1)}>
                                Try again
                            </Button>
                            <Button asChild variant="outline" className="rounded-full">
                                <Link href="/pricing">Back to pricing</Link>
                            </Button>
                        </div>
                    </>
                )}
            </div>
        </div>
    )
}

export default function UpgradePage() {
    return (
        <Suspense fallback={null}>
            <UpgradeToTeam />
        </Suspense>
    )
}
