"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { useAuthFetch } from "@/lib/hooks"
import { extractErrorMessage } from "@/lib/api-response"

type IndexingProvider = "GEMINI" | "OPENAI"

interface IndexingState {
    provider: IndexingProvider | null
    keyMissing: boolean
    ownKeyAllowed: boolean
    options: { provider: IndexingProvider; keyAvailable: boolean }[]
}

const LABEL: Record<IndexingProvider, string> = { GEMINI: "Gemini", OPENAI: "OpenAI" }

/** Where the text goes for each choice, in plain words, shown under the option. */
const WHERE: Record<"SHARED" | IndexingProvider, string> = {
    SHARED: "Text is sent to Cloudflare to build your search index. Free, nothing to set up.",
    GEMINI: "Text is sent to Google with your Gemini key. If that key is on Google's free tier, Google may use it to improve its products.",
    OPENAI: "Text is sent to OpenAI with your OpenAI key, and the small cost is billed to your OpenAI account.",
}

/**
 * Which of your own keys builds your search index (finding earlier work to reuse). Defaults to the
 * shared indexing. Inside an organization, the organization's own setting applies instead.
 */
export function IndexingChoiceCard() {
    const authFetch = useAuthFetch()
    const [state, setState] = useState<IndexingState | null>(null)
    const [saving, setSaving] = useState<IndexingProvider | "SHARED" | null>(null)

    const load = useCallback(async (signal?: AbortSignal) => {
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/indexing`, { signal })
            if (res.ok) {
                const json = await res.json()
                setState(json.data || json)
            }
        } catch (error: unknown) {
            if ((error as { name?: string })?.name === "AbortError") return
            toast.error("Failed to load search indexing")
        }
    }, [authFetch])

    useEffect(() => {
        const controller = new AbortController()
        Promise.resolve().then(() => load(controller.signal))
        return () => controller.abort()
    }, [load])

    const choose = async (provider: IndexingProvider | null) => {
        setSaving(provider ?? "SHARED")
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/indexing`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ provider }),
            })
            const json = await res.json().catch(() => ({}))
            if (!res.ok) {
                toast.error(extractErrorMessage(json, "Could not change search indexing"))
                return
            }
            setState(json.data || json)
            toast.success(provider ? `Search now indexes with your ${LABEL[provider]} key` : "Search now uses the shared indexing")
        } catch {
            toast.error("Could not change search indexing")
        } finally {
            setSaving(null)
        }
    }

    if (!state) {
        return (
            <div className="rounded-xl border border-border p-4 text-sm text-muted-foreground" aria-busy="true">
                <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading search indexing
            </div>
        )
    }

    const rows: { id: "SHARED" | IndexingProvider; title: string; available: boolean; hint?: string }[] = [
        { id: "SHARED", title: "Shared indexing (default)", available: true },
        ...state.options.map((o) => ({
            id: o.provider,
            title: `My ${LABEL[o.provider]} key`,
            // Your own key for indexing comes with a paid plan. A choice already made keeps working.
            available: o.keyAvailable && (state.ownKeyAllowed || state.provider === o.provider),
            hint: !state.ownKeyAllowed && state.provider !== o.provider
                ? "Pro and Team can index with their own key."
                : o.keyAvailable ? undefined : `Add your ${LABEL[o.provider]} key above first.`,
        })),
    ]
    const current: "SHARED" | IndexingProvider = state.provider ?? "SHARED"

    return (
        <fieldset className="space-y-3 rounded-xl border border-border p-4" aria-label="Search indexing">
            <legend className="px-1 text-sm font-medium">Search indexing</legend>
            <p className="text-xs text-muted-foreground">
                Search finds your earlier requirements so they can be reused. Choose which key builds that index. Inside an organization, the
                organization&apos;s own setting applies instead.
            </p>
            {state.keyMissing && state.provider && (
                <p role="alert" className="rounded-lg border border-destructive/40 p-2 text-xs text-destructive">
                    Your {LABEL[state.provider]} key was removed, so search is keyword-only until you add it back or switch below.
                </p>
            )}
            <div className="space-y-2">
                {rows.map((row) => (
                    <label
                        key={row.id}
                        className={`flex items-start gap-3 rounded-lg border p-3 text-sm ${current === row.id ? "border-foreground/40" : "border-border"} ${row.available ? "cursor-pointer" : "opacity-60"}`}
                    >
                        <input
                            type="radio"
                            name="indexing-provider"
                            className="mt-1"
                            checked={current === row.id}
                            disabled={!row.available || saving !== null}
                            onChange={() => void choose(row.id === "SHARED" ? null : row.id)}
                        />
                        <span className="min-w-0 space-y-1">
                            <span className="flex items-center gap-2 font-medium">
                                {row.title}
                                {saving === row.id && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Saving" />}
                            </span>
                            <span className="block text-xs text-muted-foreground">{row.hint ?? WHERE[row.id]}</span>
                        </span>
                    </label>
                ))}
            </div>
            <p className="text-xs text-muted-foreground">
                Documents indexed before you switch are found by keyword search only. A document is stored with its original author&apos;s choice, even
                when a teammate finalizes or edits it, and teammates who have not made the same choice find it by keyword search. A teammate who
                regenerates a document searches with their own settings while doing so.
            </p>
            <p className="text-xs text-muted-foreground">
                Shared knowledge from other people is indexed by the shared indexing. If you use your own key and keep shared knowledge on,
                the words of a search are also sent to the shared indexing, only to find those shared passages. Turn shared knowledge off
                below to keep every search on your own key.
            </p>
        </fieldset>
    )
}
