"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field } from "@/components/org/ui"
import { useAuthFetch } from "@/lib/hooks"
import { SUPPORT_EMAIL } from "@/lib/contact"
import { formatOrgUsd, requestOrgQuote, type OrgRegion } from "@/lib/org-billing"
import type { PricingBillingCycle } from "@/content/pricing"

/**
 * For an order that is over the online limit: the owner leaves an address and our team sends a quote.
 * Stands in for "Continue to payment", so nobody builds an order we would only refuse.
 */
export function OrgQuoteRequest({
    orgSlug,
    plan,
    totalCents,
    limitCents,
}: {
    orgSlug: string
    plan: { cycle: PricingBillingCycle; people: number; serverRegion: OrgRegion | null }
    totalCents: number
    limitCents: number | null
}) {
    const authFetch = useAuthFetch()
    const [email, setEmail] = useState("")
    const [note, setNote] = useState("")
    const [sending, setSending] = useState(false)
    const [sentTo, setSentTo] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    const send = async () => {
        const address = email.trim()
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
            setError("Enter the email address we should reply to.")
            return
        }
        setSending(true)
        setError(null)
        const result = await requestOrgQuote(authFetch, orgSlug, { ...plan, contactEmail: address, note })
        setSending(false)
        if (result.kind === "sent") {
            setSentTo(address)
            return
        }
        setError(result.kind === "signin" ? "Please sign in again to continue." : result.message)
    }

    if (sentTo) {
        return (
            <p role="status" className="rounded-lg border border-foreground/15 px-4 py-3 text-sm">
                Thank you. We have your request and will reply to {sentTo}. You can also write to us at{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`} className="underline underline-offset-2">{SUPPORT_EMAIL}</a>.
            </p>
        )
    }

    return (
        <div className="space-y-3 rounded-lg border border-border p-4" aria-label="Request a quote">
            <div className="space-y-1 text-sm">
                <p className="font-medium">
                    This order is {formatOrgUsd(totalCents)}{limitCents ? `, over our online limit of ${formatOrgUsd(limitCents)}` : ""}.
                </p>
                <p className="text-muted-foreground">
                    Big orders are set up by our team. Tell us where to reply and we will send you a quote.
                </p>
            </div>
            <Field label="Email to reply to">
                <input
                    aria-label="Email to reply to"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => { setEmail(event.target.value); setError(null) }}
                    disabled={sending}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50"
                />
            </Field>
            <Field label="Anything we should know (optional)">
                <textarea
                    aria-label="Note"
                    value={note}
                    maxLength={1000}
                    onChange={(event) => setNote(event.target.value)}
                    disabled={sending}
                    rows={3}
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm disabled:opacity-50"
                />
            </Field>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex flex-wrap items-center gap-3">
                <Button type="button" onClick={send} disabled={sending}>{sending ? "Sending..." : "Request a quote"}</Button>
                <span className="text-xs text-muted-foreground">
                    Or write to <a href={`mailto:${SUPPORT_EMAIL}`} className="underline underline-offset-2">{SUPPORT_EMAIL}</a>.
                </span>
            </div>
        </div>
    )
}
