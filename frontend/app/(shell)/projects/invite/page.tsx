"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, CheckCircle2, AlertCircle, Users } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { acceptProjectInvite } from "@/lib/projects-api";
import { Button } from "@/components/ui/button";

const PENDING_INVITE_KEY = "sra:pendingInviteToken";

export default function AcceptProjectInvitePage() {
    const router = useRouter();
    const { token, isLoading: authLoading } = useAuth();
    const authFetch = useAuthFetch();

    const [inviteToken, setInviteToken] = useState<string | null>(null);
    const [status, setStatus] = useState<"loading" | "joining" | "success" | "error">("loading");
    const [message, setMessage] = useState("Reading invite link…");
    const [joinedProject, setJoinedProject] = useState<{ id: string; name: string; role: string } | null>(null);

    useEffect(() => {
        if (typeof window === "undefined") return;
        const rawHash = window.location.hash.replace(/^#/, "").trim();
        Promise.resolve().then(() => {
            if (rawHash) {
                try {
                    sessionStorage.setItem(PENDING_INVITE_KEY, rawHash);
                } catch {
                    // ignore sessionStorage quota/privacy issues
                }
                window.history.replaceState(null, "", window.location.pathname + window.location.search);
                setInviteToken(rawHash);
                return;
            }
            try {
                const stored = sessionStorage.getItem(PENDING_INVITE_KEY);
                if (stored) {
                    setInviteToken(stored);
                    return;
                }
            } catch {
                // ignore
            }
            setStatus("error");
            setMessage("This invite link is missing its token. Ask the project owner for a fresh link.");
        });
    }, []);

    useEffect(() => {
        if (authLoading || !inviteToken) return;
        if (!token) {
            router.replace(`/auth/login?next=${encodeURIComponent("/projects/invite")}`);
            return;
        }

        let cancelled = false;

        (async () => {
            setStatus("joining");
            setMessage("Joining project…");
            try {
                const res = await acceptProjectInvite(token, inviteToken, authFetch);
                if (cancelled) return;
                try {
                    sessionStorage.removeItem(PENDING_INVITE_KEY);
                } catch {
                    // ignore
                }
                setJoinedProject({ id: res.projectId, name: res.projectName, role: res.role });
                setStatus("success");
                setMessage(`You are now ${res.role === "OWNER" ? "the owner" : `a ${res.role.toLowerCase()}`} of ${res.projectName}.`);
                setTimeout(() => {
                    if (!cancelled) router.replace(`/projects/${res.projectId}`);
                }, 900);
            } catch (err) {
                if (cancelled) return;
                try {
                    sessionStorage.removeItem(PENDING_INVITE_KEY);
                } catch {
                    // ignore
                }
                setStatus("error");
                setMessage(err instanceof Error ? err.message : "Could not accept this invite.");
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [authLoading, token, inviteToken, authFetch, router]);

    return (
        <div className="min-h-[70vh] flex items-center justify-center px-4">
            <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 text-center space-y-4 shadow-sm">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                    {status === "loading" || status === "joining" ? (
                        <Loader2 className="h-5 w-5 animate-spin text-foreground" />
                    ) : status === "success" ? (
                        <CheckCircle2 className="h-6 w-6 text-emerald-600" />
                    ) : (
                        <AlertCircle className="h-6 w-6 text-destructive" />
                    )}
                </div>

                <div className="space-y-1">
                    <h1 className="text-lg font-semibold flex items-center justify-center gap-2">
                        <Users className="h-4 w-4 text-muted-foreground" />
                        Project Invitation
                    </h1>
                    <p className="text-sm text-muted-foreground">{message}</p>
                </div>

                {status === "success" && joinedProject && (
                    <Button onClick={() => router.push(`/projects/${joinedProject.id}`)} className="w-full rounded-full">
                        Open {joinedProject.name}
                    </Button>
                )}

                {status === "error" && (
                    <Button variant="outline" onClick={() => router.push("/projects")} className="w-full rounded-full">
                        Go to Projects
                    </Button>
                )}
            </div>
        </div>
    );
}
