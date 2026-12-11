"use client"

import { useEffect, useRef } from "react"
import Link from "next/link"
import { AlertCircle, ArrowRight, Check, Loader2, ShieldAlert, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SCOPE_WORDS, expiryDate, type CliAuthorizeRequest, type CliScope } from "@/lib/cli-authorize"

/**
 * What the approval page looks like, one piece per state. No data fetching and no navigation here:
 * cli-authorize-view.tsx decides the state and passes the handlers in, so every state can be
 * rendered (and tested) with plain props.
 */

const COMMAND = "sra auth login --browser"

/** Same frame as the sign-in pages: hairline rules, the wordmark, one centred column. */
export function Frame({ children }: { children: React.ReactNode }) {
    return (
        <div className="relative flex min-h-screen items-center justify-center px-6 py-12 noise-overlay">
            <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-30" aria-hidden="true">
                {[...Array(8)].map((_, i) => (
                    <div key={i} className="absolute h-px bg-foreground/10" style={{ top: `${12.5 * (i + 1)}%`, left: 0, right: 0 }} />
                ))}
            </div>
            <div className="relative z-10 w-full max-w-md">
                <Link href="/" className="mb-8 flex items-center justify-center gap-2">
                    <span className="text-2xl font-display">SRA</span>
                    <span className="mt-1 font-mono text-xs text-muted-foreground">MULTI-FORMAT</span>
                </Link>
                {children}
            </div>
        </div>
    )
}

type Tone = "waiting" | "done" | "stopped" | "alert"

