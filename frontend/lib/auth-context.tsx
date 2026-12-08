"use client"

import React, { createContext, useContext, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { authEndpoint } from "./auth-endpoints"
import { clearAccountMode, modeForDestination, writeAccountMode } from "./account-mode"
import {
    broadcastTokenRefreshed,
    broadcastSessionCleared,
    getAuthChannel,
    withCrossTabRefreshLock,
    AuthSyncMessage
} from "./auth-sync"

/** Already somewhere the user can sign in — don't redirect or announce an expiry there. */
const onAuthRoute = () =>
    typeof window !== "undefined" &&
    (window.location.pathname === "/" || window.location.pathname.startsWith("/auth"))

const isPublicMarketingRoute = () => {
    if (typeof window === "undefined") return false
    const p = window.location.pathname
    return p === "/" || p === "/pricing" || p === "/changelog" || p === "/privacy" || p === "/terms" || p === "/docs" || p.startsWith("/docs/")
}

const SESSION_HINT_KEY = "sra:hasSession"

export interface UserCapabilities {
    hasPersonalWorkspace: boolean
    orgCount: number
    isSuperAdmin: boolean
    superAdminRole: "FULL_ADMIN" | "VIEWER" | null
}

export interface User {
    id: string
    email: string
    name: string
    image?: string
    capabilities?: UserCapabilities
}

function decodeJwtExpiryMs(jwtToken: string): number | null {
    if (typeof window === "undefined" || !jwtToken) return null
    const parts = jwtToken.split(".")
    if (parts.length !== 3) return null
    try {
        const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/")
        const payload = JSON.parse(window.atob(padded))
        return typeof payload?.exp === "number" ? payload.exp * 1000 : null
    } catch {
        return null
    }
}

/**
 * Why this is not just `string | null`: a failed refresh has two causes that demand
 * opposite responses. "expired" means the session is genuinely over and the user must sign
 * in again; "network" means we learned nothing. Collapsing them is what made a single cold
 * start or dropped request sign people out of a session with days left on it.
 */
export type RefreshResult =
    | { token: string; user?: User; reason?: never }
    | { token: null; user?: never; reason: "expired" | "network" }

interface AuthContextType {
    user: User | null
    token: string | null
    login: (token: string, user: User, redirectTo?: string) => void
    authenticateWithToken: (token: string) => Promise<void>
    /** Exchange the httpOnly refresh cookie for a fresh access token. */
    refreshAccessToken: () => Promise<RefreshResult>
    refreshProfile: () => Promise<void>
    logout: () => void
    isLoading: boolean
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

/**
 * The single in-flight refresh, shared by every caller.
 */
let inFlightRefresh: Promise<RefreshResult> | null = null

function resolvePostAuthDestination(fallback = "/projects"): string {
    const safeFallback =
        fallback.startsWith("/") && !fallback.startsWith("//") && !fallback.startsWith("/\\")
            ? fallback
            : "/projects"
    if (typeof window === "undefined") return safeFallback
    const next = new URLSearchParams(window.location.search).get("next")
    if (next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")) {
        return next
    }
    try {
        const storedNext = window.sessionStorage.getItem("sra:postAuthNext")
        if (storedNext) {
            window.sessionStorage.removeItem("sra:postAuthNext")
            if (storedNext.startsWith("/") && !storedNext.startsWith("//") && !storedNext.startsWith("/\\")) {
                return storedNext
            }
        }
    } catch {
        // Ignore sessionStorage restrictions.
    }
    return safeFallback
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [token, setToken] = useState<string | null>(null)
    const [user, setUser] = useState<User | null>(null)
    const [isLoading, setIsLoading] = useState(true)

    // Cross-tab broadcast channel listener
    useEffect(() => {
        const channel = getAuthChannel();
        if (!channel) return;

        const onMessage = (e: MessageEvent<AuthSyncMessage>) => {
            if (e.data?.type === "TOKEN_REFRESHED" && e.data.token) {
                setToken(e.data.token);
            } else if (e.data?.type === "SESSION_CLEARED") {
                setToken(null);
                setUser(null);
            }
        };

        channel.addEventListener("message", onMessage);
        return () => {
            channel.removeEventListener("message", onMessage);
        };
    }, []);

    const router = useRouter()

    /**
     * Bumped on every login/authenticateWithToken/clearSession, so the mount-time silent
     * refresh can tell whether it's still resolving for the session it started for. Without
     * this, a slow /auth/refresh that started before login can resolve "expired" after login
     * succeeds and wipe the fresh session it knows nothing about.
     */
    const sessionGenRef = React.useRef(0)
    const skipProfileFetchForTokenRef = React.useRef<string | null>(null)

    /**
     * Drop every trace of the session on this device and send the user somewhere they can
     * actually act. Separate from logout() because an *expired* session needs no round-trip:
     * the server has already said the refresh token is dead and cleared the cookie itself.
     */
    const clearSession = React.useCallback((destination?: string) => {
        sessionGenRef.current += 1
        localStorage.removeItem("user")
        localStorage.removeItem(SESSION_HINT_KEY)
        clearAccountMode()
        setToken(null)
        setUser(null)
        broadcastSessionCleared(destination)
        if (destination) router.push(destination)
    }, [router])

    const logout = React.useCallback(async () => {
        try {
            // Refresh token lives only in an httpOnly cookie, sent automatically —
            // no need to read/send it from localStorage.
            await fetch(authEndpoint("logout"), {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
            })
        } catch (e) {
            console.error("Logout failed", e)
        }
        clearSession("/")
    }, [clearSession])

    const refreshAccessToken = React.useCallback(async (opts?: { silent?: boolean; startGen?: number }): Promise<RefreshResult> => {
        const requestGen = opts?.startGen ?? sessionGenRef.current
        // Join the refresh already running rather than starting a competing one. The joiner
        // falls through to the same handling below, so whichever caller happens to arrive
        // second still sees the expiry — returning the bare promise here meant a page whose
        // first 401 lost the race stayed signed in, holding credentials the server had
        // already rejected.
        const shared = inFlightRefresh ?? (inFlightRefresh = (async () => {
            return await withCrossTabRefreshLock(async () => {
                try {
                    const res = await fetch(authEndpoint("refresh"), {
                        method: "POST",
                        credentials: "include",
                        headers: { "Content-Type": "application/json" },
                    })

                    // Only 401 is the server saying this session is over. A 5xx or a gateway
                    // timeout is the server saying nothing at all, and must not end a session.
                    if (!res.ok) return { token: null, reason: res.status === 401 ? "expired" : "network" }

                    const data = await res.json()
                    if (!data?.token) return { token: null, reason: "expired" }

                    try {
                        localStorage.setItem(SESSION_HINT_KEY, "1")
                        if (data.user) {
                            skipProfileFetchForTokenRef.current = data.token as string
                            localStorage.setItem("user", JSON.stringify(data.user))
                            setUser(data.user as User)
                            setIsLoading(false)
                        }
                    } catch {
                        // Ignore storage errors in private mode.
                    }
                    setToken(data.token)
                    broadcastTokenRefreshed(data.token)
                    return { token: data.token as string, ...(data.user ? { user: data.user as User } : {}) }
                } catch {
                    return { token: null, reason: "network" }
                } finally {
                    inFlightRefresh = null
                }
            })
        })())

        // Signing out lives here, at the one place every caller funnels through, rather than
        // in each caller. It used to sit only in the /auth/me path, which runs on mount — so a
        // session that expired while the user was working produced 401s on every action and no
        // sign-out at all: navigable, but unable to open anything.
        const result = await shared
        if (result.reason === "expired") {
            // A login or explicit session transition that happened after this refresh started
            // owns the session now — never let an earlier 401 refresh clear a fresher session.
            if (requestGen !== sessionGenRef.current) {
                return result
            }
            if (opts?.silent) {
                clearSession()
            } else if (onAuthRoute()) {
                clearSession()
            } else {
                // Fixed id: several callers can await the same expiry, and the user should be
                // told once, not once per in-flight request.
                toast.error("Your session expired. Please sign in again.", { id: "session-expired" })
                clearSession("/auth/login")
            }
        }
        return result
    }, [clearSession])

    /**
     * Sign out ONLY when the server has actually said the session is over.
     *
     * This used to call logout() on any non-OK response and on any thrown fetch — and
     * logout() posts to /auth/logout, which revokes the session server-side. So a cold
     * start, a 502, or a dropped connection on page load did not merely fail to load the
     * profile: it destroyed a refresh token with days of life left, and the user had to sign
     * in again. Reopening the site after closing it is exactly when that request is most
     * likely to hit a cold backend, which is why it looked like "closing the tab logs me out".
     */
    const fetchUser = React.useCallback(async (authToken: string) => {
        const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || ""
        try {
            const res = await fetch(`${backendUrl}/auth/me`, {
                headers: {
                    Authorization: `Bearer ${authToken}`
                }
            })

            if (res.ok) {
                const userData = await res.json()
                setUser(userData)
                localStorage.setItem("user", JSON.stringify(userData))
                return
            }

            if (res.status === 401) {
                // Delegates to the shared refresh so this cannot race useAuthFetch's — the
                // endpoint rotates the token, and two refreshes in flight means one of them
                // presents a cookie the other just invalidated.
                const refreshed = await refreshAccessToken()

                if (refreshed.token) {
                    const retryRes = await fetch(`${backendUrl}/auth/me`, {
                        headers: { Authorization: `Bearer ${refreshed.token}` }
                    })
                    if (retryRes.ok) {
                        const retryUser = await retryRes.json()
                        setUser(retryUser)
                        localStorage.setItem("user", JSON.stringify(retryUser))
                    }
                    return
                }

                // An expired session has already been cleared by refreshAccessToken. Anything
                // else means the refresh could not reach the server — keep the cached session
                // and let the next request try again, rather than revoking one that may be fine.
                return
            }

            // 5xx, 502 from a cold function, anything else: the server has not said the
            // session is invalid, so it stays.
            console.warn(`Could not load profile (HTTP ${res.status}) — keeping the session.`)
        } catch (error) {
            console.warn("Could not reach the server to load the profile — keeping the session.", error)
        } finally {
            setIsLoading(false)
        }
    }, [refreshAccessToken])

    useEffect(() => {
        if (token) {
            if (skipProfileFetchForTokenRef.current === token) {
                skipProfileFetchForTokenRef.current = null
                return
            }
            // Move to next tick to avoid "setState synchronously in effect" warning
            Promise.resolve().then(() => fetchUser(token))
        }
    }, [fetchUser, token])

    const restoreCachedUser = React.useCallback(() => {
        // Pre-refresh-cookie builds kept the access token in localStorage too. Purge any
        // leftover from before this device upgraded — otherwise it sits there, readable by
        // any injected script, for the rest of its JWT lifetime even though nothing writes
        // to this key anymore.
        localStorage.removeItem("token")
        const storedUser = localStorage.getItem("user")
        if (storedUser) {
            try {
                setUser(JSON.parse(storedUser))
            } catch (e) {
                console.error("Failed to parse cached user", e)
            }
        }
    }, [])

    const bootstrapSession = React.useCallback(async () => {
        // On public marketing/docs pages, skip the speculative cookie-refresh call for first-time
        // visitors who have no cached user or prior session hint in localStorage.
        if (isPublicMarketingRoute()) {
            try {
                if (!localStorage.getItem("user") && !localStorage.getItem(SESSION_HINT_KEY)) {
                    setIsLoading(false)
                    return
                }
            } catch {
                // Fall through to refresh check if storage is blocked.
            }
        }
        // Regain the session by exchanging the httpOnly refresh cookie for a fresh access
        // token, same mechanism as a mid-session refresh but silent. Captures the generation
        // before the request goes out so a login that lands before this resolves isn't
        // clobbered by a stale "expired" verdict — see the startGen check in refreshAccessToken.
        const startGen = sessionGenRef.current
        const result = await refreshAccessToken({ silent: true, startGen })
        if (!result.token) setIsLoading(false)
    }, [refreshAccessToken])

    useEffect(() => {
        // The access token is never persisted — only the (non-sensitive) profile is, so a
        // returning visitor sees their name immediately instead of a loading flash.
        // Both calls are named functions, not inline setState, and deferred to the next tick
        // to avoid "setState synchronously in effect" — same pattern as the effect above.
        Promise.resolve().then(restoreCachedUser)
        Promise.resolve().then(bootstrapSession)
        // Mount-only by design: bootstrapSession is not a stable reference (it closes over
        // the router transitively), and re-running this on every render would re-issue the
        // refresh-cookie exchange each time.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    const login = React.useCallback((newToken: string, newUser: User, redirectTo?: string) => {
        sessionGenRef.current += 1
        localStorage.setItem("user", JSON.stringify(newUser))
        localStorage.setItem(SESSION_HINT_KEY, "1")
        setToken(newToken)
        setUser(newUser)
        broadcastTokenRefreshed(newToken)
        const destination = resolvePostAuthDestination(redirectTo || "/projects")
        writeAccountMode(modeForDestination(destination))
        router.push(destination)
    }, [router])

    const authenticateWithToken = React.useCallback(async (newToken: string) => {
        sessionGenRef.current += 1
        localStorage.setItem(SESSION_HINT_KEY, "1")
        setToken(newToken)
        await fetchUser(newToken)
        const destination = resolvePostAuthDestination()
        writeAccountMode(modeForDestination(destination))
        router.push(destination)
    }, [fetchUser, router])

    useEffect(() => {
        if (!token) return
        const expMs = decodeJwtExpiryMs(token)
        if (!expMs) return

        const leadMs = 90_000
        const delay = Math.max(15_000, expMs - Date.now() - leadMs)
        const timer = window.setTimeout(() => {
            if (document.visibilityState === "visible") {
                void refreshAccessToken({ silent: true })
            }
        }, delay)

        const onVisibilityChange = () => {
            if (document.visibilityState === "visible" && expMs - Date.now() <= 120_000) {
                void refreshAccessToken({ silent: true })
            }
        }

        document.addEventListener("visibilitychange", onVisibilityChange)
        return () => {
            window.clearTimeout(timer)
            document.removeEventListener("visibilitychange", onVisibilityChange)
        }
    }, [token, refreshAccessToken])

    const refreshProfile = React.useCallback(async () => {
        if (token) {
            await fetchUser(token)
        }
    }, [token, fetchUser])

    const value = React.useMemo(() => ({
        user,
        token,
        login,
        authenticateWithToken,
        refreshAccessToken,
        refreshProfile,
        logout,
        isLoading
    }), [user, token, login, authenticateWithToken, refreshAccessToken, refreshProfile, logout, isLoading]);

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    )
}

export function useAuth() {
    const context = useContext(AuthContext)
    if (context === undefined) {
        throw new Error("useAuth must be used within an AuthProvider")
    }
    return context
}
