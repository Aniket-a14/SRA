"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { AlertCircle, CheckCircle2, Loader2, Terminal } from "lucide-react"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { handleResponse } from "@/lib/api-response"
import { Button } from "@/components/ui/button"
import {
    SCOPE_WORDS,
    authorizeBody,
    callbackUrl,
    expiryDate,
    parseAuthorizeRequest,
} from "@/lib/cli-authorize"

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL

type Phase = "ask" | "working" | "sent" | "cancelled" | "error"

export function CliAuthorizeView() {
    const router = useRouter()
    const params = useSearchParams()
    const { token, user, isLoading, logout } = useAuth()
    const authFetch = useAuthFetch()
    const [phase, setPhase] = useState<Phase>("ask")
    const [message, setMessage] = useState("")

    const parsed = useMemo(() => parseAuthorizeRequest(new URLSearchParams(params.toString())), [params])

    // Not signed in: go through the normal sign-in (Google, GitHub or password) and come back here,
    // with the same query, which the sign-in pages carry as `next`.
    useEffect(() => {
        if (isLoading || token || !parsed.ok) return
        const here = `${window.location.pathname}${window.location.search}`
        try {
            window.sessionStorage.setItem("sra:postAuthNext", here)
        } catch {
            // Sign-in still carries it in `next`.
        }
        router.replace(`/auth/login?next=${encodeURIComponent(here)}`)
    }, [isLoading, token, parsed.ok, router])

    if (!parsed.ok) {
        return (
            <Shell icon={<AlertCircle className="h-5 w-5 text-destructive" />} title="This link is not valid">
                <p className="text-sm text-muted-foreground">
                    {parsed.reason} Run <span className="font-mono">sra auth login --browser</span> again to get a new one.
                </p>
            </Shell>
        )
    }
    const request = parsed.request

    if (isLoading || !token) {
        return (
            <Shell icon={<Loader2 className="h-5 w-5 animate-spin text-primary" />} title="Checking your sign-in">
                <p className="text-sm text-muted-foreground">One moment.</p>
            </Shell>
        )
    }

    const approve = async () => {
        setPhase("working")
        try {
            const res = await authFetch(`${BACKEND_URL}/auth/cli/authorize`, {
                method: "POST",
                body: JSON.stringify(authorizeBody(request)),
            })
            await handleResponse(res)
            const { code } = (await res.json()) as { code: string }
            setPhase("sent")
            window.location.assign(callbackUrl(request, { code }))
        } catch (err) {
            setMessage(err instanceof Error ? err.message : "Could not approve this sign-in.")
            setPhase("error")
        }
    }

    const cancel = () => {
        setPhase("cancelled")
        // Tell the terminal, so it stops waiting. If it already gave up, the page simply cannot load.
        window.location.assign(callbackUrl(request, { error: "access_denied" }))
    }

    if (phase === "sent") {
        return (
            <Shell icon={<CheckCircle2 className="h-5 w-5 text-emerald-500" />} title="Approved">
                <p className="text-sm text-muted-foreground">
                    Return to your terminal. If this page stays open, the command has already finished and you can close it.
                </p>
            </Shell>
        )
    }
    if (phase === "cancelled") {
        return (
            <Shell icon={<AlertCircle className="h-5 w-5 text-muted-foreground" />} title="Not approved">
                <p className="text-sm text-muted-foreground">Nothing was signed in. You can close this page.</p>
            </Shell>
        )
    }

    return (
        <Shell icon={<Terminal className="h-5 w-5 text-primary" />} title="Sign in to the SRA command line?">
            <p className="text-sm text-muted-foreground">
                A command on your computer asked to use your account
                {user?.email ? <> as <span className="font-medium text-foreground">{user.email}</span></> : null}. If you did not just run{" "}
                <span className="font-mono">sra auth login --browser</span>, choose Cancel.
            </p>

            <dl className="text-left text-sm divide-y divide-border rounded-lg border border-border">
                <div className="p-3">
                    <dt className="text-xs uppercase tracking-wide text-muted-foreground">Key name</dt>
                    <dd className="mt-0.5 break-all font-mono text-xs">{request.name}</dd>
                </div>
                <div className="p-3">
                    <dt className="text-xs uppercase tracking-wide text-muted-foreground">It can</dt>
                    <dd className="mt-1 space-y-1.5">
                        {request.scopes.map((scope) => (
                            <p key={scope}>
                                <span className="font-medium">{SCOPE_WORDS[scope].title}.</span>{" "}
                                <span className="text-muted-foreground">{SCOPE_WORDS[scope].detail}</span>
                            </p>
                        ))}
                    </dd>
                </div>
                <div className="p-3">
                    <dt className="text-xs uppercase tracking-wide text-muted-foreground">Valid until</dt>
                    <dd className="mt-0.5">{expiryDate(request.days)}</dd>
                </div>
            </dl>

            {phase === "error" ? (
                <p role="alert" className="text-sm text-destructive">
                    {message}
                </p>
            ) : null}

            <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
                <Button onClick={approve} disabled={phase === "working"} className="rounded-full">
                    {phase === "working" ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                    Approve
                </Button>
                <Button variant="outline" onClick={cancel} disabled={phase === "working"} className="rounded-full">
                    Cancel
                </Button>
            </div>

            <p className="text-xs text-muted-foreground">
                Not you?{" "}
                <button type="button" onClick={() => void logout()} className="underline underline-offset-4">
                    Sign out
                </button>
                . You can revoke this key any time under Settings, API keys.
            </p>
        </Shell>
    )
}

function Shell({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
    return (
        <div className="flex min-h-[70vh] items-center justify-center px-4">
            <div className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted">{icon}</div>
                <h1 className="text-lg font-display">{title}</h1>
                {children}
            </div>
        </div>
    )
}