/** The strip across the top of the card: the command that started this, and where it stands. */
function TerminalStrip({ tone, label }: { tone: Tone; label: string }) {
    const dot =
        tone === "done"
            ? "bg-emerald-500"
            : tone === "stopped"
              ? "bg-muted-foreground/60"
              : tone === "alert"
                ? "bg-amber-600 motion-safe:animate-pulse"
                : "bg-amber-500 motion-safe:animate-pulse"
    return (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-foreground/10 bg-foreground/[0.03] px-5 py-3">
            <p className="min-w-0 font-mono text-xs text-muted-foreground">
                <span aria-hidden="true" className="mr-2 text-foreground/40">$</span>
                <span className="whitespace-nowrap">{COMMAND}</span>
            </p>
            <p className="flex shrink-0 items-center gap-2 font-mono text-[11px] uppercase tracking-wider text-foreground/70">
                <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${dot}`} />
                {label}
            </p>
        </div>
    )
}

function Card({ tone, label, children }: { tone: Tone; label: string; children: React.ReactNode }) {
    return (
        <div className="border border-foreground/10 bg-background/90">
            <TerminalStrip tone={tone} label={label} />
            <div className="p-8 lg:p-10">{children}</div>
        </div>
    )
}

/** A badge for the big moments (approved, stopped, invalid link). Square, like the rest of the site. */
function Mark({ children, tone }: { children: React.ReactNode; tone: "ok" | "neutral" | "bad" }) {
    const colour =
        tone === "ok"
            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
            : tone === "bad"
              ? "border-destructive/40 bg-destructive/10 text-destructive"
              : "border-foreground/15 bg-foreground/[0.03] text-muted-foreground"
    return <div className={`mx-auto mb-6 flex h-12 w-12 items-center justify-center border ${colour}`}>{children}</div>
}

/**
 * Each state is a different card, so a screen reader gets no signal that the page changed.
 * Moving focus to the title on mount makes it read the new state out.
 */
function Heading({ title, children }: { title: string; children?: React.ReactNode }) {
    const ref = useRef<HTMLHeadingElement>(null)
    useEffect(() => {
        ref.current?.focus({ preventScroll: true })
    }, [])
    return (
        <div className="text-center">
            <h1 ref={ref} tabIndex={-1} className="mb-2 text-3xl font-display tracking-tight outline-none">
                {title}
            </h1>
            {children ? <div className="text-sm leading-relaxed text-muted-foreground">{children}</div> : null}
        </div>
    )
}

export function CheckingCard() {
    return (
        <Frame>
            <Card tone="waiting" label="Checking">
                <Mark tone="neutral">
                    <Loader2 aria-hidden="true" className="h-5 w-5 motion-safe:animate-spin" />
                </Mark>
                <Heading title="Checking your sign-in">One moment.</Heading>
            </Card>
        </Frame>
    )
}

export function InvalidCard({ reason }: { reason: string }) {
    return (
        <Frame>
            <Card tone="stopped" label="Not valid">
                <Mark tone="bad">
                    <AlertCircle aria-hidden="true" className="h-5 w-5" />
                </Mark>
                <Heading title="This link is not valid">
                    {reason} Run <span className="whitespace-nowrap font-mono text-foreground">{COMMAND}</span> again to get a new one.
                </Heading>
            </Card>
        </Frame>
    )
}

export function ApprovedCard() {
    return (
        <Frame>
            <Card tone="done" label="Approved">
                <Mark tone="ok">
                    <Check aria-hidden="true" className="h-5 w-5" />
                </Mark>
                <Heading title="Approved">
                    Return to your terminal. You can close this page.
                </Heading>
            </Card>
        </Frame>
    )
}

export function CancelledCard() {
    return (
        <Frame>
            <Card tone="stopped" label="Cancelled">
                <Mark tone="neutral">
                    <X aria-hidden="true" className="h-5 w-5" />
                </Mark>
                <Heading title="Not approved">Nothing was signed in. You can close this page.</Heading>
            </Card>
        </Frame>
    )
}

const ROW_LABEL = "font-mono text-[11px] uppercase tracking-wider text-foreground/70"

function ScopeRow({ scope }: { scope: CliScope }) {
    const sensitive = scope === "admin"
    return (
        <li className="flex items-start gap-3">
            <span
                className={`mt-0.5 shrink-0 border px-1.5 py-0.5 font-mono text-[11px] uppercase tracking-wider ${
                    sensitive
                        ? "border-amber-600 bg-amber-500/15 text-amber-900 dark:border-amber-500 dark:text-amber-300"
                        : "border-foreground/15 text-foreground"
                }`}
            >
                {SCOPE_WORDS[scope].title}
            </span>
            <span className="text-sm leading-snug text-muted-foreground">{SCOPE_WORDS[scope].detail}</span>
        </li>
    )
}

interface AskProps {
    request: CliAuthorizeRequest
    email?: string
    working: boolean
    error: string
    onApprove: () => void
    onCancel: () => void
    onSignOut: () => void
}

export function AskCard({ request, email, working, error, onApprove, onCancel, onSignOut }: AskProps) {
    const asksForAdmin = request.scopes.includes("admin")
    return (
        <Frame>
            <Card tone={asksForAdmin ? "alert" : "waiting"} label={asksForAdmin ? "Admin requested" : "Waiting for you"}>
                <Heading title={asksForAdmin ? "Give the SRA command line admin access?" : "Sign in to the SRA command line?"}>
                    A command on your computer asked to use your account
                    {email ? (
                        <>
                            {" "}as <span className="font-medium text-foreground">{email}</span>
                        </>
                    ) : null}
                    .
                </Heading>

                {asksForAdmin ? (
                    <div className="mt-6 flex items-start gap-3 border border-amber-600 bg-amber-500/10 px-4 py-3.5 text-sm leading-relaxed text-foreground dark:border-amber-500">
                        <ShieldAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                        <p>
                            <span className="font-medium">This is the widest access SRA offers.</span> Approve it only if you ran the
                            command with <span className="font-mono">--admin</span>.
                        </p>
                    </div>
                ) : null}

                <dl className="mt-6 divide-y divide-foreground/10 border border-foreground/10">
                    <div className="px-4 py-3.5">
                        <dt className={ROW_LABEL}>Key name, chosen by the command</dt>
                        <dd className="mt-1.5 break-all font-mono text-xs">{request.name}</dd>
                    </div>
                    <div className="px-4 py-3.5">
                        <dt className={ROW_LABEL}>It can</dt>
                        <dd className="mt-2">
                            <ul className="space-y-2.5">
                                {request.scopes.map((scope) => (
                                    <ScopeRow key={scope} scope={scope} />
                                ))}
                            </ul>
                        </dd>
                    </div>
                    <div className="px-4 py-3.5">
                        <dt className={ROW_LABEL}>Valid until</dt>
                        <dd className="mt-1.5 text-sm">{expiryDate(request.days)}</dd>
                    </div>
                </dl>

                <p className="mt-6 border-l-2 border-foreground pl-3 text-sm leading-relaxed text-foreground">
                    If you did not just run <span className="whitespace-nowrap font-mono">{COMMAND}</span>, choose Cancel.
                </p>

                {error ? (
                    <p role="alert" className="mt-4 border-l-2 border-destructive bg-destructive/5 px-3 py-2.5 text-sm text-destructive">
                        {error} Try again, or run the command again.
                    </p>
                ) : null}

                {/* Admin: on a narrow screen the safe choice comes first. */}
                <div className={`mt-6 flex gap-3 sm:flex-row-reverse ${asksForAdmin ? "flex-col-reverse" : "flex-col"}`}>
                    <Button onClick={onApprove} disabled={working} className="w-full rounded-full sm:flex-1">
                        {working ? <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 motion-safe:animate-spin" /> : null}
                        {asksForAdmin ? "Approve admin access" : "Approve"}
                        {working ? null : <ArrowRight aria-hidden="true" className="ml-2 h-4 w-4" />}
                    </Button>
                    <Button
                        variant="outline"
                        onClick={onCancel}
                        disabled={working}
                        className="w-full rounded-full border-foreground/20 hover:bg-foreground/5 sm:flex-1"
                    >
                        Cancel
                    </Button>
                </div>
            </Card>

            <p className="mt-6 text-center text-sm text-muted-foreground">
                Not you?{" "}
                <button
                    type="button"
                    onClick={onSignOut}
                    className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    Sign out
                </button>
            </p>
            <p className="mt-1.5 text-center text-xs text-muted-foreground">
                You can revoke this key any time under Settings, API keys.
            </p>
        </Frame>
    )
}
