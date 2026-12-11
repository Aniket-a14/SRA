"use client"

import { useEffect, useState } from "react"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Loader2, RotateCcw, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"
import { buildModelOptions, formatModelLabel, type AiProviderEnum, type ModelOption } from "@/lib/models"
import { useModelQuota, describePickerQuota, quotaKey } from "@/lib/model-quota"

interface ProviderKeyLite {
    provider: AiProviderEnum
    isActive: boolean
    availableModels?: { id: string; label: string }[] | null
}

interface ResumeWithModelProps {
    /** The model the run was using when it stopped. */
    currentModel?: string
    currentProvider?: string
    isResuming?: boolean
    onResume: (model?: { modelProvider?: string; modelName?: string }) => void
}

/**
 * Resume a stopped run, optionally on a different model.
 *
 * Offered rather than a plain retry because the most common cause of a stopped run is the
 * selected model's daily quota running out — and a plain retry then fails at exactly the same
 * point, having spent more of the allowance getting there. Models already known to be out of
 * quota are disabled here too, so the replacement cannot be another dead end.
 */
export function ResumeWithModel({ currentModel, currentProvider, isResuming, onResume }: ResumeWithModelProps) {
    const { token } = useAuth()
    const { quota } = useModelQuota()
    const authFetch = useAuthFetch()
    const [keysLoaded, setKeysLoaded] = useState(false)
    const [activeKeys, setActiveKeys] = useState<ProviderKeyLite[]>([])
    const [options, setOptions] = useState<ModelOption[]>([])
    const [selected, setSelected] = useState<string>("")

    useEffect(() => {
        if (!token) return
        let cancelled = false
        authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/provider-keys`)
            .then((res) => {
                if (!res.ok) throw new Error("Could not load models")
                return res.json()
            })
            .then((json) => {
                const keys = (json.data || json) as ProviderKeyLite[]
                const active = Array.isArray(keys) ? keys.filter((k) => k.isActive) : []
                if (!cancelled) {
                    setActiveKeys(active)
                    setOptions(buildModelOptions(active))
                    setKeysLoaded(true)
                }
            })
            .catch(() => { /* Quota and resume remain available when discovery fails. */ })
        return () => { cancelled = true }
    }, [token, authFetch])

    const normalized = currentProvider?.toUpperCase()
    const provider = normalized === "GOOGLE" ? "GEMINI"
        : normalized === "ANTHROPIC" ? "CLAUDE"
        : normalized === "XAI" ? "GROK"
        : normalized
    // Older records may not contain a provider. Only infer quota when the model is unique.
    const matchingQuota = currentModel
        ? Object.values(quota).filter(q => q.modelName === currentModel && (!provider || q.provider === provider))
        : []
    const currentQuota = matchingQuota.length === 1 ? matchingQuota[0] : undefined
    const currentIsSpent = !!currentQuota?.isExhausted

    const chosen = options.find((o) => quotaKey(o.provider, o.value) === selected)
    const currentAvailable = options.some(o => o.value === currentModel && (!provider || o.provider === provider))
    // putProviderKey saves valid keys with availableModels: null when discovery transiently fails,
    // and resolveProviderKey still accepts an explicit modelName on resume. Only treat the
    // previous model as unavailable when the user has no matching active key or discovery succeeded
    // without listing it.
    const matchingKey = provider
        ? activeKeys.find((k) => k.provider === provider)
        : activeKeys.find((k) => !Array.isArray(k.availableModels))
    const discoveryUnknown = Boolean(matchingKey && !Array.isArray(matchingKey.availableModels))
    const noActiveKeys = keysLoaded && activeKeys.length === 0
    const currentMissing = Boolean(currentModel && keysLoaded && !currentAvailable && !discoveryUnknown)
    const requiresChoice = currentIsSpent || currentMissing || noActiveKeys

    return (
        <div className="space-y-2">
            {currentModel && (
                <p className="text-xs text-muted-foreground text-left">
                    Stopped while using <strong>{formatModelLabel(currentModel)}</strong>
                    {currentIsSpent && <span className="text-destructive"> — out of quota</span>}.
                </p>
            )}

            {options.length > 1 || (options.length === 1 && requiresChoice) ? (
                <Select value={selected} onValueChange={setSelected}>
                    <SelectTrigger className="w-full" aria-label="Resume with a different model">
                        <Sparkles className="h-3.5 w-3.5 text-muted-foreground mr-1.5" />
                        <SelectValue placeholder={requiresChoice ? "Pick another model" : "Same model"} />
                    </SelectTrigger>
                    <SelectContent>
                        {options.map((m) => {
                            const q = quota[quotaKey(m.provider, m.value)]
                            const note = describePickerQuota(q)
                            return (
                                <SelectItem
                                    key={`${m.provider}:${m.value}`}
                                    value={quotaKey(m.provider, m.value)}
                                    disabled={q?.isExhausted}
                                >
                                    <span className="flex flex-col items-start gap-0.5">
                                        <span>{m.label}</span>
                                        {note && (
                                            <span className={cn(
                                                "text-[10px]",
                                                q?.isExhausted ? "text-destructive" : "text-muted-foreground"
                                            )}>
                                                {note}
                                            </span>
                                        )}
                                    </span>
                                </SelectItem>
                            )
                        })}
                    </SelectContent>
                </Select>
            ) : null}

            <Button
                onClick={() => onResume(
                    chosen ? { modelProvider: chosen.provider, modelName: chosen.value } : undefined
                )}
                disabled={isResuming || (requiresChoice && !chosen)}
                className="w-full bg-foreground hover:bg-foreground/90 text-background rounded-full"
            >
                {isResuming ? (
                    <><Loader2 className="h-4 w-4 mr-2 animate-spin" /> Resuming…</>
                ) : (
                    <>
                        <RotateCcw className="h-4 w-4 mr-2" />
                        {chosen
                            ? `Resume with ${chosen.label}`
                            : "Resume from where it stopped"}
                    </>
                )}
            </Button>

            {requiresChoice && !chosen && (
                <p className="text-[11px] text-muted-foreground text-left">
                    {options.length === 0
                        ? (noActiveKeys
                            ? "No active provider key found. Add an active provider key in Settings to resume."
                            : "No available models found. Refresh your provider key models or add an active provider key in Settings.")
                        : (currentMissing ? "The previous model is unavailable. Choose an available model." : "Choose a model with quota left.")}
                </p>
            )}
        </div>
    )
}
