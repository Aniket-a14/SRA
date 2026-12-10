/** A `next` value is followed only when it is a path on this site. */
export function safeNextPath(next: string | null | undefined): string | null {
    if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null
    return next
}

/**
 * A link between the sign-in and sign-up pages that keeps where the visitor was going, so a
 * new buyer sent to sign in from the Team checkout comes back to it after signing up.
 */
export function withNext(path: string, next: string | null | undefined): string {
    const safe = safeNextPath(next)
    return safe ? `${path}${path.includes("?") ? "&" : "?"}next=${encodeURIComponent(safe)}` : path
}
