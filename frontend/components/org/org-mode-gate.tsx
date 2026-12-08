"use client";

/**
 * Keeps organization pages to sessions that signed in to the organization portal and belong to
 * an organization. Accepting an invite is how a membership starts, so that page stays open.
 */
import React, { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loading } from "@/components/org/ui";
import { readAccountMode, writeAccountMode } from "@/lib/account-mode";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";
import type { OrganizationRecord } from "@/types/organization";

export function OrgModeGate({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const router = useRouter();
    const { token, isLoading } = useAuth();
    const authFetch = useAuthFetch();
    const [allowed, setAllowed] = useState(false);
    const isInvite = pathname === "/org/invite";

    useEffect(() => {
        if (allowed || isInvite || isLoading || !token) return;
        let active = true;
        const sendToStudio = () => {
            writeAccountMode("studio");
            toast.info("To open an organization, sign in on the Organization tab.", { id: "org-gate" });
            router.replace("/projects");
        };

        if (readAccountMode() === "studio") {
            sendToStudio();
            return;
        }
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
    }, [allowed, isInvite, isLoading, token, authFetch, router]);

    // Signed out: the page itself sends the visitor to sign in.
    if (allowed || isInvite || (!isLoading && !token)) return <>{children}</>;
    return <Loading label="Opening organization" />;
}
