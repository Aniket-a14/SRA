"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useAuth } from "@/lib/auth-context"
import { toast } from "sonner"
import { AlertTriangle } from "lucide-react"
import { useRevalidateOnRestore } from "@/lib/hooks";
import { useAnalysesList } from "@/lib/use-analyses-list";
import { useWorkspaceAnalyses } from "@/lib/use-workspace-analyses";
import { useWorkspace } from "@/lib/workspace-context";

import { AnalysisHistory } from "@/components/analysis-history"
import { Skeleton } from "@/components/ui/skeleton"
import { EmptyState } from "@/components/ui/empty-state"
import { ContinueWorkingCard } from "@/components/continue-working-card"

type AnalysisHistoryItem = {
    id: string
    createdAt: string
    inputText: string
    inputPreview: string
    version?: number
    title?: string
    projectId?: string | null
}

export default function AnalysisPage() {
    const router = useRouter()
    const { user, token, isLoading: authLoading } = useAuth()

    const { data: historyData, items: history, error, mutate, swrKey } = useAnalysesList<AnalysisHistoryItem>({
        activePollIntervalMs: 3000,
    });

    const { activeTeam } = useWorkspace()
    const visible = useWorkspaceAnalyses(history)

    // The list shows statuses that change while the tab is away; refetch on bfcache restore.
    useRevalidateOnRestore(() => { mutate(); }, !!swrKey);

    const isLoading = !historyData && !error && (authLoading || Boolean(swrKey));

    useEffect(() => {
        if (!authLoading && (!user || !token)) {
            router.push("/auth/login")
        }
    }, [user, token, authLoading, router])

    useEffect(() => {
        if (error) toast.error("Couldn't load your analyses. Please try again.");
    }, [error]);

    if (authLoading || isLoading) {
        return (
            <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-10 py-8 sm:py-12">
                <div className="flex flex-col gap-2 mb-8">
                    <Skeleton className="h-9 w-56" />
                    <Skeleton className="h-4 w-72" />
                </div>
                <div className="relative border-l-2 border-muted ml-4 sm:ml-6 space-y-6 pl-6 sm:pl-8 py-2">
                    {Array.from({ length: 4 }).map((_, i) => (
                        <div key={i} className="rounded-xl border border-border/50 bg-card/40 p-5 space-y-3">
                            <div className="flex items-center gap-2">
                                <Skeleton className="h-6 w-10 rounded-full" />
                                <Skeleton className="h-5 w-1/2" />
                            </div>
                            <Skeleton className="h-4 w-full" />
                            <Skeleton className="h-4 w-4/5" />
                        </div>
                    ))}
                </div>
            </div>
        )
    }

    return (
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-10 py-8 sm:py-12">
            <div className="flex flex-col gap-2 mb-8">
                <h1 className="text-2xl sm:text-3xl lg:text-4xl font-display tracking-tight">{activeTeam ? `${activeTeam.name} Analyses` : "My Analyses"}</h1>
                <p className="text-muted-foreground">
                    {activeTeam ? "Requirements analyses in this team's projects." : "View and manage your previous requirements analyses."}
                </p>
            </div>

            {error ? (
                <EmptyState
                    variant="error"
                    icon={AlertTriangle}
                    heading="Couldn't load your analyses"
                    description="Something went wrong while fetching your analysis history."
                    cta={{ label: "Retry", onClick: () => mutate() }}
                />
            ) : (
                <>
                    <ContinueWorkingCard analyses={visible} />
                    <AnalysisHistory items={visible} />
                </>
            )}
        </div>
    )
}
