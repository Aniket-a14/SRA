"use client"

import { useEffect, useState } from "react"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { Activity, Coins, Cpu, Zap } from "lucide-react"

interface UsageSummary {
    days: number
    rateVersion: string
    costDisclaimer: string
    totals: {
        calls: number
        inputTokens: number
        outputTokens: number
        cachedTokens: number
        estimatedCostUsd: number
        cacheHits: number
    }
    byModel: Array<{
        provider: string
        modelName: string
        calls: number
        inputTokens: number
        outputTokens: number
        estimatedCostUsd: number
    }>
}

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL

export function TokenUsageObservatory() {
    const { token } = useAuth()
    const authFetch = useAuthFetch()
    const [summary, setSummary] = useState<UsageSummary | null>(null)
    const [loading, setLoading] = useState(() => Boolean(token))
    const [error, setError] = useState<string | null>(null)
    const [reloadKey, setReloadKey] = useState(0)

    useEffect(() => {
        if (!token) return
        let cancelled = false
        authFetch(`${BACKEND_URL}/telemetry/usage?days=30`, {
            headers: { Authorization: `Bearer ${token}` }
        })
            .then(async (r) => {
                if (!r.ok) throw new Error(`Telemetry request failed (HTTP ${r.status})`)
                return r.json()
            })
            .then((json) => {
                if (cancelled) return
                setError(null)
                setSummary(json.data || json)
            })
            .catch((err) => {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : "Failed to load token & cost ledger.")
                }
            })
            .finally(() => {
                if (!cancelled) setLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [token, authFetch, reloadKey])

    if (error) {
        return (
            <div className="border border-destructive/30 p-5 text-xs font-mono flex items-center justify-between gap-3">
                <span className="text-destructive">{error}</span>
                <button
                    type="button"
                    className="underline text-foreground cursor-pointer"
                    onClick={() => {
                        setError(null)
                        setLoading(true)
                        setReloadKey((k) => k + 1)
                    }}
                >
                    Retry
                </button>
            </div>
        )
    }

    if (loading || !summary || summary.totals.calls === 0) {
        return (
            <div className="border border-foreground/10 p-5 text-xs text-muted-foreground font-mono">
                {loading ? "Loading token & cost ledger..." : "No usage events recorded yet."}
            </div>
        )
    }

    return (
        <div className="border border-foreground/10 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h3 className="text-sm font-medium">Token &amp; Cost Observatory ({summary.days}d)</h3>
                    <p className="text-xs text-muted-foreground">{summary.costDisclaimer}</p>
                </div>
                <span className="text-[11px] font-mono text-muted-foreground">Rates {summary.rateVersion}</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="border border-foreground/10 p-3">
                    <div className="text-muted-foreground flex items-center gap-1 mb-1">
                        <Activity className="h-3 w-3" /> LLM Calls
                    </div>
                    <div className="text-lg font-mono">{summary.totals.calls}</div>
                </div>
                <div className="border border-foreground/10 p-3">
                    <div className="text-muted-foreground flex items-center gap-1 mb-1">
                        <Cpu className="h-3 w-3" /> Total Tokens
                    </div>
                    <div className="text-lg font-mono">
                        {(summary.totals.inputTokens + summary.totals.outputTokens).toLocaleString()}
                    </div>
                </div>
                <div className="border border-foreground/10 p-3">
                    <div className="text-muted-foreground flex items-center gap-1 mb-1">
                        <Zap className="h-3 w-3" /> Cache Hits
                    </div>
                    <div className="text-lg font-mono">{summary.totals.cacheHits}</div>
                </div>
                <div className="border border-foreground/10 p-3">
                    <div className="text-muted-foreground flex items-center gap-1 mb-1">
                        <Coins className="h-3 w-3" /> Est. Spend
                    </div>
                    <div className="text-lg font-mono">${summary.totals.estimatedCostUsd.toFixed(4)}</div>
                </div>
            </div>

            {summary.byModel.length > 0 && (
                <div className="space-y-1.5 text-xs font-mono">
                    {summary.byModel.slice(0, 5).map((m) => (
                        <div key={`${m.provider}:${m.modelName}`} className="flex items-center justify-between border-b border-foreground/5 pb-1">
                            <span>{m.provider} / {m.modelName}</span>
                            <span className="text-muted-foreground">
                                {m.calls} calls | {(m.inputTokens + m.outputTokens).toLocaleString()} tok | ${m.estimatedCostUsd.toFixed(4)}
                            </span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    )
}
