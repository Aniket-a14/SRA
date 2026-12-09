"use client"

import { SWRConfig } from "swr"
import { AuthProvider } from "@/lib/auth-context"

export function Providers({ children }: { children: React.ReactNode }) {
    return (
        <SWRConfig
            value={{
                keepPreviousData: true,
                dedupingInterval: 10_000,
                focusThrottleInterval: 15_000,
                shouldRetryOnError: false,
            }}
        >
            <AuthProvider>
                {children}
            </AuthProvider>
        </SWRConfig>
    )
}
