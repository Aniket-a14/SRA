"use client";

import { useCallback, useEffect, useState } from "react";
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

    const refresh = useCallback(async () => {
        if (!token) return;
        setLoading(true);
        setError(null);
        try {
            const res = await authFetch(ORG_ENDPOINTS.list());
            const data = await readApiJson<{ organizations: OrganizationRecord[] }>(res);
            setOrganizations(Array.isArray(data.organizations) ? data.organizations : []);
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

    const refresh = useCallback(async () => {
        if (!token || !slug) return;
        setLoading(true);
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
