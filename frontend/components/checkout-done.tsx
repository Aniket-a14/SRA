"use client"

import { Suspense, useEffect } from "react"
import { useSearchParams } from "next/navigation"
import { checkoutReturnTarget } from "@/lib/team-checkout"

// Dodo's return_url. It only forwards to Settings, which shows the payment note above the plan.
// A full page load (not router.replace) so Settings reads the new query string on first render,
// and replace() so Back from Settings does not land here again.
function CheckoutDone({ plan }: { plan?: string }) {
    const searchParams = useSearchParams()
    useEffect(() => {
        window.location.replace(checkoutReturnTarget(new URLSearchParams(searchParams.toString()), plan))
    }, [searchParams, plan])
    return null
}

export function CheckoutDoneRedirect({ plan }: { plan?: string }) {
    return (
        <Suspense fallback={null}>
            <CheckoutDone plan={plan} />
        </Suspense>
    )
}
