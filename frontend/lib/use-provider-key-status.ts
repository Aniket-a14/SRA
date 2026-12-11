"use client"

import { useCallback, useMemo } from "react"
import useSWR, { mutate as globalMutate } from "swr"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { createAuthFetcher } from "@/lib/swr-utils"

export type ProviderKeyStatus = "loading" | "none" | "has" | "error"

/**
 * Whether this person has saved any AI key, shared by every place that points a new user at one
 * (the dashboard card, the sidebar dot). One request, deduplicated by SWR, so adding another
 * place that asks costs nothing. "error" is kept apart from "none": a failed request must never
 * tell someone with a key that they have none.
 */
export function useProviderKeyStatus(): { status: ProviderKeyStatus; refresh: () => void } {
    const { token } = useAuth()
    const authFetch = useAuthFetch()
    const fetcher = useMemo(() => createAuthFetcher(authFetch), [authFetch])
    const key = token ? ([`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/provider-keys`, token] as const) : null
    const { data, error, mutate } = useSWR<unknown[]>(key, fetcher, {
        revalidateOnFocus: true,
        focusThrottleInterval: 5000,
        shouldRetryOnError: false,
        // A background check, not something to interrupt anyone about.
        onError: () => {},
    })

    const refresh = useCallback(() => {
        void mutate()
    }, [mutate])

    let status: ProviderKeyStatus = "loading"
    if (error) status = "error"
    else if (Array.isArray(data)) status = data.length > 0 ? "has" : "none"
    return { status, refresh }
}

/**
 * Tell every place that shows the key status (sidebar flag, landing card) that keys were just
 * saved or removed. Screens that write keys use their own requests, so without this the sidebar,
 * which stays mounted, would keep saying "Add one" until the next tab focus.
 */
export function revalidateProviderKeyStatus() {
    void globalMutate((key) => Array.isArray(key) && String(key[0]).endsWith("/settings/provider-keys"))
}
