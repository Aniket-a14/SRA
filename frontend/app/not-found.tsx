import type { Metadata } from "next"
import Link from "next/link"
import { buttonVariants } from "@/components/ui/button"
import { PAGE_TITLE } from "@/lib/page-style"

export const metadata: Metadata = {
    title: "Page not found",
    robots: { index: false },
}

export default function NotFound() {
    return (
        <main className="relative flex min-h-dvh flex-col items-start justify-center noise-overlay px-6 sm:px-12 lg:px-24">
            <span className="mb-6 inline-flex items-center gap-3 font-mono text-sm text-muted-foreground">
                <span className="h-px w-8 bg-foreground/30" />
                Error 404
            </span>
            <h1 className={PAGE_TITLE}>This page does not exist.</h1>
            <p className="mt-3 max-w-md text-muted-foreground">
                The address may be mistyped, or the page was moved or removed.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/" className={buttonVariants({ className: "rounded-full" })}>Go to the home page</Link>
                <Link href="/docs" className={buttonVariants({ variant: "outline", className: "rounded-full" })}>Read the docs</Link>
            </div>
        </main>
    )
}
