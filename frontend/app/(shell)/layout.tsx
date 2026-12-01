import type { Metadata } from "next"
import { headers } from "next/headers"
import { AppShell } from "@/components/app-shell"
import { NOINDEX_ROBOTS } from "@/lib/seo"

export const metadata: Metadata = {
    title: "Workspace",
    robots: NOINDEX_ROBOTS,
}

// Shared across /analysis and /projects via this route group (no URL segment of its
// own), so the sidebar and its data fetch persist across navigation instead of
// remounting on every transition. Reading headers() here keeps app routes dynamically
// rendered with a per-request CSP nonce while public marketing & docs pages prerender.
export default async function ShellLayout({
    children,
}: {
    children: React.ReactNode
}) {
    await headers()
    return <AppShell>{children}</AppShell>
}
