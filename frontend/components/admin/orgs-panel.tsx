"use client";

import React, { useState } from "react";
import { Building2, Check, Copy, CreditCard, KeyRound, Link2, Server } from "lucide-react";
import { toast } from "sonner";
import { Loading, NativeSelect, Notice, Section, StatusBadge } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { RefundAnswer } from "@/components/admin/refund-answer";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ORG_INCLUDED_PEOPLE } from "@/lib/org-billing";
import type { AdminOrgRecord, AdminOrgsOverview, PlatformAdminRole, RefundCheckResult } from "@/lib/admin-api";

export interface OrgBillingUpdateInput {
    planTier?: AdminOrgRecord["billing"]["planTier"];
    status?: AdminOrgRecord["billing"]["status"];
    onboardingStatus?: AdminOrgRecord["billing"]["onboardingStatus"];
    seatLimit?: number;
    /** ISO time the 7 day trial ends. Only read while the status is TRIALING. */
    trialEndsAt?: string | null;
    opsNotes?: string | null;
    /** Our team has started work on the dedicated server: the setup fee stops being refundable. */
    dedicatedServerWorkStarted?: boolean;
}

/** "2026-12-16" from an ISO time, for a date input. */
const toDateInput = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");

function billingTone(status: AdminOrgRecord["billing"]["status"]) {
    if (status === "ACTIVE" || status === "MANUAL") return "success";
    if (status === "PAST_DUE") return "warning";
    return "neutral";
}

function onboardingTone(status: AdminOrgRecord["billing"]["onboardingStatus"]) {
    if (status === "ACTIVE") return "success";
    if (status === "NEEDS_SETUP" || status === "IN_PROGRESS") return "warning";
    return "neutral";
}

