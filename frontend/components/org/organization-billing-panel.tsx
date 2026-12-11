"use client"

import Link from "next/link"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Button } from "@/components/ui/button"
import { Field, NativeSelect, Section } from "@/components/org/ui"
import { useAuthFetch } from "@/lib/hooks"
import {
    buildOrgInvoice,
    formatOrgUsd,
    ORG_COMING_SOON_FEATURES,
    MIN_ORG_SEATS,
    ORG_SERVER_REGIONS,
    orderOverLimit,
    orgRegionLabel,
    requestOrgBillingPreview,
    requestOrgBillingPortal,
    requestOrgCheckout,
    requestOrgPlanChange,
    requestOrgPlanPreview,
    type OrgInvoice,
    type OrgRegion,
    type OrgTaxPreview,
} from "@/lib/org-billing"
import { describeCheckoutReturn, describeImmediateCharge, formatChargeAmount, openBillingPortal, openCheckout } from "@/lib/team-checkout"
import { describeDedicatedServer, orgServersHref } from "@/lib/dedicated-server"
import { OrgQuoteRequest } from "@/components/org/org-quote-request"
import type { OrganizationRecord } from "@/types/organization"
import { countOrgHeadcount } from "@/lib/org-seats"

type Plan = { cycle: "monthly" | "annual"; people: number; serverRegion: OrgRegion | null }
type BillingPreview = { plan: Plan; invoice: OrgInvoice; taxPreview: OrgTaxPreview | null }
type PlanPreview = Extract<Awaited<ReturnType<typeof requestOrgPlanPreview>>, { kind: "preview" }> & { plan: Pick<Plan, "people" | "serverRegion"> }

const noSubscription = () => () => {}
// After paying, Dodo's webhook activates the Organization. Look again every few seconds for ~2 minutes.
const ACTIVATION_POLL_MS = 5000
const ACTIVATION_POLL_LIMIT = 24

