"use client"

import { Suspense, useEffect } from "react"
import { useSearchParams } from "next/navigation"
import { checkoutReturnTarget } from "@/lib/team-checkout"

// Dodo's return_url. It only forwards to Settings, which shows the payment note above the plan.
// A full page load (not router.replace) so Settings reads the new query string on first render,
// and replace() so Back from Settings does not land here again.
function CheckoutDone() {
    const searchParams = useSearchParams()
    useEffect(() => {
        window.location.replace(checkoutReturnTarget(new URLSearchParams(searchParams.toString())))
    }, [searchParams])
    return null
}

export default function CheckoutDonePage() {
    return (
        <Suspense fallback={null}>
            <CheckoutDone />
        </Suspense>
    )
}
