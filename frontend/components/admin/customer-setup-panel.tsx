"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import { Field, Loading, NativeSelect, Notice, Section } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { AdminOrgRecord, AdminOrgsOverview, PlatformAdminRole } from "@/lib/admin-api";

export type ServerRegion = "US" | "INDIA" | "EU" | "APAC";

/** What the form sends for an organization. Always a manual plan: nothing here is billed by Dodo. */
export interface OrgSetupInput {
    planTier: "ORGANIZATION" | "ENTERPRISE";
    status: "MANUAL";
    seatLimit: number;
    billingCycle: "monthly" | "annual";
    dedicatedServerRegion: ServerRegion | null;
    onboardingStatus: "ACTIVE" | "IN_PROGRESS";
    /** Only with a server: the customer's pages show it as set up. */
    dedicatedServerReady?: boolean;
    /** Send the customer a short confirmation, to this address and only when given. */
    confirmationEmail?: string;
    opsNotes: string;
}

export interface TeamSetupInput {
    email: string;
    plan: "TEAM";
    teamExtraSeats: number;
    /** Send the customer a short confirmation to the account email. */
    notifyCustomer?: boolean;
    /** ISO time the plan ends; null means it never expires. */
    planPeriodEnd: string | null;
    note: string;
}

/** Resolves to a warning to show the admin (such as a live Dodo subscription to cancel), or null. */
type SetupResult = Promise<string | null>;

const REGION_LABELS: Record<ServerRegion, string> = { US: "US", INDIA: "India", EU: "EU", APAC: "Asia-Pacific" };
const TEAM_BASE_PEOPLE = 5;
const NOTE_MAX = 240;

