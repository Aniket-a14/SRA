"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2, ShieldAlert } from "lucide-react";
import { OrgPortalShell } from "@/components/org/org-portal-shell";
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
        <OrgPortalShell title="Organization Invitation" subtitle="Verify and accept your enterprise access grant">
            <div className="max-w-lg mx-auto org-card p-6 space-y-4 text-center">
                {!tokenParam ? (
                    <>
                        <ShieldAlert className="w-8 h-8 mx-auto text-[var(--org-warn)]" />
                        <h2 className="text-sm font-semibold">Missing invite token</h2>
                        <p className="text-xs text-[var(--org-ink-muted)]">Check the link shared by your organization administrator.</p>
                    </>
                ) : status === "accepting" || status === "idle" ? (
                    <>
                        <Loader2 className="w-7 h-7 mx-auto animate-spin text-[var(--org-accent)]" />
                        <p className="text-xs text-[var(--org-ink-muted)]">Verifying invite credentials...</p>
                    </>
                ) : status === "success" ? (
                    <>
                        <CheckCircle2 className="w-8 h-8 mx-auto text-[var(--org-teal)]" />
                        <h2 className="text-sm font-semibold">Invitation Accepted</h2>
                        <p className="text-xs text-[var(--org-ink-muted)]">{message}</p>
                        <Link
                            href={joinedSlug ? `/org/${joinedSlug}` : "/org"}
                            className="inline-flex items-center px-4 py-2 rounded text-xs font-semibold bg-[var(--org-accent)] text-white"
                        >
                            Enter Organization Cockpit
                        </Link>
                    </>
                ) : (
                    <>
                        <ShieldAlert className="w-8 h-8 mx-auto text-[var(--org-danger)]" />
                        <h2 className="text-sm font-semibold">Invitation Error</h2>
                        <p className="text-xs text-[var(--org-danger)]">{message}</p>
                        <Link href="/org" className="text-xs font-medium text-[var(--org-accent)] underline">
                            Return to Organizations
                        </Link>
                    </>
                )}
            </div>
        </OrgPortalShell>
    );
}

export default function AcceptOrgInvitePage() {
    return (
        <Suspense fallback={<div className="p-8 text-xs">Loading invite...</div>}>
            <AcceptOrgInviteInner />
        </Suspense>
    );
}
