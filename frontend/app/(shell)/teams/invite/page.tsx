"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2, LogOut, RotateCw, Users } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useAuthFetch } from "@/lib/hooks";
import { acceptTeamInvite } from "@/lib/teams-api";
import { useWorkspace } from "@/lib/workspace-context";
import { Button } from "@/components/ui/button";

const PENDING_TEAM_INVITE_KEY = "sra:pendingTeamInvite";
const TOKEN_TTL_MS = 30 * 60 * 1000;

interface StoredInvite {
    token: string;
    expiresAt: number;
}

export default function AcceptTeamInvitePage() {
    const router = useRouter();
    const { token, user, isLoading: authLoading, logout } = useAuth();
    const { selectTeamWorkspace, refreshWorkspaceData } = useWorkspace();
    const authFetch = useAuthFetch();

    const [inviteToken, setInviteToken] = useState<string | null>(null);
    const [status, setStatus] = useState<"loading" | "joining" | "success" | "error" | "email_mismatch">("loading");
    const [message, setMessage] = useState("Reading team invite link...");
    const [joinedTeam, setJoinedTeam] = useState<{ id: string; name: string; role: string } | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (typeof window === "undefined") return;
        const rawHash = window.location.hash.replace(/^#/, "").trim();
        Promise.resolve().then(() => {
            if (rawHash) {
                let saved = false;
                try {
                    const record: StoredInvite = { token: rawHash, expiresAt: Date.now() + TOKEN_TTL_MS };
                    window.sessionStorage.setItem(PENDING_TEAM_INVITE_KEY, JSON.stringify(record));
                    saved = true;
                } catch {
                    saved = false;
                }
                // Only scrub the fragment once stored safely; otherwise keep it in memory for this mount.
                if (saved) {
                    window.history.replaceState(null, "", window.location.pathname + window.location.search);
                }
                setInviteToken(rawHash);
                return;
            }
            try {
                const raw = window.sessionStorage.getItem(PENDING_TEAM_INVITE_KEY);
                if (raw) {
                    const parsed = JSON.parse(raw) as Partial<StoredInvite>;
                    if (typeof parsed.token === "string" && (!parsed.expiresAt || parsed.expiresAt > Date.now())) {
                        setInviteToken(parsed.token);
                        return;
                    }
                    window.sessionStorage.removeItem(PENDING_TEAM_INVITE_KEY);
                }
            } catch {
                // Ignore sessionStorage errors.
            }
            setStatus("error");
            setMessage("This team invite link is missing its token. Ask a team administrator for a fresh invite.");
        });
    }, []);

    useEffect(() => {
        if (authLoading || !inviteToken) return;
        if (!token) {
            try {
                window.sessionStorage.setItem("sra:postAuthNext", "/teams/invite");
            } catch {
                // Ignore storage errors.
            }
            router.replace(`/auth/login?next=${encodeURIComponent("/teams/invite")}`);
            return;
        }

        let cancelled = false;
        Promise.resolve().then(async () => {
            if (cancelled) return;
            setStatus("joining");
            setMessage("Joining team workspace...");
            try {
                const res = await acceptTeamInvite(token, inviteToken, authFetch);
                if (cancelled) return;
                try {
                    window.sessionStorage.removeItem(PENDING_TEAM_INVITE_KEY);
                } catch {
                    // ignore
                }
                await refreshWorkspaceData();
                selectTeamWorkspace(res.teamId);
                setJoinedTeam({ id: res.teamId, name: res.teamName, role: res.role });
                setStatus("success");
                setMessage(
                    `You are now ${res.role === "OWNER" ? "the owner" : `a ${res.role.toLowerCase()}`} of ${res.teamName}.`,
                );
                setTimeout(() => {
                    if (!cancelled) router.replace(`/teams/${res.teamId}`);
                }, 900);
            } catch (err) {
                if (cancelled) return;
                const statusCode = (err as { status?: number; code?: string } | undefined)?.status;
                const code = (err as { code?: string } | undefined)?.code;
                const errMsg = err instanceof Error ? err.message : "Could not accept this team invite.";
                if (statusCode === 403 && code === "EMAIL_MISMATCH") {
                    setStatus("email_mismatch");
                    setMessage(errMsg);
                    return;
                }
                if (statusCode && [404, 409, 410].includes(statusCode)) {
                    try {
                        window.sessionStorage.removeItem(PENDING_TEAM_INVITE_KEY);
                    } catch {
                        // ignore
                    }
                }
                setStatus("error");
                setMessage(errMsg);
            }
        });

        return () => {
            cancelled = true;
        };
    }, [authLoading, inviteToken, token, authFetch, router, selectTeamWorkspace, refreshWorkspaceData, attempt]);

    return (
        <div className="flex min-h-[70vh] items-center justify-center px-4">
            <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 text-center space-y-4 shadow-sm">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                    {(status === "loading" || status === "joining") && (
                        <Loader2 className="h-5 w-5 animate-spin text-primary" />
                    )}
                    {status === "success" && <CheckCircle2 className="h-5 w-5 text-emerald-500" />}
                    {(status === "error" || status === "email_mismatch") && (
                        <AlertCircle className="h-5 w-5 text-destructive" />
                    )}
                </div>
                <div className="space-y-1">
                    <h1 className="text-lg font-semibold flex items-center justify-center gap-2">
                        <Users className="h-4 w-4 text-muted-foreground" />
                        Team Invitation
                    </h1>
                    <p className="text-sm text-muted-foreground">{message}</p>
                    {status === "email_mismatch" && user?.email && (
                        <p className="text-xs text-muted-foreground pt-1">
                            Currently signed in as <strong>{user.email}</strong>.
                        </p>
                    )}
                </div>

                {status === "success" && joinedTeam && (
                    <Button onClick={() => router.replace(`/teams/${joinedTeam.id}`)} className="w-full">
                        Open {joinedTeam.name}
                    </Button>
                )}

                {status === "email_mismatch" && (
                    <div className="flex flex-col gap-2">
                        <Button
                            variant="outline"
                            onClick={() => {
                                logout();
                                router.replace(`/auth/login?next=${encodeURIComponent("/teams/invite")}`);
                            }}
                            className="w-full gap-2"
                        >
                            <LogOut className="h-4 w-4" /> Sign out & switch account
                        </Button>
                    </div>
                )}

                {status === "error" && (
                    <div className="flex flex-col gap-2">
                        {inviteToken && (
                            <Button onClick={() => setAttempt((a) => a + 1)} className="w-full gap-2">
                                <RotateCw className="h-4 w-4" /> Retry
                            </Button>
                        )}
                        <Button variant="outline" onClick={() => router.replace("/teams")} className="w-full">
                            Back to teams
                        </Button>
                    </div>
                )}
            </div>
        </div>
    );
}