const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const endOfDayIso = (date: string) => `${date}T23:59:59.000Z`;
const formatDate = (date: string) =>
    new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${date}T12:00:00.000Z`));

export function CustomerSetupPanel({
    data,
    loading,
    callerRole,
    onSetupOrg,
    onSetupTeam,
}: {
    data: AdminOrgsOverview | null;
    loading: boolean;
    callerRole: PlatformAdminRole;
    onSetupOrg: (orgId: string, input: OrgSetupInput) => SetupResult;
    onSetupTeam: (input: TeamSetupInput) => SetupResult;
}) {
    const canMutate = callerRole === "FULL_ADMIN";
    const [kind, setKind] = useState<"org" | "team">("org");
    const [warning, setWarning] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);

    if (loading && !data) return <Loading label="Loading organizations" />;

    const organizations = data?.organizations || [];

    return (
        <div className="space-y-5">
            <Notice tone="warning">
                <p className="font-medium">Use this for a customer we set up by hand: an order over the online limit, or someone who asked to be set up individually.</p>
                <p className="mt-1">Nothing here collects money. Invoice or take payment first, then record what was agreed. A manual plan never renews or expires by itself.</p>
            </Notice>
            {!canMutate && <Notice>Only a full admin can set up a customer. You can read this page but not submit it.</Notice>}
            {done && <Notice tone="success" role="status">{done}</Notice>}
            {warning && <Notice tone="warning" role="alert">{warning}</Notice>}

            <div role="tablist" aria-label="Customer type" className="flex gap-2">
                {([["org", "Organization"], ["team", "Team (one person)"]] as const).map(([id, label]) => (
                    <Button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={kind === id}
                        variant={kind === id ? "default" : "outline"}
                        onClick={() => { setKind(id); setDone(null); setWarning(null); }}
                    >
                        {label}
                    </Button>
                ))}
            </div>

            {kind === "org" ? (
                <OrgSetupForm
                    organizations={organizations}
                    canMutate={canMutate}
                    onSubmit={async (orgId, input) => {
                        const result = await onSetupOrg(orgId, input);
                        setWarning(result);
                        setDone("Organization set up. It now shows as a manual plan.");
                    }}
                />
            ) : (
                <TeamSetupForm
                    canMutate={canMutate}
                    onSubmit={async (input) => {
                        const result = await onSetupTeam(input);
                        setWarning(result);
                        setDone(`Team set up for ${input.email.trim().toLowerCase()}.`);
                    }}
                />
            )}
        </div>
    );
}

function OrgSetupForm({
    organizations,
    canMutate,
    onSubmit,
}: {
    organizations: AdminOrgRecord[];
    canMutate: boolean;
    onSubmit: (orgId: string, input: OrgSetupInput) => Promise<void>;
}) {
    const [orgId, setOrgId] = useState("");
    const [people, setPeople] = useState("");
    const [cycle, setCycle] = useState<"monthly" | "annual">("annual");
    const [tier, setTier] = useState<OrgSetupInput["planTier"]>("ORGANIZATION");
    const [region, setRegion] = useState<ServerRegion | "">("");
    const [serverReady, setServerReady] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [confirmTo, setConfirmTo] = useState("");
    const [note, setNote] = useState("");
    const [reviewing, setReviewing] = useState(false);
    const [busy, setBusy] = useState(false);

    const org = organizations.find((o) => o.id === orgId) || null;
    const seats = Number.parseInt(people, 10);
    const seatsOk = Number.isInteger(seats) && seats >= 1 && seats <= 10000;
    const belowMembers = org && seatsOk && seats < org.readiness.membersCount;
    const valid = Boolean(org) && seatsOk && !belowMembers && note.trim().length > 0 && (!confirm || isEmail(confirmTo));

    const build = (): OrgSetupInput => ({
        planTier: tier,
        status: "MANUAL",
        seatLimit: seats,
        billingCycle: cycle,
        dedicatedServerRegion: region || null,
        onboardingStatus: region && !serverReady ? "IN_PROGRESS" : "ACTIVE",
        // Always sent with a server, so unticking really removes an earlier mark.
        ...(region ? { dedicatedServerReady: serverReady } : {}),
        ...(confirm ? { confirmationEmail: confirmTo.trim().toLowerCase() } : {}),
        opsNotes: note.trim().slice(0, NOTE_MAX),
    });

    const submit = async () => {
        if (!org || !valid || !canMutate) return;
        setBusy(true);
        try {
            await onSubmit(org.id, build());
            setReviewing(false);
            setOrgId("");
            setPeople("");
            setNote("");
            setRegion("");
            setServerReady(false);
            setConfirm(false);
            setConfirmTo("");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not set up this organization");
        } finally {
            setBusy(false);
        }
    };

    return (
        <Section label="Set up for this customer: Organization" bodyClassName="space-y-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Organization">
                    <NativeSelect aria-label="Organization" value={orgId} disabled={reviewing} onChange={(e) => setOrgId(e.target.value)}>
                        <option value="">Choose an organization</option>
                        {organizations.map((o) => (
                            <option key={o.id} value={o.id}>{o.slug} ({o.readiness.membersCount} members, {o.billing.status.toLowerCase()})</option>
                        ))}
                    </NativeSelect>
                </Field>
                <Field label="People">
                    <Input aria-label="People" type="number" min={1} max={10000} value={people} disabled={reviewing} onChange={(e) => setPeople(e.target.value)} />
                </Field>
                <Field label="Billing cycle">
                    <NativeSelect aria-label="Billing cycle" value={cycle} disabled={reviewing} onChange={(e) => setCycle(e.target.value as "monthly" | "annual")}>
                        <option value="annual">Annual</option>
                        <option value="monthly">Monthly</option>
                    </NativeSelect>
                </Field>
                <Field label="Plan">
                    <NativeSelect aria-label="Plan" value={tier} disabled={reviewing} onChange={(e) => setTier(e.target.value as OrgSetupInput["planTier"])}>
                        <option value="ORGANIZATION">Organization</option>
                        <option value="ENTERPRISE">Enterprise</option>
                    </NativeSelect>
                </Field>
                <Field label="Dedicated indexing server">
                    <NativeSelect aria-label="Dedicated indexing server" value={region} disabled={reviewing} onChange={(e) => { setRegion(e.target.value as ServerRegion | ""); setServerReady(false); }}>
                        <option value="">None</option>
                        {(Object.keys(REGION_LABELS) as ServerRegion[]).map((r) => <option key={r} value={r}>{REGION_LABELS[r]}</option>)}
                    </NativeSelect>
                </Field>
                {region && (
                    <label className="flex items-center gap-2 self-end pb-2 text-sm">
                        <input type="checkbox" checked={serverReady} disabled={reviewing} onChange={(e) => setServerReady(e.target.checked)} />
                        The server is already set up
                    </label>
                )}
                <label className="flex items-center gap-2 self-end pb-2 text-sm">
                    <input type="checkbox" checked={confirm} disabled={reviewing} onChange={(e) => setConfirm(e.target.checked)} />
                    Email the customer a confirmation
                </label>
                {confirm && (
                    <Field label="Send it to">
                        <Input aria-label="Confirmation email" type="email" value={confirmTo} disabled={reviewing} onChange={(e) => setConfirmTo(e.target.value)} placeholder="owner@company.com" />
                    </Field>
                )}
            </div>
            <Field label={`What was agreed (price, invoice number). ${note.length}/${NOTE_MAX}`}>
                <Textarea aria-label="What was agreed" rows={3} maxLength={NOTE_MAX} value={note} disabled={reviewing} onChange={(e) => setNote(e.target.value)} />
            </Field>
            {belowMembers && org && (
                <Notice role="alert">{org.slug} already has {org.readiness.membersCount} members. Choose at least that many people.</Notice>
            )}

            {!reviewing ? (
                <Button type="button" disabled={!valid || !canMutate} onClick={() => setReviewing(true)}>Review</Button>
            ) : (
                <div className="space-y-3 rounded-lg border border-border p-4" aria-label="Review organization setup">
                    <p className="text-sm font-medium">This will set {org?.slug} to:</p>
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                        <li>{tier === "ENTERPRISE" ? "Enterprise" : "Organization"} plan, managed by hand (never renews or expires on its own)</li>
                        <li>{seats} people, billed {cycle}</li>
                        <li>{region ? `Dedicated server in ${REGION_LABELS[region]}, ${serverReady ? "already set up" : "setup still to do"}` : "No dedicated server"}</li>
                        {confirm && <li>Confirmation email to {confirmTo.trim().toLowerCase()}</li>}
                        <li>Note: {note.trim()}</li>
                    </ul>
                    <p className="text-xs text-muted-foreground">If this organization still has a Dodo subscription, you will be told to cancel it so the customer is not billed twice.</p>
                    <div className="flex gap-2">
                        <Button type="button" variant="outline" disabled={busy} onClick={() => setReviewing(false)}>Back</Button>
                        <Button type="button" disabled={busy} onClick={submit}>{busy ? "Setting up..." : "Confirm set up"}</Button>
                    </div>
                </div>
            )}
        </Section>
    );
}

function TeamSetupForm({ canMutate, onSubmit }: { canMutate: boolean; onSubmit: (input: TeamSetupInput) => Promise<void> }) {
    const [email, setEmail] = useState("");
    const [extra, setExtra] = useState("0");
    const [paidThrough, setPaidThrough] = useState("");
    const [openEnded, setOpenEnded] = useState(false);
    const [notify, setNotify] = useState(false);
    const [note, setNote] = useState("");
    const [reviewing, setReviewing] = useState(false);
    const [busy, setBusy] = useState(false);

    const extraSeats = Number.parseInt(extra, 10);
    const extraOk = Number.isInteger(extraSeats) && extraSeats >= 0 && extraSeats <= 50;
    const dateOk = openEnded || /^\d{4}-\d{2}-\d{2}$/.test(paidThrough);
    const valid = isEmail(email) && extraOk && dateOk && note.trim().length > 0;

    const submit = async () => {
        if (!valid || !canMutate) return;
        setBusy(true);
        try {
            await onSubmit({
                email: email.trim().toLowerCase(),
                plan: "TEAM",
                teamExtraSeats: extraSeats,
                ...(notify ? { notifyCustomer: true } : {}),
                planPeriodEnd: openEnded ? null : endOfDayIso(paidThrough),
                note: note.trim().slice(0, NOTE_MAX),
            });
            setReviewing(false);
            setEmail("");
            setExtra("0");
            setPaidThrough("");
            setNotify(false);
            setNote("");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not set up this account");
        } finally {
            setBusy(false);
        }
    };

    return (
        <Section label="Set up for this customer: Team" bodyClassName="space-y-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Account email">
                    <Input aria-label="Account email" type="email" value={email} disabled={reviewing} onChange={(e) => setEmail(e.target.value)} placeholder="person@company.com" />
                </Field>
                <Field label={`Extra people (0 to 50, on top of ${TEAM_BASE_PEOPLE})`}>
                    <Input aria-label="Extra people" type="number" min={0} max={50} value={extra} disabled={reviewing} onChange={(e) => setExtra(e.target.value)} />
                </Field>
                <Field label="Paid through">
                    <Input aria-label="Paid through" type="date" value={paidThrough} disabled={reviewing || openEnded} onChange={(e) => setPaidThrough(e.target.value)} />
                </Field>
                <label className="flex items-center gap-2 self-end pb-2 text-sm">
                    <input type="checkbox" checked={openEnded} disabled={reviewing} onChange={(e) => setOpenEnded(e.target.checked)} />
                    No end date (never expires)
                </label>
                <label className="flex items-center gap-2 text-sm sm:col-span-2">
                    <input type="checkbox" checked={notify} disabled={reviewing} onChange={(e) => setNotify(e.target.checked)} />
                    Email the customer a confirmation (to the account email)
                </label>
            </div>
            <Field label={`What was agreed (price, invoice number). ${note.length}/${NOTE_MAX}`}>
                <Textarea aria-label="What was agreed" rows={3} maxLength={NOTE_MAX} value={note} disabled={reviewing} onChange={(e) => setNote(e.target.value)} />
            </Field>
            {extra !== "" && !extraOk && <Notice role="alert">Extra people must be a whole number from 0 to 50. For more, set up an Organization instead.</Notice>}

            {!reviewing ? (
                <Button type="button" disabled={!valid || !canMutate} onClick={() => setReviewing(true)}>Review</Button>
            ) : (
                <div className="space-y-3 rounded-lg border border-border p-4" aria-label="Review team setup">
                    <p className="text-sm font-medium">This will set {email.trim().toLowerCase()} to:</p>
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                        <li>Team plan for {TEAM_BASE_PEOPLE + extraSeats} people ({TEAM_BASE_PEOPLE} included{extraSeats ? `, plus ${extraSeats}` : ""}), 20 free viewers</li>
                        <li>{openEnded ? "No end date: it stays on until you change it" : `Active until ${formatDate(paidThrough)}, with 2 days of grace. Renew it before then.`}</li>
                        {notify && <li>Confirmation email to {email.trim().toLowerCase()}</li>}
                        <li>Note: {note.trim()}</li>
                    </ul>
                    <p className="text-xs text-muted-foreground">With no end date, if the account still has a Dodo subscription you will be told to cancel it so the customer is not billed twice.</p>
                    <div className="flex gap-2">
                        <Button type="button" variant="outline" disabled={busy} onClick={() => setReviewing(false)}>Back</Button>
                        <Button type="button" disabled={busy} onClick={submit}>{busy ? "Setting up..." : "Confirm set up"}</Button>
                    </div>
                </div>
            )}
        </Section>
    );
}
