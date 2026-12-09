"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import type { OrganizationRecord } from "@/types/organization";

const ORG_SWR_CONFIG = {
    keepPreviousData: true,
    dedupingInterval: 10_000,
    revalidateOnFocus: false,
    shouldRetryOnError: false,
};

export function useOrgQuery<T>(url: string | null) {
    const { token } = useAuth();
    const authFetch = useAuthFetch();
    const fetcher = useMemo(
        () => async ([reqUrl]: readonly [string, string]) => {
            const res = await authFetch(reqUrl);
            return readApiJson<T>(res);
        },
        [authFetch]
    );
    const key = token && url ? ([url, token] as const) : null;
    return useSWR<T>(key, fetcher, ORG_SWR_CONFIG);
}

export function useOrganizationsList() {
    const { token, isLoading: authLoading } = useAuth();
    const router = useRouter();
    const { data, error: swrError, isLoading, mutate } = useOrgQuery<{ organizations: OrganizationRecord[] }>(
        token ? ORG_ENDPOINTS.list() : null
    );

    useEffect(() => {
        if (authLoading) return;
        if (!token) {
            router.push("/auth/login?next=/org");
        }
    }, [authLoading, token, router]);

    const refresh = useCallback(async (opts?: { silent?: boolean }) => {
        void opts;
        await mutate();
    }, [mutate]);

    return {
        organizations: Array.isArray(data?.organizations) ? data.organizations : [],
        loading: Boolean(token && isLoading && !data),
        error: swrError instanceof Error ? swrError.message : null,
        refresh,
    };
}

export function useOrganizationDetail(slug: string | undefined) {
    const { token, isLoading: authLoading } = useAuth();
    const authFetch = useAuthFetch();
    const router = useRouter();

    const detailFetcher = useMemo(
        () => async ([detailUrl]: readonly [string, string]) => {
            const res = await authFetch(detailUrl);
            return readApiJson<{ organization: OrganizationRecord }>(res);
        },
        [authFetch]
    );

    const detailKey = token && slug ? ([ORG_ENDPOINTS.detail(slug), token] as const) : null;
    const {
        data: detailData,
        error: detailError,
        isLoading: detailLoading,
        mutate: mutateDetail,
    } = useSWR<{ organization: OrganizationRecord }>(detailKey, detailFetcher, ORG_SWR_CONFIG);

    const {
        data: listData,
        mutate: mutateList,
    } = useOrgQuery<{ organizations: OrganizationRecord[] }>(token ? ORG_ENDPOINTS.list() : null);

    useEffect(() => {
        if (authLoading) return;
        if (!token) {
            router.push(`/auth/login?next=${encodeURIComponent(slug ? `/org/${slug}` : "/org")}`);
        }
    }, [authLoading, token, slug, router]);

    const refresh = useCallback(async (opts?: { silent?: boolean }) => {
        void opts;
        await Promise.all([mutateDetail(), mutateList()]);
    }, [mutateDetail, mutateList]);

    const organizations = Array.isArray(listData?.organizations) ? listData.organizations : [];
    const organization = detailData?.organization || null;

    return {
        organization,
        organizations,
        loading: Boolean(token && slug && detailLoading && !organization),
        error: detailError instanceof Error ? detailError.message : null,
        refresh,
    };
}
