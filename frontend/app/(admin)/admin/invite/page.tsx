"use client";

import React, { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Loading, panelClass } from "@/components/org/ui";
import { ADMIN_ENDPOINTS } from "@/lib/admin-api";
import { readApiJson } from "@/lib/org-api";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";

function AdminInviteInner() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const tokenParam = searchParams.get("token") || "";
    const { user, token, isLoading, refreshProfile } = useAuth();
    const authFetch = useAuthFetch();
    const [accepting, setAccepting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    if (isLoading) {
        return <Loading label="Checking session" />;
    }

    const nextUrl = `/admin/invite${tokenParam ? `?token=${encodeURIComponent(tokenParam)}` : ""}`;

    const handleAccept = async () => {
        if (!tokenParam) {
            setError("Missing invitation token.");
            return;
        }
        setAccepting(true);
        setError(null);
        try {
            const res = await authFetch(ADMIN_ENDPOINTS.acceptInvite(), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token: tokenParam }),
            });
            await readApiJson(res);
            await refreshProfile();
            toast.success("Super Admin access activated");
            router.replace("/admin");
        } catch (err) {
            setError(err instanceof Error ? err.message : "Could not accept invitation");
        } finally {
            setAccepting(false);
        }
    };

    return (
        <div className="flex min-h-screen items-center justify-center bg-background px-4">
            <div className={`${panelClass} w-full max-w-md space-y-5 p-6`}>
                <div className="flex items-center gap-2.5">
                    <ShieldCheck className="h-5 w-5 text-amber-500" />
                    <h1 className="text-lg font-medium">Super Admin Invitation</h1>
                </div>

                {!tokenParam ? (
                    <p className="text-sm text-destructive">No invitation token found in this link.</p>
                ) : !token || !user ? (
                    <div className="space-y-4">
                        <p className="text-sm text-muted-foreground">
                            Sign in with the email address this Super Admin invitation was issued to before accepting.
                        </p>
                        <Button className="w-full" asChild>
                            <Link href={`/auth/login?next=${encodeURIComponent(nextUrl)}`}>
                                Sign in to continue
                            </Link>
                        </Button>
                    </div>
                ) : (
                    <div className="space-y-4">
                        <p className="text-sm text-muted-foreground">
                            Signed in as <strong className="text-foreground">{user.email}</strong>. Accepting unlocks operational telemetry inside{" "}
                            <code className="font-mono">/admin</code> (zero end-user content or secret exposure).
                        </p>
                        {error && <p className="text-sm text-destructive">{error}</p>}
                        <Button type="button" className="w-full" disabled={accepting} onClick={handleAccept}>
                            {accepting ? "Activating..." : "Accept Super Admin Access"}
                        </Button>
                    </div>
                )}
            </div>
        </div>
    );
}

export default function AdminInviteAcceptPage() {
    return (
        <Suspense fallback={<Loading label="Loading invitation" />}>
            <AdminInviteInner />
        </Suspense>
    );
}
