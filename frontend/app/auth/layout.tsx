import { headers } from "next/headers"

/**
 * Auth flows run dynamically with a per-request CSP nonce from proxy.ts while leaving
 * the root layout static-friendly for public marketing and documentation routes.
 */
export default async function AuthLayout({
    children,
}: {
    children: React.ReactNode
}) {
    await headers()
    return <>{children}</>
}
