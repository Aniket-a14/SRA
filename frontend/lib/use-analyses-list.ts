"use client";

import { useMemo } from "react";
import useSWR, { type SWRConfiguration } from "swr";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { createAuthFetcher, swrOptions } from "@/lib/swr-utils";
import { isActiveAnalysisStatus } from "@/lib/analysis-run-state";

export interface BaseAnalysisListItem {
    id: string;
    createdAt: string;
    status?: string;
}

export function useAnalysesList<T extends BaseAnalysisListItem = BaseAnalysisListItem>(options?: {
    enabled?: boolean;
    activePollIntervalMs?: number;
    enablePolling?: boolean;
    config?: SWRConfiguration;
}) {
    const { token } = useAuth();
    const authFetch = useAuthFetch();
    const swrFetcher = useMemo(() => createAuthFetcher(authFetch), [authFetch]);

    const enabled = options?.enabled ?? true;
    const enablePolling = options?.enablePolling ?? true;
    const activePollIntervalMs = options?.activePollIntervalMs ?? 3000;

    const swrKey = useMemo(() => {
        if (!token || !enabled) return null;
        return [`${process.env.NEXT_PUBLIC_BACKEND_URL}/analyze`, token] as const;
    }, [token, enabled]);

    const swr = useSWR<T[]>(swrKey, swrFetcher, {
        ...swrOptions,
        dedupingInterval: 5000,
        refreshInterval: enablePolling
            ? (latestData) => {
                  const list = Array.isArray(latestData) ? latestData : [];
                  return list.some((item) => isActiveAnalysisStatus(item?.status))
                      ? activePollIntervalMs
                      : 0;
              }
            : 0,
        ...options?.config,
    });

    const items = useMemo(
        () => (Array.isArray(swr.data) ? swr.data : []),
        [swr.data],
    );

    return {
        ...swr,
        swrKey,
        items,
    };
}
