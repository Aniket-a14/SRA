"use client"

import { Suspense, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { withNext } from "@/lib/auth-next"
import { useSearchParams } from "next/navigation"
import { Building2, Loader2, User } from "lucide-react"
import { toast } from "sonner"
import { useAuth } from "@/lib/auth-context"
import { ORG_ENDPOINTS, readApiJson } from "@/lib/org-api"
import { authEndpoint, startOAuth, type OAuthProvider } from "@/lib/auth-endpoints"
import { extractErrorMessage } from "@/lib/api-response"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type LoginMode = "personal" | "org"
type OrgAction = "login" | "register"

function sanitizeSlugInput(value: string): string {
    return value
        .trim()
        .toLowerCase()
        .replace(/^\/?org\//, "")
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 63)
}

function resolveOrgDestination(rawSlug: string): string {
    const clean = sanitizeSlugInput(rawSlug)
    return clean ? `/org/${clean}` : "/org"
}

/** Why this account may not use the Organization tab, or null when it may. */
async function organizationSignInRefusal(token: string, rawSlug: string): Promise<string | null> {
    // Someone returning to accept an invite is not a member yet.
    if (new URLSearchParams(window.location.search).get("next") === "/org/invite") return null
    try {
        const res = await fetch(ORG_ENDPOINTS.list(), { headers: { Authorization: `Bearer ${token}` } })
        const { organizations } = await readApiJson<{ organizations: { slug: string }[] }>(res)
        if (!Array.isArray(organizations)) return null
        if (!organizations.length) {
            return "This account is not part of an organization. Use the Personal / Team tab, or register your organization."
        }
        const slug = sanitizeSlugInput(rawSlug)
        return slug && !organizations.some((org) => org.slug === slug)
            ? `This account is not a member of "${slug}".`
            : null
    } catch {
        // Could not check: the organization pages check again before they open.
        return null
    }
}

function OAuthButtons({ onSelect }: { onSelect: (provider: OAuthProvider) => void }) {
    return (
        <div className="grid grid-cols-2 gap-4">
            <Button
                variant="outline"
                type="button"
                className="w-full rounded-full border-foreground/20 hover:bg-foreground/5"
                onClick={() => onSelect("google")}
                aria-label="Sign in with Google"
            >
                <svg className="mr-2 h-4 w-4" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 488 512">
                    <path fill="currentColor" d="M488 261.8C488 403.3 391.1 504 248 504 110.8 504 0 393.2 0 256S110.8 8 248 8c66.8 0 123 24.5 166.3 64.9l-67.5 64.9C258.5 52.6 94.3 116.6 94.3 256c0 86.5 69.1 156.6 153.7 156.6 98.2 0 135-70.4 140.8-106.9H248v-85.3h236.1c2.3 12.7 3.9 24.9 3.9 41.4z"></path>
                </svg>
                Google
            </Button>
            <Button
                variant="outline"
                type="button"
                className="w-full rounded-full border-foreground/20 hover:bg-foreground/5"
                onClick={() => onSelect("github")}
                aria-label="Sign in with GitHub"
            >
                <svg className="mr-2 h-4 w-4" aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 496 512">
                    <path fill="currentColor" d="M165.9 397.4c0 2-2.3 3.6-5.2 3.6-3.3.3-5.6-1.3-5.6-3.6 0-2 2.3-3.6 5.2-3.6 3-.3 5.6 1.3 5.6 3.6zm-31.1-4.5c-.7 2 1.3 4.3 4.3 4.9 2.6 1 5.6 0 6.2-2s-1.3-4.3-4.3-5.2c-2.6-.7-5.5.3-6.2 2.3zm44.2-1.7c-2.9.7-4.9 2.6-4.6 4.9.3 2 2.9 3.3 5.9 2.6 2.9-.7 4.9-2.6 4.6-4.6-.3-1.9-3-3.2-5.9-2.9zM244.8 8C106.1 8 0 113.3 0 252c0 110.9 69.8 205.8 169.5 239.2 12.8 2.3 17.3-5.6 17.3-12.1 0-6.2-.3-40.4-.3-61.4 0 0-70 15-84.7-29.8 0 0-11.4-29.1-27.8-36.6 0 0-22.9-15.7 1.6-15.4 0 0 24.9 2 38.6 25.8 21.9 38.6 58.6 27.5 72.9 20.9 2.3-16 8.8-27.1 16-33.7-55.9-6.2-112.3-14.3-112.3-110.5 0-27.5 7.6-41.3 23.6-58.9-2.6-6.5-11.1-33.3 2.6-67.9 20.9-6.5 69 27 69 27 20-5.6 41.5-8.5 62.8-8.5s42.8 2.9 62.8 8.5c0 0 48.1-33.6 69-27 13.7 34.7 5.2 61.4 2.6 67.9 16 17.7 25.8 31.5 25.8 58.9 0 96.5-58.9 104.2-114.8 110.5 9.2 7.9 17 22.9 17 46.4 0 33.7-.3 75.4-.3 83.6 0 6.5 4.6 14.4 17.3 12.1C428.2 457.8 496 362.9 496 252 496 113.3 383.5 8 244.8 8zM97.2 352.9c-1.3 1-1 3.3.7 5.2 1.6 1.6 3.9 2.3 5.2 1 1.3-1 1-3.3-.7-5.2-1.6-1.6-3.9-2.3-5.2-1zm-10.8-8.1c-.7 1.3.3 2.9 2.3 3.9 1.6 1 3.6.7 4.3-.7.7-1.3-.3-2.9-2.3-3.9-2-.6-3.6-.3-4.3.7zm32.4 35.6c-1.6 1.3-1 4.3 1.3 6.2 2.3 2.3 5.2 2.6 6.5 1 1.3-1.3.7-4.3-1.3-6.2-2.2-2.3-5.2-2.6-6.5-1zm-11.4-14.7c-1.6 1-1.6 3.6 0 5.9 1.6 2.3 4.3 3.3 5.6 2.3 1.6-1.3 1.6-3.9 0-6.2-1.4-2.3-4-3.3-5.6-2z"></path>
                </svg>
                GitHub
            </Button>
        </div>
    )
}

function LoginContent() {
    const searchParams = useSearchParams()
    const { login } = useAuth()

    const [mode, setMode] = useState<LoginMode>(() =>
        searchParams.get("mode") === "org" ? "org" : "personal"
    )
    const [orgAction, setOrgAction] = useState<OrgAction>(() =>
        searchParams.get("action") === "register" ? "register" : "login"
    )

    // Personal sign-in state
    const [email, setEmail] = useState("")
    const [password, setPassword] = useState("")
    const [isLoading, setIsLoading] = useState(false)
    const [pendingDeletion, setPendingDeletion] = useState(false)

    // Organization sign-in state
    const [orgLoginSlug, setOrgLoginSlug] = useState(() => sanitizeSlugInput(searchParams.get("org") || ""))
    const [orgLoginEmail, setOrgLoginEmail] = useState("")
    const [orgLoginPassword, setOrgLoginPassword] = useState("")
    const [isOrgLoginLoading, setIsOrgLoginLoading] = useState(false)
    const [orgPendingDeletion, setOrgPendingDeletion] = useState(false)

    // Organization register state
    const [orgRegName, setOrgRegName] = useState("")
    const [orgRegEmail, setOrgRegEmail] = useState("")
    const [orgRegPassword, setOrgRegPassword] = useState("")
    const [orgName, setOrgName] = useState("")
    const [orgSlug, setOrgSlug] = useState("")
    const [orgDomain, setOrgDomain] = useState("")
    const [isOrgRegisterLoading, setIsOrgRegisterLoading] = useState(false)

    const suggestedOrgSlug = useMemo(
        () => sanitizeSlugInput(orgName) || "acme-corp",
        [orgName]
    )

    useEffect(() => {
        const oauthError = searchParams.get("error")
        if (oauthError) {
            toast.error(oauthError, { id: "oauth-error" })
        }
    }, [searchParams])

    const syncQueryUrl = (nextMode: LoginMode, nextAction: OrgAction) => {
        if (typeof window === "undefined") return
        const params = new URLSearchParams(window.location.search)
        if (nextMode === "org") {
            params.set("mode", "org")
            params.set("action", nextAction)
        } else {
            params.delete("mode")
            params.delete("action")
            params.delete("org")
        }
        const qs = params.toString()
        const target = qs ? `${window.location.pathname}?${qs}` : window.location.pathname
        window.history.replaceState(null, "", target)
    }

    const handleModeSwitch = (nextMode: LoginMode) => {
        setMode(nextMode)
        syncQueryUrl(nextMode, orgAction)
    }

    const handleOrgActionSwitch = (nextAction: OrgAction) => {
        setOrgAction(nextAction)
        syncQueryUrl("org", nextAction)
    }

    const handlePersonalLogin = async (e: React.FormEvent) => {
        e.preventDefault()
        setIsLoading(true)
        setPendingDeletion(false)

        try {
            const res = await fetch(authEndpoint("login"), {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, password }),
            })

            const data = await res.json()
            if (!res.ok) {
                if (res.status === 410) {
                    setPendingDeletion(true)
                }
                throw new Error(extractErrorMessage(data, "Login failed"))
            }

            login(data.token, data.user)
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Login failed")
        } finally {
            setIsLoading(false)
        }
    }

    const handleOrgLogin = async (e: React.FormEvent) => {
        e.preventDefault()
        setIsOrgLoginLoading(true)
        setOrgPendingDeletion(false)

        try {
            const res = await fetch(authEndpoint("login"), {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email: orgLoginEmail, password: orgLoginPassword }),
            })

            const data = await res.json()
            if (!res.ok) {
                if (res.status === 410) {
                    setOrgPendingDeletion(true)
                }
                throw new Error(extractErrorMessage(data, "Organization sign-in failed"))
            }

            const refusal = await organizationSignInRefusal(data.token, orgLoginSlug)
            if (refusal) {
                await fetch(authEndpoint("logout"), { method: "POST", credentials: "include" })
                throw new Error(refusal)
            }

            login(data.token, data.user, resolveOrgDestination(orgLoginSlug))
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Organization sign-in failed")
        } finally {
            setIsOrgLoginLoading(false)
        }
    }

    const handleOrgRegister = async (e: React.FormEvent) => {
        e.preventDefault()
        setIsOrgRegisterLoading(true)

        try {
            const normalizedSlug = orgSlug.trim() ? sanitizeSlugInput(orgSlug) : null
            const res = await fetch(authEndpoint("signup-organization"), {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name: orgRegName.trim() || undefined,
                    email: orgRegEmail.trim(),
                    password: orgRegPassword,
                    organizationName: orgName.trim(),
                    slug: normalizedSlug,
                    domain: orgDomain.trim() || null,
                }),
            })

            const data = await res.json()
            if (!res.ok) {
                throw new Error(extractErrorMessage(data, "Organization registration failed"))
            }

            const orgSlugCreated = data?.organization?.slug
            toast.success(`Organization "${data?.organization?.name || orgName}" created`)
            login(data.token, data.user, orgSlugCreated ? `/org/${orgSlugCreated}` : "/org")
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Organization registration failed")
        } finally {
            setIsOrgRegisterLoading(false)
        }
    }

    const signInWith = (provider: OAuthProvider, postAuthDestination?: string) => {
        try {
            if (typeof window !== "undefined" && postAuthDestination && !searchParams.get("next")) {
                window.sessionStorage.setItem("sra:postAuthNext", postAuthDestination)
            }
            startOAuth(provider)
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Sign-in is unavailable")
        }
    }

    return (
        <div className="relative min-h-screen flex items-center justify-center px-6 py-12 noise-overlay">
            <div className="absolute inset-0 overflow-hidden pointer-events-none opacity-30">
                {[...Array(8)].map((_, i) => (
                    <div key={`h-${i}`} className="absolute h-px bg-foreground/10" style={{ top: `${12.5 * (i + 1)}%`, left: 0, right: 0 }} />
                ))}
            </div>

            <div className="relative z-10 w-full max-w-md">
                <Link href="/" className="flex items-center justify-center gap-2 mb-8">
                    <span className="text-2xl font-display">SRA</span>
                    <span className="text-xs text-muted-foreground font-mono mt-1">MULTI-FORMAT</span>
                </Link>

                {/* Primary Workspace Switcher: Personal/Team vs Organization */}
                <div
                    role="tablist"
                    aria-label="Account mode"
                    className="grid grid-cols-2 border border-b-0 border-foreground/10 bg-background/90"
                >
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mode === "personal"}
                        onClick={() => handleModeSwitch("personal")}
                        className={`relative flex items-center justify-center gap-2 py-3.5 text-xs font-mono uppercase tracking-wider transition-colors ${
                            mode === "personal"
                                ? "text-foreground bg-foreground/[0.02]"
                                : "text-muted-foreground hover:text-foreground"
                        }`}
                    >
                        <User className="w-3.5 h-3.5" />
                        Personal / Team
                        {mode === "personal" && (
                            <span className="absolute bottom-0 left-0 right-0 h-px bg-foreground" />
                        )}
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mode === "org"}
                        onClick={() => handleModeSwitch("org")}
                        className={`relative flex items-center justify-center gap-2 py-3.5 text-xs font-mono uppercase tracking-wider border-l border-foreground/10 transition-colors ${
                            mode === "org"
                                ? "text-foreground bg-foreground/[0.02]"
                                : "text-muted-foreground hover:text-foreground"
                        }`}
                    >
                        <Building2 className="w-3.5 h-3.5" />
                        Organization
                        {mode === "org" && (
                            <span className="absolute bottom-0 left-0 right-0 h-px bg-foreground" />
                        )}
                    </button>
                </div>

                {mode === "personal" ? (
                    <div className="border border-foreground/10 bg-background/90 p-8 lg:p-10">
                        <h1 className="text-3xl font-display tracking-tight text-center mb-2">Welcome back</h1>
                        <p className="text-sm text-muted-foreground text-center mb-8">
                            Sign in to pick up where you left off
                        </p>

                        <form onSubmit={handlePersonalLogin} className="space-y-5">
                            <div className="space-y-2">
                                <Label htmlFor="email" className="font-mono text-xs uppercase tracking-wide text-muted-foreground">Email</Label>
                                <Input
                                    id="email"
                                    type="email"
                                    placeholder="name@example.com"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    required
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="password" className="font-mono text-xs uppercase tracking-wide text-muted-foreground">Password</Label>
                                <Input
                                    id="password"
                                    type="password"
                                    placeholder="Enter your password"
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    required
                                />
                            </div>
                            <Button
                                type="submit"
                                className="w-full bg-foreground hover:bg-foreground/90 text-background rounded-full h-11"
                                disabled={isLoading}
                            >
                                {isLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                Sign in
                            </Button>
                            {pendingDeletion && (
                                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-foreground">
                                    Your account is scheduled for deletion.{" "}
                                    <Link
                                        href={`/auth/restore${email ? `?email=${encodeURIComponent(email)}` : ""}`}
                                        className="font-medium underline underline-offset-4"
                                    >
                                        Restore your account
                                    </Link>
                                </div>
                            )}
                        </form>

                        <div className="relative my-8">
                            <div className="absolute inset-0 flex items-center">
                                <span className="w-full border-t border-foreground/10" />
                            </div>
                            <div className="relative flex justify-center text-xs font-mono uppercase">
                                <span className="bg-background px-3 text-muted-foreground">Or continue with</span>
                            </div>
                        </div>

                        <OAuthButtons onSelect={(provider) => signInWith(provider)} />
                    </div>
                ) : (
                    <div className="border border-foreground/10 bg-background/90 p-8 lg:p-10">
                        <div className="flex items-center justify-center gap-2 mb-3">
                            <span className="font-mono text-[10px] uppercase tracking-widest px-2 py-0.5 border border-foreground/15 text-muted-foreground">
                                For companies
                            </span>
                        </div>
                        <h1 className="text-3xl font-display tracking-tight text-center mb-2">
                            {orgAction === "login" ? "Organization Sign In" : "Register Organization"}
                        </h1>
                        <p className="text-sm text-muted-foreground text-center mb-6">
                            {orgAction === "login"
                                ? "Open your organization, its rules and document suites"
                                : "Create your account and your organization in one step"}
                        </p>

                        {/* Sub-switcher: Organization Sign In vs Register Organization */}
                        <div
                            role="tablist"
                            aria-label="Organization authentication action"
                            className="grid grid-cols-2 border-b border-foreground/10 mb-6"
                        >
                            <button
                                type="button"
                                role="tab"
                                aria-selected={orgAction === "login"}
                                onClick={() => handleOrgActionSwitch("login")}
                                className={`pb-3 text-xs font-mono uppercase tracking-wider border-b-2 transition-colors ${
                                    orgAction === "login"
                                        ? "border-foreground text-foreground font-medium"
                                        : "border-transparent text-muted-foreground hover:text-foreground"
                                }`}
                            >
                                Organization Sign In
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={orgAction === "register"}
                                onClick={() => handleOrgActionSwitch("register")}
                                className={`pb-3 text-xs font-mono uppercase tracking-wider border-b-2 transition-colors ${
                                    orgAction === "register"
                                        ? "border-foreground text-foreground font-medium"
                                        : "border-transparent text-muted-foreground hover:text-foreground"
                                }`}
                            >
                                Register Organization
                            </button>
                        </div>

                        {orgAction === "login" ? (
                            <>
                                <form onSubmit={handleOrgLogin} className="space-y-4">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="org-login-slug" className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                                            Workspace name <span className="lowercase text-muted-foreground/60">(optional)</span>
                                        </Label>
                                        <Input
                                            id="org-login-slug"
                                            type="text"
                                            placeholder="acme-corp"
                                            value={orgLoginSlug}
                                            onChange={(e) => setOrgLoginSlug(e.target.value)}
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="org-login-email" className="font-mono text-xs uppercase tracking-wide text-muted-foreground">Work Email</Label>
                                        <Input
                                            id="org-login-email"
                                            type="email"
                                            placeholder="alex@acme.io"
                                            value={orgLoginEmail}
                                            onChange={(e) => setOrgLoginEmail(e.target.value)}
                                            required
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="org-login-password" className="font-mono text-xs uppercase tracking-wide text-muted-foreground">Password</Label>
                                        <Input
                                            id="org-login-password"
                                            type="password"
                                            placeholder="Enter your password"
                                            value={orgLoginPassword}
                                            onChange={(e) => setOrgLoginPassword(e.target.value)}
                                            required
                                        />
                                    </div>
                                    <Button
                                        type="submit"
                                        className="w-full bg-foreground hover:bg-foreground/90 text-background rounded-full h-11"
                                        disabled={isOrgLoginLoading}
                                    >
                                        {isOrgLoginLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                        Sign in to Organization
                                    </Button>
                                    {orgPendingDeletion && (
                                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-foreground">
                                            Your account is scheduled for deletion.{" "}
                                            <Link
                                                href={`/auth/restore${orgLoginEmail ? `?email=${encodeURIComponent(orgLoginEmail)}` : ""}`}
                                                className="font-medium underline underline-offset-4"
                                            >
                                                Restore your account
                                            </Link>
                                        </div>
                                    )}
                                </form>

                                <div className="relative my-6">
                                    <div className="absolute inset-0 flex items-center">
                                        <span className="w-full border-t border-foreground/10" />
                                    </div>
                                    <div className="relative flex justify-center text-xs font-mono uppercase">
                                        <span className="bg-background px-3 text-muted-foreground">Or sign in with</span>
                                    </div>
                                </div>

                                <OAuthButtons
                                    onSelect={(provider) => signInWith(provider, resolveOrgDestination(orgLoginSlug))}
                                />
                            </>
                        ) : (
                            <form onSubmit={handleOrgRegister} className="space-y-4">
                                <div className="space-y-1.5">
                                    <Label htmlFor="org-reg-name" className="font-mono text-xs uppercase tracking-wide text-muted-foreground">Your Name</Label>
                                    <Input
                                        id="org-reg-name"
                                        type="text"
                                        placeholder="Alex Rivera"
                                        value={orgRegName}
                                        onChange={(e) => setOrgRegName(e.target.value)}
                                        minLength={2}
                                        required
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor="org-reg-email" className="font-mono text-xs uppercase tracking-wide text-muted-foreground">Work Email</Label>
                                    <Input
                                        id="org-reg-email"
                                        type="email"
                                        placeholder="alex@acme.io"
                                        value={orgRegEmail}
                                        onChange={(e) => setOrgRegEmail(e.target.value)}
                                        required
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor="org-reg-password" className="font-mono text-xs uppercase tracking-wide text-muted-foreground">Password</Label>
                                    <Input
                                        id="org-reg-password"
                                        type="password"
                                        placeholder="At least 8 characters"
                                        value={orgRegPassword}
                                        onChange={(e) => setOrgRegPassword(e.target.value)}
                                        minLength={8}
                                        required
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor="org-reg-org-name" className="font-mono text-xs uppercase tracking-wide text-muted-foreground">Organization Name</Label>
                                    <Input
                                        id="org-reg-org-name"
                                        type="text"
                                        placeholder="Acme Biotech Inc"
                                        value={orgName}
                                        onChange={(e) => setOrgName(e.target.value)}
                                        minLength={2}
                                        required
                                    />
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="org-reg-slug" className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
                                            Short name <span className="lowercase text-muted-foreground/60">(opt.)</span>
                                        </Label>
                                        <Input
                                            id="org-reg-slug"
                                            type="text"
                                            placeholder={suggestedOrgSlug}
                                            value={orgSlug}
                                            onChange={(e) => setOrgSlug(e.target.value)}
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="org-reg-domain" className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
                                            Domain <span className="lowercase text-muted-foreground/60">(opt.)</span>
                                        </Label>
                                        <Input
                                            id="org-reg-domain"
                                            type="text"
                                            placeholder="acme.io"
                                            value={orgDomain}
                                            onChange={(e) => setOrgDomain(e.target.value)}
                                        />
                                    </div>
                                </div>
                                <Button
                                    type="submit"
                                    className="w-full bg-foreground hover:bg-foreground/90 text-background rounded-full h-11 mt-2"
                                    disabled={isOrgRegisterLoading}
                                >
                                    {isOrgRegisterLoading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                    Create Organization
                                </Button>
                            </form>
                        )}
                    </div>
                )}

                <p className="text-center text-sm text-muted-foreground mt-6">
                    {mode === "personal" ? (
                        <>
                            Don&apos;t have an account?{" "}
                            <Link href={withNext("/auth/signup", searchParams.get("next"))} className="text-foreground hover:underline underline-offset-4 font-medium">
                                Sign up
                            </Link>
                        </>
                    ) : orgAction === "login" ? (
                        <>
                            New organization?{" "}
                            <button
                                type="button"
                                onClick={() => handleOrgActionSwitch("register")}
                                className="text-foreground hover:underline underline-offset-4 font-medium"
                            >
                                Register your workspace
                            </button>
                        </>
                    ) : (
                        <>
                            Already have an organization?{" "}
                            <button
                                type="button"
                                onClick={() => handleOrgActionSwitch("login")}
                                className="text-foreground hover:underline underline-offset-4 font-medium"
                            >
                                Sign in
                            </button>
                        </>
                    )}
                </p>
                <p className="text-center text-xs text-muted-foreground mt-2">
                    Scheduled an account deletion?{" "}
                    <Link href="/auth/restore" className="text-foreground hover:underline underline-offset-4 font-medium">
                        Restore account
                    </Link>
                </p>
            </div>
        </div>
    )
}

export default function LoginPage() {
    return (
        <Suspense
            fallback={
                <div className="min-h-screen flex items-center justify-center">
                    <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
                </div>
            }
        >
            <LoginContent />
        </Suspense>
    )
}
