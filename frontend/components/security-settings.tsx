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
import { groupSessions, type Session, type SessionGroup } from "@/lib/session-groups"

/** Devices shown before "Show more": enough to spot a stranger without burying the page. */
const VISIBLE_DEVICES = 5
/** The most session IDs the API takes in one request. */
const REVOKE_BATCH = 500

export function SecuritySettings() {
    const { token, isLoading: authLoading, logout } = useAuth()
    const authFetch = useAuthFetch()
    const [sessions, setSessions] = useState<Session[]>([])
    const [isLoading, setIsLoading] = useState(true)
    const [showAll, setShowAll] = useState(false)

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

    const signOut = async (targets: Session[]) => {
        const sessionIds = targets.map((session) => session.id)
        try {
            for (let at = 0; at < sessionIds.length; at += REVOKE_BATCH) {
                const res = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/auth/sessions/revoke`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ sessionIds: sessionIds.slice(at, at + REVOKE_BATCH) })
                })
                if (!res.ok) {
                    toast.error("Could not sign out. Please try again.")
                    await fetchSessions()
                    return
                }
            }
            toast.success("Signed out")
            // Ending the session you're on right now leaves the client holding a token the
            // server no longer honors — clear local auth state and sign out instead of just
            // dropping it from the list, matching what the confirm dialog said would happen.
            if (targets.some((session) => session.isCurrent)) {
                await logout()
                return
            }
            setSessions(prev => prev.filter(s => !sessionIds.includes(s.id)))
        } catch {
            toast.error("Could not sign out. Please try again.")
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

        if (!browser.name && !os.name) return "Unrecognized app or script";

        const browserName = browser.name || "Unknown browser";
        const osName = os.name || "Unknown OS";

        let deviceName = `${browserName} on ${osName}`;
        if (device.vendor && device.model) {
            deviceName = `${device.vendor} ${device.model} - ${deviceName}`;
        }
        return deviceName;
    }

    if (isLoading) return <div className="text-sm text-muted-foreground">Loading security settings...</div>

    const groups = groupSessions(sessions)
    const visible = showAll ? groups : groups.slice(0, VISIBLE_DEVICES)
    const hidden = groups.length - visible.length
    const others = sessions.filter((session) => !session.isCurrent)
    const hasCurrent = others.length < sessions.length

    const confirmSignOut = (trigger: string, title: string, description: string, targets: Session[]) => (
        <AlertDialog>
            <AlertDialogTrigger asChild>
                <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0 self-end rounded-full text-destructive hover:text-destructive sm:self-center"
                >
                    {trigger}
                </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{title}</AlertDialogTitle>
                    <AlertDialogDescription>{description}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={() => signOut(targets)} className="bg-destructive hover:bg-destructive/90">Sign out</AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )

    const groupAction = (group: SessionGroup) => {
        const repeats = group.sessions.filter((session) => !session.isCurrent)
        if (group.isCurrent && repeats.length > 0) {
            return confirmSignOut(
                "Sign out older sign-ins",
                "Sign out older sign-ins?",
                "You stay signed in here. Every other sign-in listed under this device is ended.",
                repeats
            )
        }
        return confirmSignOut(
            "Revoke",
            "Revoke this device?",
            group.isCurrent
                ? "This is your current session — revoking it will sign you out immediately."
                : "That device will be signed out immediately and will need to log in again.",
            group.sessions
        )
    }

    return (
        <div className="border border-foreground/10 p-6">
            <div className="mb-6 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h3 className="flex items-center gap-2 font-medium mb-1">
                        <ShieldAlert className="h-4 w-4" />
                        Active sessions
                    </h3>
                    <p className="text-sm text-muted-foreground">
                        Manage devices and browsers currently signed in to your account.
                    </p>
                </div>
                {hasCurrent && others.length > 0 && confirmSignOut(
                    "Sign out everywhere else",
                    "Sign out everywhere else?",
                    "You stay signed in here. Every other device and browser will need to log in again.",
                    others
                )}
            </div>

            <div className="space-y-3">
                {groups.length === 0 && (
                    <div className="text-muted-foreground text-sm">No active sessions found.</div>
                )}
                {visible.map((group) => (
                    <div key={group.key} data-testid="session-device" className="flex min-w-0 flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between p-4 border border-foreground/10">
                        <div className="flex w-full min-w-0 items-center gap-4 sm:w-auto">
                            <div className="p-2 border border-foreground/10 shrink-0">
                                {getIcon(group.userAgent)}
                            </div>
                            <div className="space-y-1 min-w-0">
                                <div className="font-medium text-sm flex flex-wrap items-center gap-2">
                                    <span className="break-words">{getDeviceName(group.userAgent)}</span>
                                    {group.isCurrent && (
                                        <span className="bg-green-500/10 text-green-600 text-[10px] px-2 py-0.5 rounded-full border border-green-500/20 font-medium shrink-0">
                                            This device
                                        </span>
                                    )}
                                </div>
                                <div className="text-xs text-muted-foreground break-all">
                                    {[group.ipAddress, group.location === "Unknown Location" ? null : group.location]
                                        .filter(Boolean)
                                        .join(" · ") || "Address not recorded"}
                                </div>
                                <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-1">
                                    <Clock className="h-3 w-3" />
                                    {group.isCurrent ? (
                                        <span className="text-green-600 font-medium">Active now</span>
                                    ) : (
                                        <span>Last active {formatRelative(group.lastUsedAt)}</span>
                                    )}
                                    {group.sessions.length > 1 && <span>· {group.sessions.length} sign-ins</span>}
                                </div>
                            </div>
                        </div>
                        {groupAction(group)}
                    </div>
                ))}
            </div>

            {(hidden > 0 || showAll) && groups.length > VISIBLE_DEVICES && (
                <Button variant="ghost" size="sm" className="mt-3 text-xs" onClick={() => setShowAll(!showAll)}>
                    {showAll ? "Show fewer" : `Show ${hidden} more`}
                </Button>
            )}
        </div>
    )
}
