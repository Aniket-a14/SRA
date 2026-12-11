"use client"

import { useEffect, useMemo, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { handleResponse } from "@/lib/api-response"
import { ApprovedCard, AskCard, CancelledCard, CheckingCard, InvalidCard } from "@/components/cli/cli-authorize-card"
import { authorizeBody, callbackUrl, parseAuthorizeRequest } from "@/lib/cli-authorize"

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

    if (!parsed.ok) return <InvalidCard reason={parsed.reason} />
    const request = parsed.request

    if (isLoading || !token) return <CheckingCard />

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

    if (phase === "sent") return <ApprovedCard />
    if (phase === "cancelled") return <CancelledCard />

    return (
        <AskCard
            request={request}
            email={user?.email}
            working={phase === "working"}
            error={phase === "error" ? message : ""}
            onApprove={approve}
            onCancel={cancel}
            onSignOut={() => void logout()}
        />
    )
}
