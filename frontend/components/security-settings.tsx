"use client"
import { useState, useEffect, useCallback } from "react"
import { useAuth } from "@/lib/auth-context"
import { useAuthFetch } from "@/lib/hooks"
import { Button } from "@/components/ui/button"
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Laptop, Smartphone, Globe, Clock, ShieldAlert } from "lucide-react"
import { formatRelative } from "@/lib/format-date"
import { toast } from "sonner"
import { UAParser } from "ua-parser-js"

interface Session {
    id: string
    userAgent: string | null
    ipAddress: string | null
    location: string | null
    isCurrent?: boolean
    lastUsedAt: string
    createdAt: string
    expiresAt: string
}

export function SecuritySettings() {
    const { token, isLoading: authLoading, logout } = useAuth()
    const authFetch = useAuthFetch()
    const [sessions, setSessions] = useState<Session[]>([])
    const [isLoading, setIsLoading] = useState(true)

    const fetchSessions = useCallback(async () => {
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/auth/sessions`)
            if (res.ok) {
                const data = await res.json()
                setSessions(data)
            }
        } catch (error) {
            console.error(error)
        } finally {
            setIsLoading(false)
        }
    }, [authFetch])

    useEffect(() => {
        let isMounted = true;
        if (!token) {
            if (!authLoading) Promise.resolve().then(() => { if (isMounted) setIsLoading(false); });
            return () => { isMounted = false; };
        }
        if (isMounted) {
            Promise.resolve().then(() => {
                if (isMounted) fetchSessions();
            });
        }
        return () => { isMounted = false; };
    }, [token, authLoading, fetchSessions])

    const revokeSession = async (sessionId: string, isCurrent?: boolean) => {
        try {
            const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/auth/sessions/${sessionId}`, {
                method: "DELETE"
            })
            if (res.ok) {
                toast.success("Session revoked")
                // Revoking the session you're on right now leaves the client holding a
                // token the server no longer honors — clear local auth state and sign
                // out instead of just dropping it from the list, matching what the
                // confirm dialog told the user would happen.
                if (isCurrent) {
                    await logout()
                    return
                }
                setSessions(prev => prev.filter(s => s.id !== sessionId))
            } else {
                toast.error("Failed to revoke session")
            }
        } catch {
            toast.error("Error revoking session")
        }
    }

    const getIcon = (ua: string | null) => {
        if (!ua) return <Globe className="h-5 w-5" />
        const parser = new UAParser(ua)
        const device = parser.getDevice()
        if (device.type === "mobile" || device.type === "tablet") return <Smartphone className="h-5 w-5" />
        return <Laptop className="h-5 w-5" />
    }

    const getDeviceName = (ua: string | null) => {
        if (!ua) return "Unknown device";
        const parser = new UAParser(ua);
        const browser = parser.getBrowser();
        const os = parser.getOS();
        const device = parser.getDevice();

        const browserName = browser.name || "Unknown browser";
        const osName = os.name || "Unknown OS";

        let deviceName = `${browserName} on ${osName}`;
        if (device.vendor && device.model) {
            deviceName = `${device.vendor} ${device.model} - ${deviceName}`;
        }
        return deviceName;
    }

    if (isLoading) return <div className="text-sm text-muted-foreground">Loading security settings...</div>

    return (
        <div className="border border-foreground/10 p-6">
            <h3 className="flex items-center gap-2 font-medium mb-1">
                <ShieldAlert className="h-4 w-4" />
                Active sessions
            </h3>
            <p className="text-sm text-muted-foreground mb-6">
                Manage devices and browsers currently signed in to your account.
            </p>

            <div className="space-y-3">
                {sessions.length === 0 && (
                    <div className="text-muted-foreground text-sm">No active sessions found.</div>
                )}
                {sessions.map((session) => (
                    <div key={session.id} className="flex min-w-0 flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between p-4 border border-foreground/10">
                        <div className="flex w-full min-w-0 items-center gap-4 sm:w-auto">
                            <div className="p-2 border border-foreground/10 shrink-0">
                                {getIcon(session.userAgent)}
                            </div>
                            <div className="space-y-1 min-w-0">
                                <div className="font-medium text-sm flex flex-wrap items-center gap-2">
                                    {session.ipAddress || "Unknown IP"}
                                    <span className="text-muted-foreground hidden sm:inline">•</span>
                                    <span className="text-muted-foreground">{session.location || "Unknown location"}</span>
                                    {session.isCurrent && (
                                        <span className="bg-green-500/10 text-green-600 text-[10px] px-2 py-0.5 rounded-full border border-green-500/20 font-medium shrink-0">
                                            Active now
                                        </span>
                                    )}
                                </div>
                                <div className="text-xs text-muted-foreground flex items-center gap-1">
                                    <Clock className="h-3 w-3" />
                                    {session.isCurrent ? (
                                        <span className="text-green-600 font-medium">Active now</span>
                                    ) : (
                                        <span>Last active {formatRelative(session.lastUsedAt)}</span>
                                    )}
                                </div>
                                <div className="text-xs text-muted-foreground truncate max-w-[200px] sm:max-w-[300px]">
                                    {getDeviceName(session.userAgent)}
                                </div>
                            </div>
                        </div>
                        <AlertDialog>
                            <AlertDialogTrigger asChild>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    className="shrink-0 self-end rounded-full text-destructive hover:text-destructive sm:self-center"
                                >
                                    Revoke
                                </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                                <AlertDialogHeader>
                                    <AlertDialogTitle>Revoke this session?</AlertDialogTitle>
                                    <AlertDialogDescription>
                                        {session.isCurrent
                                            ? "This is your current session — revoking it will sign you out immediately."
                                            : "That device will be signed out immediately and will need to log in again."}
                                    </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                                    <AlertDialogAction onClick={() => revokeSession(session.id, session.isCurrent)} className="bg-destructive hover:bg-destructive/90">Revoke</AlertDialogAction>
                                </AlertDialogFooter>
                            </AlertDialogContent>
                        </AlertDialog>
                    </div>
                ))}
            </div>
        </div>
    )
}
