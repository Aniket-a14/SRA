"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ExternalLink, FileText, KeyRound, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuthFetch } from "@/lib/hooks"
import { extractErrorMessage } from "@/lib/api-response"
import type { AiProviderEnum } from "@/lib/models"
import { revalidateProviderKeyStatus } from "@/lib/use-provider-key-status"
import {
    GEMINI_KEY_URL,
    PROVIDER_KEY_PLACEHOLDER,
    PROVIDER_KEY_URLS,
    PROVIDER_LABELS,
    PROVIDER_ORDER,
} from "@/lib/provider-onboarding"

export { GEMINI_KEY_URL }

/**
 * What someone sees before they have any AI key: a choice of provider, how to get a key from that
 * company in about a minute, a box to paste it without leaving the page, and a finished sample
 * document to open meanwhile. Saving goes through the same endpoint as Settings, which checks the
 * key with the provider before storing it. Gemini is first and the default because it has a free
 * tier, so trying SRA can cost nothing; any of the five providers works.
 */
export function StartWithoutKey({ onKeySaved }: { onKeySaved: () => void }) {
    const authFetch = useAuthFetch()
    const router = useRouter()
    const [provider, setProvider] = useState<AiProviderEnum>("GEMINI")
    const [apiKey, setApiKey] = useState("")
    const [saving, setSaving] = useState(false)
    const [opening, setOpening] = useState(false)
    const label = PROVIDER_LABELS[provider]
    const link = PROVIDER_KEY_URLS[provider]

    const choose = (next: AiProviderEnum) => {
        if (saving || next === provider) return
        setProvider(next)
        // A key from one company is never valid for another, so a half-pasted one must not carry over.
        setApiKey("")
    }

    const saveKey = async (event: React.FormEvent) => {
        event.preventDefault()
        const key = apiKey.trim()
        if (!key || saving) return
        setSaving(true)
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/provider-keys`, {
                method: "PUT",
                body: JSON.stringify({ provider, apiKey: key }),
            })
            const json = await res.json().catch(() => ({}))
            if (!res.ok) {
                toast.error(extractErrorMessage(json, "That key did not work. Check you copied all of it."))
                return
            }
            setApiKey("")
            toast.success(`${label} key saved. You can start writing now.`)
            revalidateProviderKeyStatus()
            onKeySaved()
        } catch {
            toast.error("Could not save the key. Check your connection and try again.")
        } finally {
            setSaving(false)
        }
    }

    const openSample = async () => {
        if (opening) return
        setOpening(true)
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/analyze/sample`, { method: "POST" })
            const json = await res.json().catch(() => ({}))
            const id = (json?.data ?? json)?.id
            if (!res.ok || typeof id !== "string") {
                toast.error(extractErrorMessage(json, "Could not open the sample document. Try again."))
                setOpening(false)
                return
            }
            router.push(`/analysis/${id}`)
        } catch {
            toast.error("Could not open the sample document. Check your connection and try again.")
            setOpening(false)
        }
    }

    return (
        <section
            aria-labelledby="start-without-key-title"
            className="mt-3 rounded-2xl border border-amber-500/30 bg-amber-500/[0.04] p-4 sm:p-5 text-left"
        >
            <h2 id="start-without-key-title" className="flex items-center gap-2 text-sm font-medium">
                <KeyRound className="h-4 w-4 shrink-0 text-amber-600" />
                Add an AI key to start writing
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
                SRA writes with your own AI account, so you pay your provider for what you use and we add nothing on top.
                Gemini has a free tier, so trying SRA can cost nothing. Pick your provider, then it takes about a minute.
            </p>

            <div role="radiogroup" aria-label="AI provider" className="mt-3 flex flex-wrap gap-1.5">
                {PROVIDER_ORDER.map((p) => (
                    <button
                        key={p}
                        type="button"
                        role="radio"
                        aria-checked={p === provider}
                        onClick={() => choose(p)}
                        className={
                            p === provider
                                ? "rounded-full border border-foreground bg-foreground px-3 py-1 text-xs font-medium text-background"
                                : "rounded-full border border-foreground/20 px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
                        }
                    >
                        {PROVIDER_LABELS[p]}
                        {p === "GEMINI" && <span className="ml-1 font-normal opacity-70">free tier</span>}
                    </button>
                ))}
            </div>

            <ol className="mt-3 list-decimal space-y-1 pl-5 text-xs">
                <li>
                    Open{" "}
                    <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-0.5 font-medium underline underline-offset-2"
                    >
                        {link.site}
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        <span className="sr-only">(opens in a new tab)</span>
                    </a>{" "}
                    and sign in.
                </li>
                <li>Choose <strong>Create API key</strong> and copy the key.</li>
                <li>Paste it below and save.</li>
            </ol>

            <form onSubmit={saveKey} className="mt-3 flex flex-col gap-2 sm:flex-row">
                <Input
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={`${label} API key`}
                    placeholder={`Paste your ${label} API key (${PROVIDER_KEY_PLACEHOLDER[provider]})`}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    className="bg-background"
                />
                <Button type="submit" disabled={!apiKey.trim() || saving} className="shrink-0 rounded-full">
                    {saving ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Checking key</> : "Save key"}
                </Button>
            </form>

            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                {provider === "GEMINI"
                    ? "On Google's free tier, Google may use what you send to improve its products, so use a paid key for confidential work. "
                    : `${label} bills your account for what you use. `}
                You can add more than one provider later in{" "}
                <Link href="/settings#ai-providers" className="underline underline-offset-2">Settings</Link>.
            </p>

            <div className="mt-4 flex flex-col gap-2 border-t border-foreground/10 pt-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-xs text-muted-foreground">Want to see what SRA writes first?</span>
                <Button type="button" variant="outline" size="sm" onClick={openSample} disabled={opening} className="rounded-full">
                    {opening ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <FileText className="mr-2 h-3.5 w-3.5" />}
                    Open a sample document
                </Button>
            </div>
        </section>
    )
}
