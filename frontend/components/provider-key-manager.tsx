"use client"

import { useState, useEffect, useCallback } from "react"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Sparkles, Trash2, Plus, CheckCircle2, Loader2, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import type { DiscoveredModel, AiProviderEnum } from "@/lib/models"
import { extractErrorMessage } from "@/lib/api-response"
import { revalidateProviderKeyStatus } from "@/lib/use-provider-key-status"
import { PROVIDER_KEY_PLACEHOLDER, PROVIDER_KEY_URLS, PROVIDER_LABELS as LABELS } from "@/lib/provider-onboarding"

export type AiProvider = AiProviderEnum

export const PROVIDER_LABELS = LABELS

interface ProviderKey {
    id: string
    provider: AiProvider
    maskedKey: string
    label: string | null
    availableModels?: DiscoveredModel[] | null
    isActive: boolean
    createdAt: string
    updatedAt: string
}

const ALL_PROVIDERS: AiProvider[] = ["GEMINI", "OPENAI", "CLAUDE", "GROK", "GROQ"]

export function ProviderKeyManager() {
    const { token, isLoading: authLoading } = useAuth()
    const authFetch = useAuthFetch()
    const [keys, setKeys] = useState<ProviderKey[]>([])
    const [isLoading, setIsLoading] = useState(true)
    const [isAddOpen, setIsAddOpen] = useState(false)
    const [provider, setProvider] = useState<AiProvider>("GEMINI")
    const [apiKey, setApiKey] = useState("")
    const [label, setLabel] = useState("")
    const [isSaving, setIsSaving] = useState(false)
    const [isVerifying, setIsVerifying] = useState(false)
    const [verifiedModels, setVerifiedModels] = useState<DiscoveredModel[] | null>(null)
    const [refreshing, setRefreshing] = useState<AiProvider | null>(null)

    const fetchKeys = useCallback(async (signal?: AbortSignal) => {
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/provider-keys`, { signal })
            if (res.ok) {
                const json = await res.json()
                setKeys(json.data || json)
            }
        } catch (error: unknown) {
            if ((error as { name?: string })?.name === 'AbortError') return
            console.error(error)
            toast.error("Failed to fetch provider keys")
        } finally {
            setIsLoading(false)
        }
    }, [authFetch])

    useEffect(() => {
        if (!token) {
            if (!authLoading) {
                Promise.resolve().then(() => setIsLoading(false))
            }
            return
        }
        const controller = new AbortController()
        Promise.resolve().then(() => fetchKeys(controller.signal))
        return () => controller.abort()
    }, [token, authLoading, fetchKeys])

    const configuredProviders = new Set(keys.map(k => k.provider))
    const availableProviders = ALL_PROVIDERS.filter(p => !configuredProviders.has(p))

    const openDialog = () => {
        // Start on Gemini, which has a free tier, unless a Gemini key is already saved.
        setProvider(availableProviders.includes("GEMINI") ? "GEMINI" : (availableProviders[0] ?? "OPENAI"))
        setIsAddOpen(true)
    }

    const closeDialog = () => {
        setIsAddOpen(false)
        setApiKey("")
        setLabel("")
        setVerifiedModels(null)
    }

    // Every provider verifies, Gemini included. Gemini used to be exempt on the assumption
    // its model list was fixed, but the list is per-key: a free-tier key cannot call any
    // *-pro model a paid key can, and discovery now probes each model against the actual
    // key rather than trusting the provider's catalogue.
    const needsVerify = true

    const verifyKey = async () => {
        if (!apiKey.trim()) return
        setIsVerifying(true)
        setVerifiedModels(null)
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/provider-keys/verify`, {
                method: "POST",
                body: JSON.stringify({ provider, apiKey: apiKey.trim() })
            })
            const json = await res.json()
            if (res.ok) {
                const models: DiscoveredModel[] = json.data?.models || []
                setVerifiedModels(models)
                toast.success(`Key verified — ${models.length} model${models.length === 1 ? "" : "s"} available`)
            } else {
                setVerifiedModels(null)
                toast.error(extractErrorMessage(json, "Key verification failed"))
            }
        } catch {
            toast.error("Could not reach the verification service")
        } finally {
            setIsVerifying(false)
        }
    }

    const saveKey = async () => {
        if (!apiKey.trim()) return
        setIsSaving(true)
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/provider-keys`, {
                method: "PUT",
                body: JSON.stringify({ provider, apiKey: apiKey.trim(), label: label.trim() || undefined })
            })
            const json = await res.json()
            if (res.ok) {
                setKeys(prev => [...prev.filter(k => k.provider !== provider), json.data])
                const count = json.data?.availableModels?.length || 0
                toast.success(count > 0
                    ? `${PROVIDER_LABELS[provider]} key saved — ${count} models available`
                    : `${PROVIDER_LABELS[provider]} key saved`)
                revalidateProviderKeyStatus()
                closeDialog()
            } else {
                toast.error(extractErrorMessage(json, "Failed to save key"))
            }
        } catch {
            toast.error("Error saving provider key")
        } finally {
            setIsSaving(false)
        }
    }

    // Re-run discovery against the stored key. What a key can call is not fixed at save
    // time — a tier upgrade adds models, a retired model disappears — and the cached list
    // is otherwise frozen at whatever was true the day it was saved.
    const refreshModels = async (p: AiProvider) => {
        setRefreshing(p)
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/provider-keys/${p}/refresh`, {
                method: "POST"
            })
            const json = await res.json()
            if (res.ok) {
                const updated = json.data || json
                setKeys(prev => prev.map(k => (k.provider === p ? { ...k, availableModels: updated.availableModels } : k)))
                const count = updated.availableModels?.length || 0
                toast.success(`${PROVIDER_LABELS[p]}: ${count} model${count === 1 ? "" : "s"} available`)
            } else {
                toast.error(extractErrorMessage(json, "Could not refresh models"))
            }
        } catch {
            toast.error("Error refreshing models")
        } finally {
            setRefreshing(null)
        }
    }

    const removeKey = async (p: AiProvider) => {
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/provider-keys/${p}`, {
                method: "DELETE"
            })
            if (res.ok) {
                setKeys(prev => prev.filter(k => k.provider !== p))
                toast.success(`${PROVIDER_LABELS[p]} key removed`)
                revalidateProviderKeyStatus()
            } else {
                const json = await res.json().catch(() => ({}))
                toast.error(extractErrorMessage(json, "Failed to remove key"))
            }
        } catch {
            toast.error("Error removing provider key")
        }
    }

    if (isLoading) return <div className="text-sm text-muted-foreground">Loading provider keys...</div>

    return (
        <div className="border border-foreground/10 p-4 sm:p-6">
            <div className="flex items-start justify-between gap-4 mb-5 sm:mb-6">
                <div>
                    <h3 className="flex items-center gap-2 font-medium mb-1">
                        <Sparkles className="h-4 w-4" />
                        AI provider keys
                    </h3>
                    <p className="text-sm text-muted-foreground">
                        SRA writes documents using your own account with an AI provider. Add at least
                        one key here before you run an analysis.
                    </p>
                </div>
                <Dialog open={isAddOpen} onOpenChange={(open) => open ? openDialog() : closeDialog()}>
                    <DialogTrigger asChild>
                        <Button size="sm" className="gap-2 rounded-full bg-foreground hover:bg-foreground/90 text-background shrink-0" disabled={availableProviders.length === 0}>
                            <Plus className="h-4 w-4" />
                            Add key
                        </Button>
                    </DialogTrigger>
                    <DialogContent className="sm:max-w-md">
                        <DialogHeader>
                            <DialogTitle>Add provider key</DialogTitle>
                            <DialogDescription>
                                Your key is encrypted at rest and never shown again after saving.
                            </DialogDescription>
                        </DialogHeader>

                        <div className="grid gap-4 py-4">
                            <div className="grid gap-2">
                                <Label htmlFor="provider">Provider</Label>
                                <Select value={provider} onValueChange={(v) => { setProvider(v as AiProvider); setVerifiedModels(null) }}>
                                    <SelectTrigger id="provider">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {availableProviders.map(p => (
                                            <SelectItem key={p} value={p}>{PROVIDER_LABELS[p]}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="grid gap-2">
                                <Label htmlFor="apiKey">API key</Label>
                                <div className="flex gap-2">
                                    <Input
                                        id="apiKey"
                                        type="password"
                                        placeholder={PROVIDER_KEY_PLACEHOLDER[provider]}
                                        value={apiKey}
                                        onChange={(e) => { setApiKey(e.target.value); setVerifiedModels(null) }}
                                    />
                                    {needsVerify && (
                                        <Button type="button" variant="outline" onClick={verifyKey} disabled={!apiKey.trim() || isVerifying} className="shrink-0">
                                            {isVerifying ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify"}
                                        </Button>
                                    )}
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    No {PROVIDER_LABELS[provider]} key yet? Create one at{" "}
                                    <a href={PROVIDER_KEY_URLS[provider].url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                                        {PROVIDER_KEY_URLS[provider].site}
                                    </a>
                                    : sign in, choose Create API key, and paste it here.
                                    {provider === "GEMINI" && " Gemini has a free tier."}
                                </p>
                                {verifiedModels && (
                                    <div className="mt-1 rounded-md border border-green-500/20 bg-green-500/5 p-3">
                                        <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-green-600">
                                            <CheckCircle2 className="h-3.5 w-3.5" />
                                            {verifiedModels.length} model{verifiedModels.length === 1 ? "" : "s"} available for this key
                                        </div>
                                        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                                            {verifiedModels.map(m => (
                                                <span key={m.id} className="rounded-full border bg-background px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                                                    {m.label}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>
                            <div className="grid gap-2">
                                <Label htmlFor="label">Label (optional)</Label>
                                <Input
                                    id="label"
                                    placeholder="e.g. Personal account"
                                    value={label}
                                    onChange={(e) => setLabel(e.target.value)}
                                />
                            </div>
                        </div>

                        <DialogFooter>
                            <Button onClick={saveKey} disabled={!apiKey.trim() || isSaving} className="rounded-full bg-foreground hover:bg-foreground/90 text-background">
                                {isSaving ? "Saving..." : "Save key"}
                            </Button>
                        </DialogFooter>
                    </DialogContent>
                </Dialog>
            </div>

            <div className="space-y-3">
                {keys.length === 0 && (
                    <div className="text-muted-foreground text-sm">
                        No provider keys yet. Add one above to start writing. Gemini has a free tier: get a key at{" "}
                        <a href={PROVIDER_KEY_URLS.GEMINI.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">
                            Google AI Studio
                        </a>
                        , or use your OpenAI, Claude, Grok or Groq key.
                    </div>
                )}
                {keys.map((key) => (
                    <div key={key.id} className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between p-4 border border-foreground/10">
                        <div className="space-y-1">
                            <div className="font-medium flex items-center gap-2">
                                {PROVIDER_LABELS[key.provider]}
                                {key.label && <span className="text-xs text-muted-foreground">({key.label})</span>}
                            </div>
                            <div className="text-xs font-mono text-muted-foreground">{key.maskedKey}</div>
                            {Array.isArray(key.availableModels) && key.availableModels.length > 0 && (
                                <div className="text-[11px] text-muted-foreground/80">
                                    {key.availableModels.length} models available
                                </div>
                            )}
                        </div>
                        <div className="flex w-full gap-2 sm:w-auto">
                            <Button
                                variant="outline"
                                size="sm"
                                className="flex-1 sm:flex-none rounded-full"
                                onClick={() => refreshModels(key.provider)}
                                disabled={refreshing === key.provider}
                                title="Re-check which models this key can use"
                            >
                                {refreshing === key.provider
                                    ? <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                                    : <RefreshCw className="h-4 w-4 mr-2" />}
                                Refresh models
                            </Button>
                            <AlertDialog>
                                <AlertDialogTrigger asChild>
                                    <Button
                                        variant="destructive"
                                        size="sm"
                                        className="flex-1 sm:flex-none rounded-full"
                                    >
                                        <Trash2 className="h-4 w-4 mr-2" />
                                        Remove
                                    </Button>
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                    <AlertDialogHeader>
                                        <AlertDialogTitle>Remove {PROVIDER_LABELS[key.provider]} key?</AlertDialogTitle>
                                        <AlertDialogDescription>
                                            This removes the stored key immediately. Any analysis configured to use {PROVIDER_LABELS[key.provider]} will need a different provider before it can generate again.
                                        </AlertDialogDescription>
                                    </AlertDialogHeader>
                                    <AlertDialogFooter>
                                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                                        <AlertDialogAction onClick={() => removeKey(key.provider)} className="bg-destructive hover:bg-destructive/90">Remove</AlertDialogAction>
                                    </AlertDialogFooter>
                                </AlertDialogContent>
                            </AlertDialog>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    )
}
