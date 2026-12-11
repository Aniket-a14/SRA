import type { Metadata } from "next"
import { Suspense } from "react"
import { CliAuthorizeView } from "@/components/cli/cli-authorize-view"
import { createPageMetadata } from "@/lib/seo"

export const metadata: Metadata = createPageMetadata({
    title: "Approve command line sign-in",
    description: "Approve a sign-in started from the SRA command line.",
    path: "/cli/authorize",
    noIndex: true,
})

export default function CliAuthorizePage() {
    return (
        <Suspense fallback={null}>
            <CliAuthorizeView />
        </Suspense>
    )
}
