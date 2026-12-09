"use client"

import { SWRConfig } from "swr"
import { AuthProvider } from "@/lib/auth-context"

export function Providers({ children }: { children: React.ReactNode }) {
    return (
        <SWRConfig
            value={{
                shouldRetryOnError: false,
            }}
        >
            <AuthProvider>
                {children}
            </AuthProvider>
        </SWRConfig>
    )
}
