import type { Metadata } from "next"
import { headers } from "next/headers"
import { NOINDEX_ROBOTS } from "@/lib/seo"

export const metadata: Metadata = {
    title: "Command line sign-in",
    robots: NOINDEX_ROBOTS,
}

/**
 * The approval page runs per request so Next can stamp the CSP nonce from proxy.ts on its scripts.
 * Without this the page prerenders with no nonce, the browser blocks every script, and the body
 * stays blank. Same pattern as app/auth/layout.tsx.
 */
export default async function CliLayout({ children }: { children: React.ReactNode }) {
    await headers()
    return <>{children}</>
}
