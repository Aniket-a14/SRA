"use client"

import { Suspense, useEffect } from "react"
import { useParams, useSearchParams } from "next/navigation"
import { describeCheckoutReturn } from "@/lib/team-checkout"
import { orgCheckoutReturnTarget } from "@/lib/org-billing"

function CheckoutDoneContent() {
    const params = useParams<{ slug: string }>()
    const searchParams = useSearchParams()
    const status = describeCheckoutReturn(new URLSearchParams(`billing=organization&status=${encodeURIComponent(searchParams.get("status") ?? "")}`))

    useEffect(() => {
        window.location.replace(orgCheckoutReturnTarget(params.slug, new URLSearchParams(searchParams.toString())))
    }, [params.slug, searchParams])

    return <main className="mx-auto max-w-xl px-6 py-20"><h1 className="text-2xl font-semibold">Organization checkout</h1><p className="mt-3 text-muted-foreground">{status?.text ?? "Your Organization payment is being confirmed."}</p></main>
}

export function OrganizationCheckoutDone() {
    return <Suspense fallback={<main className="mx-auto max-w-xl px-6 py-20"><h1 className="text-2xl font-semibold">Organization checkout</h1></main>}><CheckoutDoneContent /></Suspense>
}