export function OrgsPanel({
    data,
    loading,
    callerRole,
    onUpdateBilling,
    onProvisionTei,
    onCreateSetupInvite,
    onCreateSetupFeeLink,
    onCheckRefund,
}: {
    data: AdminOrgsOverview | null;
    loading: boolean;
    callerRole: PlatformAdminRole;
    onUpdateBilling: (orgId: string, patch: OrgBillingUpdateInput) => Promise<void>;
    onProvisionTei: (orgId: string, opsManagedTeiUrl: string | null) => Promise<void>;
    onCreateSetupInvite: (orgId: string, email: string) => Promise<string>;
    /** Creates the one-off $149 setup fee link (a payment, no subscription) and returns its URL. */
    onCreateSetupFeeLink?: (orgId: string, email: string) => Promise<string>;
    /** Asks whether the plan refund window or the setup fee refund rule still applies. Changes nothing. */
    onCheckRefund?: (orgId: string, kind: "plan" | "setup") => Promise<RefundCheckResult>;
}) {
    const canMutate = callerRole === "FULL_ADMIN";
    const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);
    const [planTier, setPlanTier] = useState<AdminOrgRecord["billing"]["planTier"]>("TRIAL");
    const [billingStatus, setBillingStatus] = useState<AdminOrgRecord["billing"]["status"]>("TRIALING");
    const [onboardingStatus, setOnboardingStatus] = useState<AdminOrgRecord["billing"]["onboardingStatus"]>("NEEDS_SETUP");
    const [seatLimit, setSeatLimit] = useState(String(ORG_INCLUDED_PEOPLE));
    const [trialEndsOn, setTrialEndsOn] = useState("");
    const [opsNotes, setOpsNotes] = useState("");
    const [teiUrl, setTeiUrl] = useState("");
    const [inviteEmail, setInviteEmail] = useState("");
    const [generatedInviteUrl, setGeneratedInviteUrl] = useState<string | null>(null);
    const [feeEmail, setFeeEmail] = useState("");
    const [feeLinkUrl, setFeeLinkUrl] = useState<string | null>(null);
    const [workStarted, setWorkStarted] = useState(false);
    const [refundAnswer, setRefundAnswer] = useState<RefundCheckResult | null>(null);
    const [busy, setBusy] = useState(false);

    if (loading && !data) {
        return <Loading label="Loading organization onboarding status" />;
    }

    const organizations = data?.organizations || [];
    const summary = data?.summary || { total: 0, needsSetup: 0, inProgress: 0, paidActive: 0, pastDue: 0, noProviderKeys: 0 };
    const inProgressCount = summary.inProgress ?? organizations.filter((o) => o.billing.onboardingStatus === "IN_PROGRESS").length;
    const selectedOrg = organizations.find((o) => o.id === selectedOrgId) || null;

    const openManage = (org: AdminOrgRecord) => {
        setSelectedOrgId(org.id);
        setPlanTier(org.billing.planTier);
        setBillingStatus(org.billing.status);
        setOnboardingStatus(org.billing.onboardingStatus);
        setSeatLimit(String(org.billing.seatLimit));
        setTrialEndsOn(toDateInput(org.billing.trialEndsAt));
        setOpsNotes(org.billing.opsNotes || "");
        setTeiUrl("");
        setInviteEmail("");
        setGeneratedInviteUrl(null);
        setFeeEmail("");
        setFeeLinkUrl(null);
        setWorkStarted(Boolean(org.readiness.serverWorkStarted));
        setRefundAnswer(null);
    };

    const handleSaveBilling = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedOrg || !canMutate) return;
        const parsedSeats = Number.parseInt(seatLimit, 10);
        if (!Number.isInteger(parsedSeats) || parsedSeats < 1 || parsedSeats > 10000) {
            toast.error("Seat limit must be between 1 and 10000");
            return;
        }
        setBusy(true);
        try {
            await onUpdateBilling(selectedOrg.id, {
                planTier,
                status: billingStatus,
                onboardingStatus,
                seatLimit: parsedSeats,
                // Sent only when the date was changed, so saving other fields never moves it.
                ...(trialEndsOn && trialEndsOn !== toDateInput(selectedOrg.billing.trialEndsAt)
                    ? { trialEndsAt: `${trialEndsOn}T23:59:59.000Z` }
                    : {}),
                opsNotes: opsNotes.trim() || null,
                // Sent only when ticked or unticked, so saving other fields never moves the recorded time.
                ...(workStarted !== Boolean(selectedOrg.readiness.serverWorkStarted) ? { dedicatedServerWorkStarted: workStarted } : {}),
            });
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not update organization billing");
        } finally {
            setBusy(false);
        }
    };

    const handleSaveTei = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedOrg || !canMutate) return;
        setBusy(true);
        try {
            await onProvisionTei(selectedOrg.id, teiUrl.trim() || null);
            setTeiUrl("");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not update managed TEI URL");
        } finally {
            setBusy(false);
        }
    };

    const handleQuickActivate = async () => {
        if (!selectedOrg || !canMutate) return;
        const parsedSeats = Number.parseInt(seatLimit, 10) || selectedOrg.billing.seatLimit;
        setBusy(true);
        try {
            setOnboardingStatus("ACTIVE");
            await onUpdateBilling(selectedOrg.id, {
                planTier,
                status: billingStatus,
                onboardingStatus: "ACTIVE",
                seatLimit: parsedSeats,
                opsNotes: opsNotes.trim() || null,
            });
            toast.success("Organization setup marked ACTIVE");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not mark organization ACTIVE");
        } finally {
            setBusy(false);
        }
    };

    const handleCreateInvite = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedOrg || !canMutate || !inviteEmail.trim()) return;
        setBusy(true);
        try {
            const url = await onCreateSetupInvite(selectedOrg.id, inviteEmail.trim());
            setGeneratedInviteUrl(url);
            setInviteEmail("");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not create setup invite");
        } finally {
            setBusy(false);
        }
    };

    const handleCreateFeeLink = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedOrg || !canMutate || !onCreateSetupFeeLink || !feeEmail.trim()) return;
        setBusy(true);
        try {
            const url = await onCreateSetupFeeLink(selectedOrg.id, feeEmail.trim());
            setFeeLinkUrl(url);
            setFeeEmail("");
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not create the payment link");
        } finally {
            setBusy(false);
        }
    };

    const handleRefundCheck = async (kind: "plan" | "setup") => {
        if (!selectedOrg || !onCheckRefund) return;
        setBusy(true);
        setRefundAnswer(null);
        try {
            setRefundAnswer(await onCheckRefund(selectedOrg.id, kind));
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not check the refund");
        } finally {
            setBusy(false);
        }
    };

    const copyFeeLink = async () => {
        if (!feeLinkUrl) return;
        await navigator.clipboard.writeText(feeLinkUrl).catch(() => {});
        toast.success("Payment link copied");
    };

    const copyInviteUrl = async () => {
        if (!generatedInviteUrl) return;
        await navigator.clipboard.writeText(generatedInviteUrl).catch(() => {});
        toast.success("Setup invite link copied");
    };

    return (
        <div className="space-y-8">
            <Notice tone="warning">
                Setup &amp; billing operations view: displays workspace slugs, billing tiers, seat counts, readiness booleans, and submitted onboarding architecture selections. User documents, prompts, chats, and decrypted API key secrets are never exposed here.
            </Notice>

            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-6">
                {[
                    { label: "Total orgs", value: summary.total },
                    { label: "Needs setup", value: summary.needsSetup },
                    { label: "In setup (24-48h)", value: inProgressCount },
                    { label: "Paid active", value: summary.paidActive },
                    { label: "Past due", value: summary.pastDue },
                    { label: "No AI key yet", value: summary.noProviderKeys },
                ].map((item) => (
                    <div key={item.label} className="bg-background p-4">
                        <div className="text-2xl font-normal tabular-nums">{item.value}</div>
                        <div className="mt-1 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">{item.label}</div>
                    </div>
                ))}
            </div>

            {selectedOrg && canMutate && (
                <Section
                    label={`Configure setup: ${selectedOrg.slug} (${selectedOrg.orgRef})`}
                    action={
                        <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedOrgId(null)}>
                            Close
                        </Button>
                    }
                    bodyClassName="space-y-6 p-5"
                >
                    <form onSubmit={handleSaveBilling} className="grid grid-cols-1 gap-4 md:grid-cols-6">
                        <label className="space-y-1 text-xs">
                            <span className="font-mono uppercase text-muted-foreground">Plan tier</span>
                            <NativeSelect aria-label="Plan tier" value={planTier} onChange={(e) => setPlanTier(e.target.value as AdminOrgRecord["billing"]["planTier"])}>
                                <option value="TRIAL">TRIAL</option>
                                <option value="TEAM">TEAM</option>
                                <option value="ORGANIZATION">ORGANIZATION</option>
                                <option value="ENTERPRISE">ENTERPRISE</option>
                            </NativeSelect>
                        </label>
                        <label className="space-y-1 text-xs">
                            <span className="font-mono uppercase text-muted-foreground">Billing status</span>
                            <NativeSelect aria-label="Billing status" value={billingStatus} onChange={(e) => setBillingStatus(e.target.value as AdminOrgRecord["billing"]["status"])}>
                                <option value="TRIALING">TRIALING</option>
                                <option value="ACTIVE">ACTIVE</option>
                                <option value="MANUAL">MANUAL</option>
                                <option value="PAST_DUE">PAST_DUE</option>
                                <option value="CANCELED">CANCELED</option>
                            </NativeSelect>
                        </label>
                        <label className="space-y-1 text-xs">
                            <span className="font-mono uppercase text-muted-foreground">Onboarding</span>
                            <NativeSelect aria-label="Onboarding status" value={onboardingStatus} onChange={(e) => setOnboardingStatus(e.target.value as AdminOrgRecord["billing"]["onboardingStatus"])}>
                                <option value="NEEDS_SETUP">NEEDS_SETUP</option>
                                <option value="IN_PROGRESS">IN_PROGRESS</option>
                                <option value="ACTIVE">ACTIVE</option>
                                <option value="SUSPENDED">SUSPENDED</option>
                            </NativeSelect>
                        </label>
                        <label className="space-y-1 text-xs">
                            <span className="font-mono uppercase text-muted-foreground">Seat limit</span>
                            <Input aria-label="Seat limit" type="number" min={1} max={10000} value={seatLimit} onChange={(e) => setSeatLimit(e.target.value)} />
                        </label>
                        <label className="space-y-1 text-xs">
                            <span className="font-mono uppercase text-muted-foreground">Trial ends (while TRIALING)</span>
                            <Input aria-label="Trial ends" type="date" value={trialEndsOn} onChange={(e) => setTrialEndsOn(e.target.value)} />
                        </label>
                        <label className="space-y-1 text-xs">
                            <span className="font-mono uppercase text-muted-foreground">Ops note (non-PII)</span>
                            <Input aria-label="Ops note" value={opsNotes} onChange={(e) => setOpsNotes(e.target.value)} placeholder="e.g. EU TEI ready" />
                        </label>
                        {selectedOrg.billing.dedicatedServerRegion && (
                            <label className="flex items-center gap-2 text-xs md:col-span-6">
                                <input type="checkbox" aria-label="Work on the server has started" checked={workStarted} onChange={(e) => setWorkStarted(e.target.checked)} disabled={!canMutate} />
                                <span>Our team has started work on the dedicated server. The setup fee is no longer refundable.</span>
                            </label>
                        )}
                        <div className="flex flex-wrap justify-end gap-2 md:col-span-6">
                            {selectedOrg.billing.onboardingStatus !== "ACTIVE" && (
                                <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleQuickActivate()}>
                                    Mark Setup Active
                                </Button>
                            )}
                            <Button type="submit" size="sm" disabled={busy}>
                                <Check className="h-3.5 w-3.5" /> Save plan &amp; onboarding
                            </Button>
                        </div>
                    </form>

                    {selectedOrg.quoteRequest && (
                        <div className="space-y-1 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-xs" aria-label="Quote request">
                            <div className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">Quote requested (order over the online limit)</div>
                            <div>
                                {selectedOrg.quoteRequest.people} people, {selectedOrg.quoteRequest.cycle}
                                {selectedOrg.quoteRequest.serverRegion ? `, ${selectedOrg.quoteRequest.serverRegion} server` : ""}, about{" "}
                                {new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(selectedOrg.quoteRequest.totalCents / 100)}
                            </div>
                            <div>Reply to: {selectedOrg.quoteRequest.contactEmail}</div>
                            {selectedOrg.quoteRequest.note && <div className="text-muted-foreground">Note: {selectedOrg.quoteRequest.note}</div>}
                            <div className="text-muted-foreground">Asked {new Date(selectedOrg.quoteRequest.createdAt).toLocaleString()}. It leaves the Attention list once you set the organization up (use Set up customer).</div>
                        </div>
                    )}

                    {(selectedOrg.billing.intake || selectedOrg.billing.opsContactEmail) && (
                        <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
                                    Submitted Onboarding Setup Request (No API keys stored here)
                                </span>
                                {selectedOrg.billing.estimatedReadyAt && (
                                    <StatusBadge tone={selectedOrg.billing.onboardingStatus === "ACTIVE" ? "success" : "warning"}>
                                        48h SLA target: {new Date(selectedOrg.billing.estimatedReadyAt).toLocaleString()}
                                    </StatusBadge>
                                )}
                            </div>
                            <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-3">
                                <div>
                                    <div className="font-mono text-[10px] uppercase text-muted-foreground">Contact &amp; Identity</div>
                                    <div>Org: {selectedOrg.billing.intake?.organizationName || selectedOrg.slug}</div>
                                    <div>Domain: {selectedOrg.billing.intake?.domain || "None"}</div>
                                    <div>Ops Contact: {selectedOrg.billing.opsContactEmail || "Not provided"}</div>
                                    <div>
                                        Compliance: {selectedOrg.billing.intake?.complianceProfile || "-"}
                                        {selectedOrg.billing.intake?.customComplianceProfile ? ` (${selectedOrg.billing.intake.customComplianceProfile})` : ""}
                                    </div>
                                    {(selectedOrg.billing.intake?.idPrefix || selectedOrg.billing.intake?.idPrefixesByCategory || selectedOrg.billing.intake?.customPrefixNotes) && (
                                        <div className="mt-0.5 text-muted-foreground">
                                            ID Prefixes: {selectedOrg.billing.intake?.idPrefix || "REQ"}
                                            {selectedOrg.billing.intake?.idPrefixesByCategory
                                                ? ` · ${Object.entries(selectedOrg.billing.intake.idPrefixesByCategory).map(([k, v]) => `${k}:${v}`).join(", ")}`
                                                : ""}
                                            {selectedOrg.billing.intake?.customPrefixNotes ? ` · ${selectedOrg.billing.intake.customPrefixNotes}` : ""}
                                        </div>
                                    )}
                                </div>
                                <div>
                                    <div className="font-mono text-[10px] uppercase text-muted-foreground">AI Providers &amp; Servers</div>
                                    <div>Providers: {(selectedOrg.billing.intake?.preferredProviders || []).join(", ") || "Any"}</div>
                                    {(selectedOrg.billing.intake?.otherProviders?.length || 0) > 0 && (
                                        <div>Custom Providers: {selectedOrg.billing.intake?.otherProviders?.join(", ")}</div>
                                    )}
                                    {selectedOrg.billing.intake?.otherProvidersNotes && (
                                        <div className="text-muted-foreground">Provider Notes: {selectedOrg.billing.intake.otherProvidersNotes}</div>
                                    )}
                                    <div>Require Shared Keys: {selectedOrg.billing.intake?.requireOrgProviderKeys ? "Yes" : "No"}</div>
                                    <div>
                                        Indexing Mode: {selectedOrg.billing.intake?.requestedIndexingMode || "lexical_only"}
                                        {selectedOrg.billing.intake?.customIndexingProvider ? ` (${selectedOrg.billing.intake.customIndexingProvider})` : ""}
                                    </div>
                                    <div>Dedicated TEI Requested: {selectedOrg.billing.intake?.needsDedicatedTei ? "Yes" : "No"}</div>
                                    {selectedOrg.billing.intake?.customIndexingNotes && (
                                        <div className="mt-0.5 text-muted-foreground">Indexing Notes: {selectedOrg.billing.intake.customIndexingNotes}</div>
                                    )}
                                    {selectedOrg.billing.intake?.networkNotes && (
                                        <div className="mt-0.5 text-muted-foreground">Network Notes: {selectedOrg.billing.intake.networkNotes}</div>
                                    )}
                                </div>
                                <div>
                                    <div className="font-mono text-[10px] uppercase text-muted-foreground">Templates &amp; Security</div>
                                    <div>Pinned Standards: {(selectedOrg.billing.intake?.pinnedFormatIds || []).join(", ") || "Default"}</div>
                                    <div>
                                        Company Templates ({selectedOrg.billing.intake?.customTemplates?.length || 0}):{" "}
                                        {(selectedOrg.billing.intake?.customTemplates || []).map((t) => `${t.name} (${t.category})`).join(", ") || "None uploaded"}
                                    </div>
                                    <div>
                                        Security: {selectedOrg.billing.intake?.security?.restrictInvitesToDomain ? "Domain-locked invites" : "Open invites"}
                                        {selectedOrg.billing.intake?.security?.watermarkExports ? " · Export watermark" : ""}
                                        {selectedOrg.billing.intake?.security?.ssoRequested ? " · SSO requested" : ""}
                                    </div>
                                    {(selectedOrg.billing.intake?.security?.customSecurityApprovals?.length || 0) > 0 && (
                                        <div>Approval Gates: {selectedOrg.billing.intake?.security?.customSecurityApprovals?.join(", ")}</div>
                                    )}
                                    {selectedOrg.billing.intake?.security?.customApprovalNotes && (
                                        <div className="text-muted-foreground">Approval Notes: {selectedOrg.billing.intake.security.customApprovalNotes}</div>
                                    )}
                                    {selectedOrg.billing.intake?.security?.ipAllowlistNotes && (
                                        <div className="text-muted-foreground">IP Notes: {selectedOrg.billing.intake.security.ipAllowlistNotes}</div>
                                    )}
                                    {(selectedOrg.billing.intake?.starterTeams?.length || 0) > 0 && (
                                        <div>Starter Teams: {selectedOrg.billing.intake?.starterTeams?.join(", ")}</div>
                                    )}
                                </div>
                            </div>
                            {(selectedOrg.billing.intake?.customSetupNotes || (selectedOrg.billing.intake?.referenceFiles?.length || 0) > 0) && (
                                <div className="mt-3 space-y-2 border-t border-border pt-3 text-xs">
                                    {selectedOrg.billing.intake?.customSetupNotes && (
                                        <div>
                                            <span className="font-mono text-[10px] uppercase text-muted-foreground">Custom Setup Notes: </span>
                                            <span className="whitespace-pre-wrap">{selectedOrg.billing.intake.customSetupNotes}</span>
                                        </div>
                                    )}
                                    {(selectedOrg.billing.intake?.referenceFiles?.length || 0) > 0 && (
                                        <div className="space-y-1.5">
                                            <div className="font-mono text-[10px] uppercase text-muted-foreground">
                                                Uploaded Onboarding Reference Files ({selectedOrg.billing.intake?.referenceFiles?.length})
                                            </div>
                                            <div className="space-y-1.5">
                                                {selectedOrg.billing.intake?.referenceFiles?.map((f, idx) => (
                                                    <details key={f.id || `${f.filename}-${idx}`} className="rounded-lg border border-border bg-background/70 px-3 py-2">
                                                        <summary className="cursor-pointer font-medium">
                                                            {f.filename}
                                                            {typeof f.byteSize === "number" ? ` (${Math.max(1, Math.round(f.byteSize / 1024))} KB)` : ""}
                                                            {f.notes ? ` · ${f.notes}` : ""}
                                                        </summary>
                                                        {f.excerpt ? (
                                                            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-2 font-mono text-[11px] text-muted-foreground">
                                                                {f.excerpt}
                                                            </pre>
                                                        ) : (
                                                            <p className="mt-1 text-[11px] text-muted-foreground">Binary or image attachment stored in artifact log.</p>
                                                        )}
                                                    </details>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    <div className="grid grid-cols-1 gap-6 border-t border-border pt-5 lg:grid-cols-2">
                        <form onSubmit={handleSaveTei} className="space-y-2">
                            <div className="flex items-center gap-2 text-xs font-medium">
                                <Server className="h-3.5 w-3.5 text-muted-foreground" />
                                Provision dedicated TEI endpoint (SSRF-checked HTTPS URL)
                            </div>
                            <div className="flex gap-2">
                                <Input
                                    type="url"
                                    aria-label="Managed TEI URL"
                                    value={teiUrl}
                                    onChange={(e) => setTeiUrl(e.target.value)}
                                    placeholder={selectedOrg.readiness.hasOpsManagedTei ? "Replace saved managed TEI URL" : "https://tei-dedicated.example.com"}
                                    className="flex-1 font-mono text-xs"
                                />
                                <Button type="submit" size="sm" variant="outline" disabled={busy}>
                                    Save TEI
                                </Button>
                            </div>
                        </form>

                        <form onSubmit={handleCreateInvite} className="space-y-2">
                            <div className="flex items-center gap-2 text-xs font-medium">
                                <Link2 className="h-3.5 w-3.5 text-muted-foreground" />
                                Generate 48h Admin setup/recovery link
                            </div>
                            <div className="flex gap-2">
                                <Input
                                    type="email"
                                    required
                                    aria-label="Admin recipient email"
                                    value={inviteEmail}
                                    onChange={(e) => setInviteEmail(e.target.value)}
                                    placeholder="customer-admin@company.com"
                                    className="flex-1"
                                />
                                <Button type="submit" size="sm" variant="outline" disabled={busy || !inviteEmail.trim()}>
                                    Generate link
                                </Button>
                            </div>
                            {generatedInviteUrl && (
                                <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 p-2 text-xs">
                                    <span className="truncate font-mono">{generatedInviteUrl}</span>
                                    <Button type="button" size="sm" variant="ghost" onClick={() => void copyInviteUrl()}>
                                        <Copy className="h-3.5 w-3.5" />
                                    </Button>
                                </div>
                            )}
                        </form>

                        {onCreateSetupFeeLink && ["ACTIVE", "PAST_DUE", "MANUAL"].includes(selectedOrg.billing.status) && (
                            <form onSubmit={handleCreateFeeLink} className="space-y-2">
                                <div className="flex items-center gap-2 text-xs font-medium">
                                    <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />
                                    Send a $149 setup fee payment link
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    For a dedicated server added after the plan was bought. One payment, no subscription. The link works once and lasts 24 hours.
                                </p>
                                <div className="flex gap-2">
                                    <Input
                                        type="email"
                                        required
                                        aria-label="Payer email"
                                        value={feeEmail}
                                        onChange={(e) => setFeeEmail(e.target.value)}
                                        placeholder="who will pay, e.g. billing@company.com"
                                        className="flex-1"
                                    />
                                    <Button type="submit" size="sm" variant="outline" disabled={busy || !feeEmail.trim()}>
                                        Create payment link
                                    </Button>
                                </div>
                                {feeLinkUrl && (
                                    <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 p-2 text-xs">
                                        <span className="truncate font-mono">{feeLinkUrl}</span>
                                        <Button type="button" size="sm" variant="ghost" aria-label="Copy payment link" onClick={() => void copyFeeLink()}>
                                            <Copy className="h-3.5 w-3.5" />
                                        </Button>
                                    </div>
                                )}
                            </form>
                        )}

                        {onCheckRefund && canMutate && (
                            <div className="space-y-2">
                                <div className="flex items-center gap-2 text-xs font-medium">
                                    <CreditCard className="h-3.5 w-3.5 text-muted-foreground" />
                                    Check a refund request
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    Terms: a plan can be refunded within 14 days of its first payment. The setup fee can be refunded until our team starts work on the server. This only answers the question; refund in Dodo yourself.
                                </p>
                                <div className="flex flex-wrap gap-2">
                                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleRefundCheck("plan")}>
                                        Check plan refund window
                                    </Button>
                                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void handleRefundCheck("setup")}>
                                        Check setup fee refund
                                    </Button>
                                </div>
                                {refundAnswer && <RefundAnswer answer={refundAnswer} />}
                            </div>
                        )}
                    </div>
                </Section>
            )}

            <Section label={`Organizations (${organizations.length})`} bodyClassName="">
                {organizations.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-muted-foreground">
                        <Building2 className="h-5 w-5" />
                        No organizations registered yet.
                    </div>
                ) : (
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead className="px-5">Slug / Ref</TableHead>
                                <TableHead>Plan & Billing</TableHead>
                                <TableHead>Seats</TableHead>
                                <TableHead>Readiness</TableHead>
                                <TableHead>Onboarding</TableHead>
                                <TableHead className="px-5 text-right">Actions</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {organizations.map((org) => (
                                <TableRow key={org.id}>
                                    <TableCell className="px-5">
                                        <div className="font-mono text-xs font-medium">{org.slug}</div>
                                        <div className="font-mono text-[11px] text-muted-foreground">{org.orgRef}</div>
                                    </TableCell>
                                    <TableCell>
                                        <div className="flex items-center gap-1.5">
                                            <span className="font-mono text-xs">{org.billing.planTier}</span>
                                            <StatusBadge tone={billingTone(org.billing.status)}>{org.billing.status}</StatusBadge>
                                        </div>
                                        {org.billing.opsNotes && (
                                            <div className="mt-1 truncate text-[11px] text-muted-foreground">{org.billing.opsNotes}</div>
                                        )}
                                    </TableCell>
                                    <TableCell className="font-mono text-xs tabular-nums">
                                        {org.readiness.membersCount + org.readiness.invitesCount} / {org.billing.seatLimit}
                                    </TableCell>
                                    <TableCell>
                                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                            <StatusBadge tone={org.readiness.hasProviderKey ? "success" : "warning"}>
                                                <KeyRound className="mr-1 h-2.5 w-2.5" />
                                                {org.readiness.hasProviderKey ? "AI Key OK" : "No AI Key"}
                                            </StatusBadge>
                                            <StatusBadge tone={org.readiness.provisioningStatus === "ACTIVE" ? "success" : "neutral"}>
                                                {org.readiness.embeddingsMode} ({org.readiness.provisioningStatus})
                                            </StatusBadge>
                                        </div>
                                    </TableCell>
                                    <TableCell>
                                        <StatusBadge tone={onboardingTone(org.billing.onboardingStatus)}>
                                            {org.billing.onboardingStatus}
                                        </StatusBadge>
                                    </TableCell>
                                    <TableCell className="px-5 text-right">
                                        {canMutate ? (
                                            <Button type="button" size="sm" variant="outline" onClick={() => openManage(org)}>
                                                Configure
                                            </Button>
                                        ) : (
                                            <span className="font-mono text-xs text-muted-foreground">Read-only</span>
                                        )}
                                    </TableCell>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                )}
            </Section>
        </div>
    );
}
