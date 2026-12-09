"use client";

/**
 * Guards organization pages: requires the signed-in user to belong to at least one
 * organization. Dual-workspace accounts (personal + org) seamlessly switch into
 * organization mode here without signing out; accounts with zero organizations are
 * routed back to Studio, while invite acceptance remains open.
 */
import React, { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loading } from "@/components/org/ui";
import { writeAccountMode } from "@/lib/account-mode";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import type { OrganizationRecord } from "@/types/organization";

export function OrgModeGate({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const router = useRouter();
    const { user, token, isLoading } = useAuth();
    const authFetch = useAuthFetch();
    const [allowed, setAllowed] = useState(false);
    const isInvite = pathname === "/org/invite";
    const isDirectory = pathname === "/org";
    const isSuperAdmin = Boolean(user?.capabilities?.isSuperAdmin);
    const hasKnownOrgMembership = (user?.capabilities?.orgCount ?? 0) > 0;
    const bypassMembershipCheck = isInvite || isDirectory || isSuperAdmin || hasKnownOrgMembership;

    useEffect(() => {
        if (hasKnownOrgMembership && !isInvite && !isDirectory) {
            writeAccountMode("organization");
        }
    }, [hasKnownOrgMembership, isInvite, isDirectory]);

    useEffect(() => {
        if (allowed || bypassMembershipCheck || isLoading || !token) return;
        let active = true;
        const sendToStudio = () => {
            writeAccountMode("studio");
            toast.info("Join or create an organization first to open the Organization workspace.", { id: "org-gate" });
            router.replace("/projects");
        };

        authFetch(ORG_ENDPOINTS.list())
            .then((res) => readApiJson<{ organizations: OrganizationRecord[] }>(res))
            .then((data) => {
                if (!active) return;
                // Only a definite "none" turns the visitor away, not a reply that cannot be read.
                if (Array.isArray(data.organizations) && data.organizations.length === 0) {
                    sendToStudio();
                    return;
                }
                writeAccountMode("organization");
                setAllowed(true);
            })
            // The membership could not be checked. The page reports its own errors, and the
            // server still refuses anything this account may not see.
            .catch(() => active && setAllowed(true));
        return () => {
            active = false;
        };
    }, [allowed, bypassMembershipCheck, isLoading, token, authFetch, router]);

    // Signed out: the page itself sends the visitor to sign in.
    if (allowed || bypassMembershipCheck || (!isLoading && !token)) return <>{children}</>;
    return <Loading label="Opening organization" />;
}