export function OrganizationBillingPanel({
    organization,
    onRefresh,
}: {
    organization: OrganizationRecord
    onRefresh: () => Promise<void> | void
}) {
    const authFetch = useAuthFetch()
    const billing = organization.billing
    const roleCanBill = organization.myRole === "OWNER"
    const status = billing?.status ?? "TRIALING"
    // Paid people only: read-only Auditors are free viewers and never set the minimum.
    const memberCount = Math.max(1, organization.members
        ? countOrgHeadcount(organization.members, organization.invites).people
        : (organization._count?.members ?? 1))
    const [cycle, setCycle] = useState<Plan["cycle"]>("monthly")
    const [people, setPeople] = useState(Math.max(MIN_ORG_SEATS, memberCount, billing?.seatLimit ?? 0))
    const [serverRegion, setServerRegion] = useState<OrgRegion | null>(billing?.dedicatedServerRegion ?? null)
    const [preview, setPreview] = useState<BillingPreview | null>(null)
    const [planPreview, setPlanPreview] = useState<PlanPreview | null>(null)
    const [loading, setLoading] = useState(false)
    const [submitting, setSubmitting] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    // The server refused an order as over the online limit (our own check below usually catches it first).
    const [serverOverLimit, setServerOverLimit] = useState(false)
    const requestId = useRef(0)
    // The query string is only known in the browser; the server render sees none.
    const search = useSyncExternalStore(noSubscription, () => window.location.search, () => "")
    const returned = describeCheckoutReturn(new URLSearchParams(search))
    const returnedFromOrgCheckout = new URLSearchParams(search).get("billing") === "organization"
    const awaitingActivation = returnedFromOrgCheckout && returned?.tone !== "error" && status !== "ACTIVE"
    const [pollExpired, setPollExpired] = useState(false)
    const refreshRef = useRef(onRefresh)
    useEffect(() => { refreshRef.current = onRefresh })

    // Coming back from the payment page with Back restores this page as it was left, mid-"Opening
    // payment...". Make it usable again.
    useEffect(() => {
        const onShow = (event: PageTransitionEvent) => {
            if (!event.persisted) return
            setSubmitting(false)
            setLoading(false)
        }
        window.addEventListener("pageshow", onShow)
        return () => window.removeEventListener("pageshow", onShow)
    }, [])

    useEffect(() => {
        if (!awaitingActivation) return
        let ticks = 0
        const timer = setInterval(() => {
            ticks += 1
            void refreshRef.current()
            if (ticks >= ACTIVATION_POLL_LIMIT) {
                clearInterval(timer)
                setPollExpired(true)
            }
        }, ACTIVATION_POLL_MS)
        return () => clearInterval(timer)
    }, [awaitingActivation])

    const initialPlan = (): Plan => ({ cycle, people, serverRegion })
    // A past-due plan that still has a Dodo subscription is fixed in Manage billing, not by buying again.
    const dedicatedServer = describeDedicatedServer(organization)
    const serversHref = orgServersHref(organization.slug)
    const activePlan = status === "ACTIVE" || (status === "PAST_DUE" && Boolean(billing?.paidViaCheckout))
    const manualPlan = status === "MANUAL"
    const canStartCheckout = roleCanBill && !activePlan && !manualPlan

    const updateChoices = (change: Partial<Plan>) => {
        requestId.current += 1
        setPreview(null)
        setPlanPreview(null)
        setMessage(null)
        setServerOverLimit(false)
        if (change.cycle) setCycle(change.cycle)
        if (change.people !== undefined) setPeople(change.people)
        if (change.serverRegion !== undefined) setServerRegion(change.serverRegion)
    }

    const handlePreview = async () => {
        const plan = initialPlan()
        const id = ++requestId.current
        setLoading(true)
        setMessage(null)
        const result = await requestOrgBillingPreview(authFetch, organization.slug, plan)
        if (id !== requestId.current) return
        setLoading(false)
        if (result.kind === "preview") {
            if (!invoiceMatchesPlan(result.invoice, plan)) {
                setMessage("We could not verify this price. Please review your choices and try again.")
                return
            }
            setPreview({ plan, invoice: result.invoice, taxPreview: result.taxPreview })
        } else if (result.kind === "over-limit") {
            setServerOverLimit(true)
        } else {
            setMessage(result.kind === "signin" ? "Please sign in again to continue." : result.message)
        }
    }

    const handleCheckout = async () => {
        const shown = preview
        if (!shown || !invoiceMatchesPlan(shown.invoice, shown.plan) || !samePlan(shown.plan, initialPlan())) return
        setSubmitting(true)
        setMessage(null)
        const result = await requestOrgCheckout(authFetch, organization.slug, shown.plan)
        if (result.kind === "redirect") {
            openCheckout(result.url)
            return
        }
        setSubmitting(false)
        if (result.kind === "over-limit") {
            setPreview(null)
            setServerOverLimit(true)
            return
        }
        setMessage(result.kind === "signin" ? "Please sign in again to continue." : result.message)
    }

    const handleChangePlanPreview = async () => {
        const choice = { people, serverRegion }
        const id = ++requestId.current
        setLoading(true)
        setMessage(null)
        const result = await requestOrgPlanPreview(authFetch, organization.slug, choice)
        if (id !== requestId.current) return
        setLoading(false)
        if (result.kind === "over-limit") {
            setServerOverLimit(true)
            return
        }
        if (result.kind !== "preview") {
            setMessage(result.kind === "signin" ? "Please sign in again to continue." : result.message)
            return
        }
        if (result.people !== choice.people || result.seatLimit !== choice.people || result.serverRegion !== choice.serverRegion) {
            setMessage("We could not verify this price. Please review your choices and try again.")
            return
        }
        setPlanPreview({ ...result, plan: choice })
    }

    const handleConfirmPlanChange = async () => {
        const shown = planPreview
        if (!shown || shown.people !== people || shown.serverRegion !== serverRegion
            || shown.plan.people !== people || shown.plan.serverRegion !== serverRegion) return
        setSubmitting(true)
        setMessage(null)
        const result = await requestOrgPlanChange(authFetch, organization.slug, shown.plan)
        if (result.kind === "redirect") {
            openBillingPortal(result.url)
            return
        }
        setSubmitting(false)
        setPlanPreview(null)
        if (result.kind === "over-limit") {
            setServerOverLimit(true)
            return
        }
        if (result.kind === "pending") {
            const setup = result.setupFee && result.setupFee.amountCents > 0
                ? ` The ${formatChargeAmount(result.setupFee.amountCents, result.setupFee.currency)} server setup is billed separately by our team.`
                : ""
            setMessage(`The change to ${result.seatLimit} people is being applied. Your billing summary will update when it is confirmed.${setup}`)
            await onRefresh()
            return
        }
        setMessage(result.kind === "signin" ? "Please sign in again to continue." : result.message)
    }

    const handlePortal = async () => {
        setLoading(true)
        setMessage(null)
        const result = await requestOrgBillingPortal(authFetch, organization.slug)
        if (result.kind === "redirect") {
            openBillingPortal(result.url)
            return
        }
        setLoading(false)
        setMessage(result.kind === "signin" ? "Please sign in again to manage billing." : result.message)
    }

    const choicesLocked = loading || preview !== null
    const planChoicesLocked = loading || planPreview !== null

    // Orders over the online limit are quoted by our team. The same rule the server applies: a new
    // purchase is judged on everything due today, a change on the new recurring price when it grows.
    const limitCents = billing?.orderLimitCents ?? null
    const newInvoice = buildOrgInvoice({ cycle, people, serverRegion })
    const newOverLimit = orderOverLimit(newInvoice.subtotalCents, limitCents)
    const planCycle: Plan["cycle"] = billing?.billingCycle === "annual" ? "annual" : "monthly"
    const heldPlan = buildOrgInvoice({ cycle: planCycle, people: billing?.seatLimit ?? MIN_ORG_SEATS, serverRegion: billing?.dedicatedServerRegion ?? null })
    const changedPlan = buildOrgInvoice({ cycle: planCycle, people: validPeople(people, memberCount) ? people : billing?.seatLimit ?? MIN_ORG_SEATS, serverRegion })
    const changeOverLimit = changedPlan.recurringSubtotalCents > heldPlan.recurringSubtotalCents
        && orderOverLimit(changedPlan.recurringSubtotalCents, limitCents)

    return (
        <Section id="billing" label="Billing" bodyClassName="space-y-5 p-5">
            {returned && returnedFromOrgCheckout && (
                <p role={returned.tone === "error" ? "alert" : "status"}
                    className={`rounded-lg border px-4 py-3 text-sm ${returned.tone === "error" ? "border-destructive/40 text-destructive" : "border-foreground/15 text-foreground"}`}>
                    {status === "ACTIVE" && returned.tone !== "error" ? "Thank you. Your Organization plan is active." : returned.text}
                </p>
            )}
            {pollExpired && awaitingActivation && (
                <p role="status" className="text-sm text-muted-foreground">
                    Still waiting for the payment to be confirmed. Refresh this page in a few minutes. If your Organization is not active within an hour, contact support and we will activate it.
                </p>
            )}
            {manualPlan ? (
                <p className="text-sm text-muted-foreground">Billing for this Organization is handled by the SRA team.</p>
            ) : activePlan ? (
                <div className="space-y-4">
                    <div className="grid gap-3 text-sm sm:grid-cols-2">
                        <Summary label="Plan" value="Organization" />
                        <Summary label="Billing cycle" value={billing?.billingCycle === "annual" ? "Annual" : "Monthly"} />
                        <Summary label="People" value={`${billing?.seatLimit ?? 1} seats`} />
                        <Summary label="Dedicated indexing server" value={orgRegionLabel(billing?.dedicatedServerRegion)} />
                        <Summary label="Next renewal" value={formatDate(billing?.currentPeriodEnd)} />
                    </div>
                    {dedicatedServer.owned && (
                        <p className="text-sm text-muted-foreground">
                            {dedicatedServer.text}{" "}
                            <Link href={orgServersHref(organization.slug)} className="underline underline-offset-2">Manage indexing</Link>
                        </p>
                    )}
                    {status === "PAST_DUE" && <p className="text-sm text-amber-700">Your payment needs attention. Manage billing to update your payment details.</p>}
                    {roleCanBill && (
                        <div className="flex flex-wrap gap-2">
                            {status === "ACTIVE" && <Button type="button" variant="outline" onClick={() => { setPeople(billing?.seatLimit ?? 1); setServerRegion(billing?.dedicatedServerRegion ?? null); setPlanPreview(null); setMessage(null) }}>Change seats or server</Button>}
                            {billing?.hasBillingPortal && <Button type="button" variant="outline" onClick={handlePortal} disabled={loading}>{loading ? "Opening..." : "Manage billing"}</Button>}
                        </div>
                    )}
                    {roleCanBill && status === "ACTIVE" && (
                        <div className="space-y-3 border-t border-border pt-4">
                            <div className="grid gap-3 sm:grid-cols-2">
                                <Field label="People (cannot be below current member count)">
                                    <input aria-label="People" type="number" min={Math.max(memberCount, MIN_ORG_SEATS)} max={10000} value={people || ""}
                                        onChange={(event) => updateChoices({ people: parsePeople(event.target.value) })}
                                        disabled={planChoicesLocked} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50" />
                                    {peopleError(people, memberCount) && <span role="alert" className="mt-1 block text-xs text-destructive">{peopleError(people, memberCount)}</span>}
                                </Field>
                                <Field label="Dedicated indexing server">
                                    <NativeSelect aria-label="Dedicated indexing server" value={serverRegion ?? "none"}
                                        onChange={(event) => updateChoices({ serverRegion: event.target.value === "none" ? null : event.target.value as OrgRegion })}
                                        disabled={planChoicesLocked}>
                                        <option value="none">None</option>
                                        {ORG_SERVER_REGIONS.map((region) => <option key={region.id} value={region.id}>{region.label} ({billing?.billingCycle === "annual" ? `${formatOrgUsd(region.annualCents)}/year` : `${formatOrgUsd(region.monthlyCents)}/month`})</option>)}
                                    </NativeSelect>
                                    <ServerHint serversHref={serversHref} />
                                </Field>
                            </div>
                            {(changeOverLimit || serverOverLimit) ? (
                                <OrgQuoteRequest key={`${planCycle}:${changedPlan.people}:${serverRegion}`} orgSlug={organization.slug} plan={{ cycle: planCycle, people: changedPlan.people, serverRegion }}
                                    totalCents={changedPlan.recurringSubtotalCents} limitCents={limitCents} />
                            ) : !planPreview ? <Button type="button" variant="outline" onClick={handleChangePlanPreview} disabled={loading || !validPeople(people, memberCount) || (people === billing?.seatLimit && serverRegion === (billing?.dedicatedServerRegion ?? null))}>{loading ? "Checking price..." : "Preview change"}</Button> : (
                                <div className="space-y-3 rounded-lg border border-border p-4" aria-label="Confirm organization plan change">
                                    <p className="text-sm font-medium">{describeOrgCharge(planPreview.immediateCharge)}</p>
                                    {planPreview.setupFee && planPreview.setupFee.amountCents > 0 && (
                                        <p className="text-sm">Server setup: {formatChargeAmount(planPreview.setupFee.amountCents, planPreview.setupFee.currency)} one time. Our team bills this separately and gets in touch to set the server up.</p>
                                    )}
                                    {planPreview.nextBillingDate && <p className="text-xs text-muted-foreground">Next billing date: {formatDate(planPreview.nextBillingDate)}</p>}
                                    <div className="flex gap-2">
                                        <Button type="button" variant="outline" onClick={() => setPlanPreview(null)} disabled={submitting}>Change choices</Button>
                                        <Button type="button" onClick={handleConfirmPlanChange} disabled={submitting}>{submitting ? "Applying..." : "Confirm"}</Button>
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            ) : (
                <>
                    {status === "TRIALING" && <p className="text-sm text-muted-foreground">Your 7-day trial needs no card and uses keyword search only.</p>}
                    <PlanChoices cycle={cycle} people={people} serverRegion={serverRegion}
                        memberCount={memberCount} locked={choicesLocked} showInvoice={!preview} serversHref={serversHref} onChange={updateChoices} />
                    {(newOverLimit || serverOverLimit) && canStartCheckout ? (
                        <OrgQuoteRequest key={`${cycle}:${newInvoice.people}:${serverRegion}`} orgSlug={organization.slug} plan={{ cycle, people: newInvoice.people, serverRegion }}
                            totalCents={newInvoice.subtotalCents} limitCents={limitCents} />
                    ) : !preview ? <Button type="button" onClick={handlePreview} disabled={!canStartCheckout || loading || !validPeople(people, memberCount)}>{loading ? "Checking price..." : "Preview invoice"}</Button> : (
                        <div className="space-y-4 rounded-lg border border-border p-4" aria-label="Organization invoice preview">
                            <InvoiceView invoice={preview.invoice} taxPreview={preview.taxPreview} />
                            <div className="flex flex-wrap gap-2">
                                <Button type="button" variant="outline" onClick={() => setPreview(null)} disabled={submitting}>Change choices</Button>
                                <Button type="button" onClick={handleCheckout} disabled={submitting || !samePlan(preview.plan, initialPlan())}>{submitting ? "Opening payment..." : "Continue to payment"}</Button>
                            </div>
                        </div>
                    )}
                </>
            )}
            {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
            {!roleCanBill && !manualPlan && <p className="text-xs text-muted-foreground">Only the Organization owner can manage billing.</p>}
        </Section>
    )
}

function PlanChoices({ cycle, people, serverRegion, memberCount, locked, showInvoice, serversHref, onChange }: {
    cycle: Plan["cycle"]; people: number; serverRegion: OrgRegion | null
    memberCount: number; locked: boolean; showInvoice: boolean; serversHref: string; onChange: (change: Partial<Plan>) => void
}) {
    const invoice = buildOrgInvoice({ cycle, people, serverRegion })
    return (
        <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Billing cycle">
                    <NativeSelect aria-label="Billing cycle" value={cycle} onChange={(event) => onChange({ cycle: event.target.value as Plan["cycle"] })} disabled={locked}>
                        <option value="monthly">Monthly</option><option value="annual">Annual (2 months free)</option>
                    </NativeSelect>
                </Field>
                <Field label={`People (the base plan includes ${MIN_ORG_SEATS})`}>
                    <input aria-label="People" type="number" min={Math.max(memberCount, MIN_ORG_SEATS)} max={10000} value={people || ""}
                        onChange={(event) => onChange({ people: parsePeople(event.target.value) })}
                        disabled={locked} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50" />
                    {peopleError(people, memberCount) && <span role="alert" className="mt-1 block text-xs text-destructive">{peopleError(people, memberCount)}</span>}
                </Field>
                <Field label="Dedicated indexing server">
                    <NativeSelect aria-label="Dedicated indexing server" value={serverRegion ?? "none"}
                        onChange={(event) => onChange({ serverRegion: event.target.value === "none" ? null : event.target.value as OrgRegion })} disabled={locked}>
                        <option value="none">None</option>
                        {ORG_SERVER_REGIONS.map((region) => <option key={region.id} value={region.id}>{region.label} ({formatOrgUsd(cycle === "annual" ? region.annualCents : region.monthlyCents)}/{cycle === "annual" ? "year" : "month"})</option>)}
                    </NativeSelect>
                    <ServerHint serversHref={serversHref} />
                </Field>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
                {ORG_COMING_SOON_FEATURES.map((feature) => <div key={feature.id} aria-disabled="true" className="rounded-lg border border-border/70 p-3 text-sm opacity-70">
                    <span>{feature.label}</span><p className="mt-1 text-xs text-muted-foreground">Coming soon · $0 · Not available yet</p>
                </div>)}
            </div>
            {showInvoice && (
                <div className="rounded-lg border border-border p-4">
                    <InvoiceView invoice={invoice} taxPreview={null} showPreviewNote={false} />
                    {cycle === "annual" && <p className="mt-3 text-sm text-green-700">Save {formatOrgUsd(invoice.annualSavingsCents)} each year. Annual billing includes 2 months free.</p>}
                </div>
            )}
        </div>
    )
}

function InvoiceView({ invoice, taxPreview, showPreviewNote = true }: { invoice: OrgInvoice; taxPreview: OrgTaxPreview | null; showPreviewNote?: boolean }) {
    // Dodo reports $0 tax when it does not yet know where the buyer is. Only show tax and a taxed
    // total once it names a country; otherwise say the total is before tax.
    const taxKnown = Boolean(taxPreview && taxPreview.billingCountry && typeof taxPreview.taxCents === "number" && typeof taxPreview.totalCents === "number")
    const dueToday = taxKnown ? (taxPreview?.totalCents as number) : invoice.subtotalCents
    return <div className="space-y-2 text-sm">
        <h3 className="font-medium">Itemized invoice</h3>
        <ul className="space-y-2">
            {invoice.items.map((item) => <li key={item.id} className="flex justify-between gap-4"><span>{item.label}<span className="ml-1 text-xs text-muted-foreground">{item.cadence === "one_time" ? "once" : item.cadence === "annual" ? "per year" : "per month"}</span></span><span className="tabular-nums">{formatOrgUsd(item.amountCents)}</span></li>)}
        </ul>
        <div className="border-t border-border pt-2 flex justify-between"><span>Subtotal</span><span>{formatOrgUsd(invoice.subtotalCents)}</span></div>
        {taxKnown ? <div className="flex justify-between"><span>Tax</span><span>{formatOrgUsd(taxPreview?.taxCents as number)}</span></div> : <p className="text-xs text-muted-foreground">Tax is added at checkout, based on your billing country.</p>}
        <div className="flex justify-between font-medium"><span>{taxKnown ? "Due today" : "Due today (before tax)"}</span><span>{formatOrgUsd(dueToday)}</span></div>
        <div className="flex justify-between text-muted-foreground"><span>Per period</span><span>{formatOrgUsd(invoice.recurringSubtotalCents)} {invoice.cycle === "annual" ? "per year" : "per month"}</span></div>
        {showPreviewNote && taxPreview?.nextBillingDate && <p className="text-xs text-muted-foreground">Next billing date: {formatDate(taxPreview.nextBillingDate)}</p>}
    </div>
}

/** The add-on is a server we run. Someone who already has their own does not need to buy one. */
function ServerHint({ serversHref }: { serversHref: string }) {
    return (
        <span className="mt-1 block text-xs text-muted-foreground">
            A server we run for you, for search by meaning. Already have your own? You do not need this: connect it under{" "}
            <Link href={serversHref} className="underline underline-offset-2">Servers &amp; indexing</Link> at no charge.
        </span>
    )
}

function Summary({ label, value }: { label: string; value: string }) {
    return <div><p className="text-xs text-muted-foreground">{label}</p><p className="font-medium">{value}</p></div>
}

function invoiceMatchesPlan(invoice: OrgInvoice, plan: Plan) {
    return invoice.cycle === plan.cycle && invoice.people === plan.people && invoice.serverRegion === plan.serverRegion
}

/** What was typed, as a whole number. Not clamped: "12" is typed as "1" then "12", and "1" must not jump to the minimum. */
function parsePeople(raw: string): number {
    const n = Math.trunc(Number(raw))
    return Number.isFinite(n) && n > 0 ? n : 0
}

function peopleError(people: number, memberCount: number): string | null {
    if (people <= 0) return null
    if (people < MIN_ORG_SEATS) return `At least ${MIN_ORG_SEATS}: the base plan includes ${MIN_ORG_SEATS} people.`
    if (people < memberCount) return `At least ${memberCount} (your current members).`
    if (people > 10000) return "At most 10,000."
    return null
}

function validPeople(people: number, memberCount: number): boolean {
    return people >= Math.max(memberCount, MIN_ORG_SEATS) && people <= 10000
}

function samePlan(a: Plan, b: Plan) {
    return a.cycle === b.cycle && a.people === b.people && a.serverRegion === b.serverRegion
}

function describeOrgCharge(charge: PlanPreview["immediateCharge"]): string {
    if (!charge) return "Nothing is due today."
    return describeImmediateCharge(charge)
}

function formatDate(value?: string | null) {
    if (!value) return "Not available"
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? "Not available" : new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date)
}
