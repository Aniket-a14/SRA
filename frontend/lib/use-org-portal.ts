"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import type { OrganizationRecord } from "@/types/organization";

export function useOrganizationsList() {
    const { token, isLoading: authLoading } = useAuth();
    const authFetch = useAuthFetch();
    const router = useRouter();
    const [organizations, setOrganizations] = useState<OrganizationRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const hasLoadedRef = useRef(false);

    const refresh = useCallback(async (opts?: { silent?: boolean }) => {
        if (!token) return;
        if (!opts?.silent && !hasLoadedRef.current) {
            setLoading(true);
        }
        setError(null);
        try {
            const res = await authFetch(ORG_ENDPOINTS.list());
            const data = await readApiJson<{ organizations: OrganizationRecord[] }>(res);
            setOrganizations(Array.isArray(data.organizations) ? data.organizations : []);
            hasLoadedRef.current = true;
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to load organizations");
        } finally {
            setLoading(false);
        }
    }, [token, authFetch]);

    useEffect(() => {
        if (authLoading) return;
        if (!token) {
            router.push("/auth/login?next=/org");
            return;
        }
        void Promise.resolve().then(() => refresh());
    }, [authLoading, token, router, refresh]);

    return { organizations, loading, error, refresh };
}

export function useOrganizationDetail(slug: string | undefined) {
    const { token, isLoading: authLoading } = useAuth();
    const authFetch = useAuthFetch();
    const router = useRouter();
    const [organization, setOrganization] = useState<OrganizationRecord | null>(null);
    const [organizations, setOrganizations] = useState<OrganizationRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const loadedSlugRef = useRef<string | undefined>(undefined);

    const refresh = useCallback(async (opts?: { silent?: boolean }) => {
        if (!token || !slug) return;
        // Avoid blanking out active forms/lists when silently refreshing the already-loaded org.
        if (!opts?.silent && loadedSlugRef.current !== slug) {
            setLoading(true);
        }
        setError(null);
        try {
            const [detailRes, listRes] = await Promise.all([
                authFetch(ORG_ENDPOINTS.detail(slug)),
                authFetch(ORG_ENDPOINTS.list()),
            ]);
            const detail = await readApiJson<{ organization: OrganizationRecord }>(detailRes);
            const listData = await readApiJson<{ organizations: OrganizationRecord[] }>(listRes).catch(() => ({ organizations: [] }));
            setOrganization(detail.organization || null);
            setOrganizations(Array.isArray(listData.organizations) ? listData.organizations : []);
            loadedSlugRef.current = slug;
        } catch (err) {
            setError(err instanceof Error ? err.message : "Organization could not be loaded");
        } finally {
            setLoading(false);
        }
    }, [token, slug, authFetch]);

    useEffect(() => {
        if (authLoading) return;
        if (!token) {
            router.push(`/auth/login?next=${encodeURIComponent(slug ? `/org/${slug}` : "/org")}`);
            return;
        }
        void Promise.resolve().then(() => refresh());
    }, [authLoading, token, slug, router, refresh]);

    return { organization, organizations, loading, error, refresh };
}
