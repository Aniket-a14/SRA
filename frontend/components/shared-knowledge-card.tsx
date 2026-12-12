"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { useAuthFetch } from "@/lib/hooks"
import { extractErrorMessage } from "@/lib/api-response"

interface SharedKnowledgeState {
    contribute: boolean
    contributeLocked: boolean
    use: boolean
    contributeBlockedBy: "plan" | "workspace" | "own_key_indexing" | null
}

/** Why sharing has no effect for this person right now, in plain words. */
const BLOCKED: Record<NonNullable<SharedKnowledgeState["contributeBlockedBy"]>, string> = {
    plan: "Team documents stay inside your team, so nothing you finalize is shared.",
    workspace: "You belong to a team or organization, so nothing you finalize is shared. Their documents stay inside it.",
    own_key_indexing: "Your search index uses your own key, so nothing you finalize is shared. Switch to the shared indexing above to share.",
}

/**
 * Two switches for the shared knowledge pool. One lets other people's drafts learn from your
 * finalized documents (anonymously, never shown to them); the other lets your drafts learn from
 * what others shared. Work done inside a team or organization is never part of it.
 */
export function SharedKnowledgeCard() {
    const authFetch = useAuthFetch()
    const [state, setState] = useState<SharedKnowledgeState | null>(null)
    const [saving, setSaving] = useState<"contribute" | "use" | null>(null)

    const load = useCallback(async (signal?: AbortSignal) => {
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/shared-knowledge`, { signal })
            if (res.ok) {
                const json = await res.json()
                setState(json.data || json)
            }
        } catch (error: unknown) {
            if ((error as { name?: string })?.name === "AbortError") return
            toast.error("Failed to load shared knowledge settings")
        }
    }, [authFetch])

    useEffect(() => {
        const controller = new AbortController()
        Promise.resolve().then(() => load(controller.signal))
        return () => controller.abort()
    }, [load])

    const change = async (field: "contribute" | "use", value: boolean) => {
        setSaving(field)
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/shared-knowledge`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ [field]: value }),
            })
            const json = await res.json().catch(() => ({}))
            if (!res.ok) {
                toast.error(extractErrorMessage(json, "Could not change shared knowledge"))
                return
            }
            setState(json.data || json)
            toast.success("Shared knowledge updated")
        } catch {
            toast.error("Could not change shared knowledge")
        } finally {
            setSaving(null)
        }
    }

    if (!state) {
        return (
            <div className="rounded-xl border border-border p-4 text-sm text-muted-foreground" aria-busy="true">
                <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading shared knowledge
            </div>
        )
    }

    return (
        <fieldset className="space-y-3 rounded-xl border border-border p-4" aria-label="Shared knowledge">
            <legend className="px-1 text-sm font-medium">Shared knowledge</legend>
            <p className="text-xs text-muted-foreground">
                Requirement statements you finalize can help other people&apos;s drafts, and yours can learn from theirs. It is used only as background for the
                writing model. Nobody sees your document, its title or who wrote it. Documents in a team or organization are never shared.
            </p>

            <label className="flex items-start gap-3 rounded-lg border border-border p-3 text-sm">
                <input
                    type="checkbox"
                    className="mt-1"
                    checked={state.contribute}
                    disabled={saving !== null || state.contributeLocked}
                    onChange={(e) => void change("contribute", e.target.checked)}
                />
                <span className="min-w-0 space-y-1">
                    <span className="flex items-center gap-2 font-medium">
                        Share what I finalize
                        {saving === "contribute" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Saving" />}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                        Turning it off withdraws everything you shared, straight away. Turning it back on shares those documents again.
                    </span>
                    {state.contributeLocked && (
                        <span className="block text-xs text-muted-foreground">Always on for the free plan. Pro can turn it off.</span>
                    )}
                    {state.contributeBlockedBy && (
                        <span role="note" className="block text-xs text-amber-600 dark:text-amber-400">{BLOCKED[state.contributeBlockedBy]}</span>
                    )}
                </span>
            </label>

            <label className="flex items-start gap-3 rounded-lg border border-border p-3 text-sm">
                <input
                    type="checkbox"
                    className="mt-1"
                    checked={state.use}
                    disabled={saving !== null}
                    onChange={(e) => void change("use", e.target.checked)}
                />
                <span className="min-w-0 space-y-1">
                    <span className="flex items-center gap-2 font-medium">
                        Let my drafts learn from shared knowledge
                        {saving === "use" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label="Saving" />}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                        Shared passages are added to the background sent to your AI provider along with your own text.
                    </span>
                </span>
            </label>
        </fieldset>
    )
}
