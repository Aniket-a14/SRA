"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { extractErrorMessage } from "@/lib/api-response"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { toast } from "sonner"
import { Loader2, RotateCcw } from "lucide-react"

export default function RestoreAccountPage() {
    const router = useRouter()
    const [email, setEmail] = useState(() => {
        if (typeof window === "undefined") return ""
        return new URLSearchParams(window.location.search).get("email") || ""
    })
    const [password, setPassword] = useState("")
    const [isLoading, setIsLoading] = useState(false)

    const handleRestore = async (e: React.FormEvent) => {
        e.preventDefault()
        const backendUrl = (process.env.NEXT_PUBLIC_BACKEND_URL || "").replace(/\/$/, "")
        if (!backendUrl) {
            toast.error("Account restore is unavailable right now")
            return
        }

        setIsLoading(true)
        try {
            const res = await fetch(`${backendUrl}/auth/me/restore`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, password }),
            })
            const data = await res.json().catch(() => ({}))
            if (!res.ok) {
                throw new Error(extractErrorMessage(data, "Could not restore account"))
            }

            toast.success(data.message || "Account restored. You can sign in as usual.")
            router.push("/auth/login")
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not restore account")
        } finally {
            setIsLoading(false)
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
                <Link href="/" className="flex items-center justify-center gap-2 mb-10">
                    <span className="text-2xl font-display">SRA</span>
                    <span className="text-xs text-muted-foreground font-mono mt-1">MULTI-FORMAT</span>
                </Link>

                <div className="border border-foreground/10 p-8 lg:p-10">
                    <div className="flex items-center justify-center mb-4">
                        <div className="h-10 w-10 rounded-full border border-foreground/15 flex items-center justify-center">
                            <RotateCcw className="h-4 w-4 text-foreground/80" />
                        </div>
                    </div>
                    <h1 className="text-3xl font-display tracking-tight text-center mb-2">Restore account</h1>
                    <p className="text-sm text-muted-foreground text-center mb-8">
                        Confirm your credentials to cancel a scheduled deletion before the 30-day grace window expires
                    </p>

                    <form onSubmit={handleRestore} className="space-y-5">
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
                            Restore account
                        </Button>
                    </form>
                </div>

                <p className="text-center text-sm text-muted-foreground mt-6">
                    Ready to sign in?{" "}
                    <Link href="/auth/login" className="text-foreground hover:underline underline-offset-4 font-medium">
                        Back to sign in
                    </Link>
                </p>
            </div>
        </div>
    )
}
