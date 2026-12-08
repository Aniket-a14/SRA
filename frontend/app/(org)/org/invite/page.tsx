"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2, ShieldAlert } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
import { Loading, panelClass, primaryActionClass, secondaryActionClass } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api";

function AcceptOrgInviteInner() {
    const searchParams = useSearchParams();
    const tokenParam = searchParams.get("token") || "";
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
        if (authLoading) return;
        if (!authToken) {
            const nextUrl = `/org/invite${tokenParam ? `?token=${encodeURIComponent(tokenParam)}` : ""}`;
            router.push(`/auth/login?next=${encodeURIComponent(nextUrl)}`);
            return;
        }
        if (!tokenParam || attemptedTokenRef.current === tokenParam) return;
        attemptedTokenRef.current = tokenParam;

        (async () => {
            setStatus("accepting");
            try {
                const res = await authFetch(ORG_ENDPOINTS.acceptInvite(), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ token: tokenParam }),
                });
                const data = await readApiJson<{ organization: { name: string; slug: string }; membership: { role: string } }>(res);
                if (!mountedRef.current) return;
                setStatus("success");
                setJoinedSlug(data.organization.slug);
                setMessage(`Joined ${data.organization.name} with role ${data.membership.role}.`);
            } catch (err) {
                if (!mountedRef.current) return;
                setStatus("error");
                setMessage(err instanceof Error ? err.message : "Could not accept organization invite");
            }
        })();
    }, [authLoading, authToken, tokenParam, router, authFetch]);

    return (
        <OrgPortalShell title="Invitation" subtitle="Accept your invite to join an organization.">
            <div className={`${panelClass} mx-auto max-w-md space-y-3 p-8 text-center`}>
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                    {!tokenParam || status === "error" ? (
                        <ShieldAlert className="h-5 w-5 text-destructive" />
                    ) : status === "success" ? (
                        <CheckCircle2 className="h-5 w-5 text-green-600" />
                    ) : (
                        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                    )}
                </div>
                {!tokenParam ? (
                    <>
                        <h2 className="text-lg font-medium">Missing invite token</h2>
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
