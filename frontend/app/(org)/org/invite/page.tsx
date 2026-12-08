"use client";

import { roleLabel } from "@/lib/utils";
import React, { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2, ShieldAlert } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Loading, panelClass, primaryActionClass, secondaryActionClass } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { writeAccountMode } from "@/lib/account-mode";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";

const PENDING_ORG_INVITE_KEY = "sra:pendingOrgInvite";
const TOKEN_TTL_MS = 30 * 60 * 1000;

/**
 * The token from the link, or the one saved before a sign-in redirect. Links carry it in the
 * fragment so it never reaches a server log; `?token=` links already sent still work.
 */
function readInviteToken(queryToken: string): string {
    const fromLink = window.location.hash.replace(/^#/, "").replace(/^token=/, "").trim() || queryToken;
    try {
        if (fromLink) {
            window.sessionStorage.setItem(
                PENDING_ORG_INVITE_KEY,
                JSON.stringify({ token: fromLink, expiresAt: Date.now() + TOKEN_TTL_MS })
            );
            // Scrubbed only once it is stored, so a storage failure cannot lose the invite.
            window.history.replaceState(null, "", window.location.pathname);
            return fromLink;
        }
        const saved = JSON.parse(window.sessionStorage.getItem(PENDING_ORG_INVITE_KEY) || "null");
        return saved?.expiresAt > Date.now() ? String(saved.token) : "";
    } catch {
        return fromLink;
    }
}

function AcceptOrgInviteInner() {
    const searchParams = useSearchParams();
    const queryToken = searchParams.get("token") || "";
    // null until the browser location has been read.
    const [inviteToken, setInviteToken] = useState<string | null>(null);
    const router = useRouter();
    const { token: authToken, isLoading: authLoading } = useAuth();
    const authFetch = useAuthFetch();
    const [status, setStatus] = useState<"idle" | "accepting" | "success" | "error">("idle");
    const [message, setMessage] = useState<string>("");
    const [joinedSlug, setJoinedSlug] = useState<string | null>(null);
    const mountedRef = useRef(true);
    const attemptedTokenRef = useRef<string | null>(null);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    useEffect(() => {
        Promise.resolve().then(() => {
            if (mountedRef.current) setInviteToken((current) => current || readInviteToken(queryToken));
        });
    }, [queryToken]);

    useEffect(() => {
        if (authLoading || inviteToken === null) return;
        if (!authToken) {
            router.push(`/auth/login?next=${encodeURIComponent("/org/invite")}`);
            return;
        }
        if (!inviteToken || attemptedTokenRef.current === inviteToken) return;
        attemptedTokenRef.current = inviteToken;

        (async () => {
            setStatus("accepting");
            try {
                const res = await authFetch(ORG_ENDPOINTS.acceptInvite(), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ token: inviteToken }),
                });
                const data = await readApiJson<{ organization: { name: string; slug: string }; membership: { role: string } }>(res);
                if (!mountedRef.current) return;
                window.sessionStorage.removeItem(PENDING_ORG_INVITE_KEY);
                writeAccountMode("organization");
                setStatus("success");
                setJoinedSlug(data.organization.slug);
                setMessage(`Joined ${data.organization.name} with the ${roleLabel(data.membership.role)} role.`);
            } catch (err) {
                if (!mountedRef.current) return;
                setStatus("error");
                setMessage(err instanceof Error ? err.message : "Could not accept organization invite");
            }
        })();
    }, [authLoading, authToken, inviteToken, router, authFetch]);

    return (
        <OrgPortalShell title="Invitation" subtitle="Accept your invite to join an organization.">
            <div className={`${panelClass} mx-auto max-w-md space-y-3 p-8 text-center`}>
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                    {inviteToken === "" || status === "error" ? (
                        <ShieldAlert className="h-5 w-5 text-destructive" />
                    ) : status === "success" ? (
                        <CheckCircle2 className="h-5 w-5 text-green-600" />
                    ) : (
                        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                    )}
                </div>
                {inviteToken === "" ? (
                    <>
                        <h2 className="text-lg font-medium">This invite link is incomplete</h2>
                        <p className="text-sm text-muted-foreground">Check the link your organization administrator sent you.</p>
                    </>
                ) : status === "accepting" || status === "idle" ? (
                    <p className="text-sm text-muted-foreground">Verifying invite credentials...</p>
                ) : status === "success" ? (
                    <>
                        <h2 className="text-lg font-medium">Invitation Accepted</h2>
                        <p className="text-sm text-muted-foreground">{message}</p>
                        <Button asChild className={primaryActionClass}>
                            <Link href={joinedSlug ? `/org/${joinedSlug}` : "/org"}>Open organization</Link>
                        </Button>
                    </>
                ) : (
                    <>
                        <h2 className="text-lg font-medium">Invitation Error</h2>
                        <p className="text-sm text-destructive">{message}</p>
                        <Button asChild variant="outline" className={secondaryActionClass}>
                            <Link href="/org">Back to organizations</Link>
                        </Button>
                    </>
                )}
            </div>
        </OrgPortalShell>
    );
}

export default function AcceptOrgInvitePage() {
    return (
        <Suspense fallback={<div className="p-8"><Loading label="Loading invite" /></div>}>
            <AcceptOrgInviteInner />
        </Suspense>
    );
}
