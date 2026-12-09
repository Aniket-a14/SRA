"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { Check, CheckCircle2, Clock, FileUp, Loader2, Server, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Field, NativeSelect, Notice, primaryActionClass, secondaryActionClass, Section, StatusBadge } from "@/components/org/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BUILTIN_SUITE_BLUEPRINTS, listFormatSpecs } from "@/lib/formats";
import { useAuthFetch } from "@/lib/hooks";
import { ORG_ENDPOINTS, readApiJson, TEMPLATE_ENDPOINTS } from "@/lib/org-api";
import type {
    DocumentCategory,
    DocumentTemplateRecord,
    OrgEmbeddingMode,
    OrganizationRecord,
    OrgOnboardingState,
    OrgRole,
} from "@/types/organization";

const STEPS = [
    { id: 1, title: "Profile & Compliance" },
    { id: 2, title: "AI Providers" },
    { id: 3, title: "Servers & Indexing" },
    { id: 4, title: "Templates & Suites" },
    { id: 5, title: "Security & Approvals" },
    { id: 6, title: "Teams & Submit" },
] as const;

const PROVIDERS = [
    { id: "GEMINI", label: "Google Gemini" },
    { id: "OPENAI", label: "OpenAI" },
    { id: "CLAUDE", label: "Anthropic Claude" },
    { id: "GROK", label: "xAI Grok" },
    { id: "GROQ", label: "Groq" },
] as const;

const REGIONS = [
    { id: "US", label: "United States (US)" },
    { id: "EU", label: "European Union (EU)" },
    { id: "INDIA", label: "India (IN)" },
    { id: "APAC", label: "Asia Pacific (APAC)" },
] as const;

const COMPLIANCE_PROFILES = [
    "GxP / 21 CFR Part 11",
    "ISO/IEC/IEEE 29148 Enterprise",
    "HIPAA / MedTech",
    "SOC 2 SaaS",
    "Agile Product",
    "Custom",
] as const;

const POLICY_CATEGORIES = ["URS", "FRS", "DS", "IQ", "OQ", "PQ", "SRS"] as const;

function readFileAsBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
            const raw = String(reader.result || "");
            const comma = raw.indexOf(",");
            resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
        };
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
    });
}

export function OrgOnboardingWizard({
    organization,
    initialState,
    existingTemplates,
    onSubmitted,
}: {
    organization: OrganizationRecord;
    initialState?: OrgOnboardingState | null;
    existingTemplates: DocumentTemplateRecord[];
    onSubmitted: () => Promise<void>;
}) {
    const authFetch = useAuthFetch();
    const uploadRef = useRef<HTMLInputElement>(null);
    const builtinFormats = listFormatSpecs(true);
    const [uploadedTemplates, setUploadedTemplates] = useState<DocumentTemplateRecord[]>(
        () => existingTemplates.filter((t) => !t.isSystem)
    );

    const existingPolicies = organization.policies || {};
    const existingIntake = initialState?.intake || organization.billing?.intakeJson || null;

    const [step, setStep] = useState(1);
    const [organizationName, setOrganizationName] = useState(
        existingIntake?.organizationName || organization.name
    );
    const [domain, setDomain] = useState(existingIntake?.domain || organization.domain || "");
    const [opsContactEmail, setOpsContactEmail] = useState(
        initialState?.opsContactEmail || organization.billing?.opsContactEmail || ""
    );
    const [complianceProfile, setComplianceProfile] = useState(
        existingIntake?.complianceProfile || existingPolicies.complianceProfile || "GxP / 21 CFR Part 11"
    );
    const [region, setRegion] = useState<"US" | "EU" | "INDIA" | "APAC">(
        (existingIntake?.region as "US" | "EU" | "INDIA" | "APAC") || existingPolicies.region || "US"
    );
    const [idPrefix, setIdPrefix] = useState(existingPolicies.idPrefix || "REQ");

    const [preferredProviders, setPreferredProviders] = useState<string[]>(
        existingIntake?.preferredProviders || existingPolicies.preferredProviders || ["GEMINI", "OPENAI"]
    );
    const [requireOrgProviderKeys, setRequireOrgProviderKeys] = useState(
        Boolean(existingIntake?.requireOrgProviderKeys ?? existingPolicies.requireOrgProviderKeys)
    );

    const [indexingMode, setIndexingMode] = useState<OrgEmbeddingMode>(
        (existingIntake?.requestedIndexingMode as OrgEmbeddingMode)
            || existingPolicies.embeddings?.mode
            || "lexical_only"
    );
    const [needsDedicatedTei, setNeedsDedicatedTei] = useState(
        Boolean(existingIntake?.needsDedicatedTei ?? false)
    );
    const [privateTeiUrl, setPrivateTeiUrl] = useState(existingPolicies.embeddings?.privateTeiUrl || "");
    const [privateTeiToken, setPrivateTeiToken] = useState("");
    const [networkNotes, setNetworkNotes] = useState(existingIntake?.networkNotes || "");
    const [teiProbeStatus, setTeiProbeStatus] = useState<string | null>(null);
    const [testingTei, setTestingTei] = useState(false);

    const [pinnedFormatIds, setPinnedFormatIds] = useState<string[]>(
        existingIntake?.pinnedFormatIds
            || existingPolicies.pinnedFormatIds
            || ["ieee830", "iso29148", "urs", "frs"]
    );
    const [defaultFormatId, setDefaultFormatId] = useState(
        existingIntake?.defaultFormatId || existingPolicies.defaultFormatId || "ieee830"
    );
    const [defaultTemplateId, setDefaultTemplateId] = useState<string>(
        existingIntake?.defaultTemplateId || existingPolicies.defaultTemplateId || ""
    );
    const [defaultSuiteBlueprintId, setDefaultSuiteBlueprintId] = useState<string>(
        existingIntake?.defaultSuiteBlueprintId || existingPolicies.defaultSuiteBlueprintId || "gamp5-validation"
    );
    const [uploadCategory, setUploadCategory] = useState<DocumentCategory>("URS");
    const [uploadingTemplate, setUploadingTemplate] = useState(false);

    const [restrictInvitesToDomain, setRestrictInvitesToDomain] = useState(
        Boolean(existingIntake?.security?.restrictInvitesToDomain ?? existingPolicies.security?.restrictInvitesToDomain)
    );
    const [watermarkExports, setWatermarkExports] = useState(
        Boolean(existingIntake?.security?.watermarkExports ?? existingPolicies.security?.watermarkExports)
    );
    const [confidentialityLabel, setConfidentialityLabel] = useState(
        existingIntake?.security?.confidentialityLabel
            || existingPolicies.security?.confidentialityLabel
            || `CONFIDENTIAL - ${organization.name.toUpperCase()}`
    );
    const [ssoRequested, setSsoRequested] = useState(
        Boolean(existingIntake?.security?.ssoRequested ?? existingPolicies.security?.ssoRequested)
    );
    const [ipAllowlistNotes, setIpAllowlistNotes] = useState(
        existingIntake?.security?.ipAllowlistNotes || existingPolicies.security?.ipAllowlistNotes || ""
    );
    const [categoryApprovers, setCategoryApprovers] = useState<Record<string, OrgRole>>(() =>
        Object.fromEntries(
            POLICY_CATEGORIES.map((c) => [
                c,
                existingPolicies.baselineRulesByCategory?.[c]?.requiredApproverRole || "APPROVER",
            ])
        )
    );

    const [starterTeamsText, setStarterTeamsText] = useState(
        (existingIntake?.starterTeams || ["Validation QA", "Product Engineering"]).join(", ")
    );
    const [submitting, setSubmitting] = useState(false);
    const [submittedResult, setSubmittedResult] = useState<{
        estimatedReadyAt: string;
        intakeSubmittedAt: string;
    } | null>(
        initialState?.onboardingStatus === "IN_PROGRESS" && initialState.estimatedReadyAt
            ? {
                estimatedReadyAt: initialState.estimatedReadyAt,
                intakeSubmittedAt: initialState.intakeSubmittedAt || initialState.estimatedReadyAt,
            }
            : null
    );

    const toggleProvider = (id: string) => {
        setPreferredProviders((prev) =>
            prev.includes(id)
                ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev)
                : [...prev, id]
        );
    };

    const togglePinnedFormat = (id: string) => {
        setPinnedFormatIds((prev) =>
            prev.includes(id)
                ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev)
                : [...prev, id]
        );
    };

    const handleTestTei = async () => {
        if (!privateTeiUrl.trim()) {
            toast.error("Enter an HTTPS server URL to test connectivity.");
            return;
        }
        setTestingTei(true);
        setTeiProbeStatus(null);
        try {
            const res = await authFetch(ORG_ENDPOINTS.testTei(organization.slug), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    url: privateTeiUrl.trim(),
                    ...(privateTeiToken.trim() ? { token: privateTeiToken.trim() } : {}),
                }),
            });
            const data = await readApiJson<{ reachable: boolean; httpStatus: number | null; latencyMs: number; endpointHost: string }>(res);
            if (data.reachable) {
                setTeiProbeStatus(`Connected to ${data.endpointHost} (${data.latencyMs}ms)`);
                toast.success("Indexing server reachable");
            } else {
                setTeiProbeStatus(`Unreachable (${data.httpStatus ? `HTTP ${data.httpStatus}` : "no response"})`);
                toast.error("Could not reach indexing server");
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Failed to test server";
            setTeiProbeStatus(msg);
            toast.error(msg);
        } finally {
            setTestingTei(false);
        }
    };

    const handleUploadTemplate = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setUploadingTemplate(true);
        try {
            const base64Data = await readFileAsBase64(file);
            const res = await authFetch(TEMPLATE_ENDPOINTS.compileUpload(), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    filename: file.name,
                    mimeType: file.type || undefined,
                    base64Data,
                    category: uploadCategory,
                    scope: "ORGANIZATION",
                    organizationId: organization.id,
                    save: true,
                }),
            });
            const data = await readApiJson<{ template?: DocumentTemplateRecord }>(res);
            if (data.template) {
                setUploadedTemplates((prev) => [data.template!, ...prev]);
                setDefaultTemplateId(data.template.id);
                toast.success(`Compiled & saved "${data.template.name}"`);
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not compile uploaded template");
        } finally {
            setUploadingTemplate(false);
            if (uploadRef.current) uploadRef.current.value = "";
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!opsContactEmail.trim() || !opsContactEmail.includes("@")) {
            toast.error("Provide a valid technical setup contact email.");
            setStep(1);
            return;
        }
        setSubmitting(true);
        try {
            const starterTeams = starterTeamsText
                .split(/[\n,]+/)
                .map((s) => s.trim())
                .filter((s) => s.length >= 2);
            const baselineRulesByCategory: Record<string, { requiredApproverRole: OrgRole }> = {};
            for (const cat of POLICY_CATEGORIES) {
                baselineRulesByCategory[cat] = { requiredApproverRole: categoryApprovers[cat] || "APPROVER" };
            }

            const res = await authFetch(ORG_ENDPOINTS.onboarding(organization.slug), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    organizationName: organizationName.trim(),
                    domain: domain.trim() || null,
                    opsContactEmail: opsContactEmail.trim(),
                    complianceProfile,
                    region,
                    idPrefix: idPrefix.trim() || undefined,
                    preferredProviders,
                    requireOrgProviderKeys,
                    indexingMode,
                    needsDedicatedTei,
                    privateTeiUrl: indexingMode === "zero_third_party_tei" && !needsDedicatedTei ? (privateTeiUrl.trim() || null) : null,
                    ...(privateTeiToken.trim() ? { privateTeiToken: privateTeiToken.trim() } : {}),
                    networkNotes: networkNotes.trim() || null,
                    pinnedFormatIds,
                    defaultFormatId,
                    defaultTemplateId: defaultTemplateId || null,
                    defaultSuiteBlueprintId: defaultSuiteBlueprintId || null,
                    baselineRulesByCategory,
                    restrictInvitesToDomain,
                    watermarkExports,
                    confidentialityLabel: watermarkExports ? confidentialityLabel.trim() || null : null,
                    ssoRequested,
                    ipAllowlistNotes: ipAllowlistNotes.trim() || null,
                    starterTeams,
                }),
            });
            const data = await readApiJson<{ onboarding: { estimatedReadyAt: string; intakeSubmittedAt: string } }>(res);
            setSubmittedResult({
                estimatedReadyAt: data.onboarding.estimatedReadyAt,
                intakeSubmittedAt: data.onboarding.intakeSubmittedAt,
            });
            toast.success("Setup request sent to platform operations (24-48h turnaround)");
            await onSubmitted();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Could not submit onboarding request");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="space-y-8">
            {submittedResult && (
                <Section
                    label="Setup request received (24-48h turnaround)"
                    bodyClassName="flex flex-wrap items-center justify-between gap-4 p-5"
                >
                    <div className="flex items-start gap-3">
                        <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                        <div className="space-y-1 text-sm">
                            <div className="font-medium">
                                Custom environment provisioning in progress for {organizationName}
                            </div>
                            <p className="text-xs text-muted-foreground">
                                Submitted {new Date(submittedResult.intakeSubmittedAt).toLocaleString()}.
                                Target completion window: {new Date(submittedResult.estimatedReadyAt).toLocaleString()}.
                                Your workspace, templates, and teams are active right now while we finalize your custom infrastructure.
                            </p>
                        </div>
                    </div>
                    <div className="flex gap-2">
                        <Button asChild size="sm" variant="outline">
                            <Link href={`/org/${organization.slug}`}>Go to Overview</Link>
                        </Button>
                        <Button asChild size="sm">
                            <Link href={`/org/${organization.slug}/settings/keys`}>Configure AI keys</Link>
                        </Button>
                    </div>
                </Section>
            )}

            <div className="flex flex-wrap gap-2">
                {STEPS.map((item) => {
                    const active = step === item.id;
                    const completed = step > item.id;
                    return (
                        <button
                            key={item.id}
                            type="button"
                            onClick={() => setStep(item.id)}
                            className={`flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs transition-colors ${
                                active
                                    ? "border-foreground bg-foreground text-background"
                                    : completed
                                        ? "border-border bg-muted/40 text-foreground"
                                        : "border-border text-muted-foreground hover:text-foreground"
                            }`}
                        >
                            {completed ? <Check className="h-3 w-3" /> : <span className="font-mono">{item.id}</span>}
                            {item.title}
                        </button>
                    );
                })}
            </div>

            <form onSubmit={handleSubmit} className="space-y-6">
                {step === 1 && (
                    <Section label="Step 1: Identity, Contact & Compliance Profile" bodyClassName="space-y-4 p-5">
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <Field label="Organization name">
                                <Input required value={organizationName} onChange={(e) => setOrganizationName(e.target.value)} />
                            </Field>
                            <Field label="Verified company domain (optional)">
                                <Input
                                    value={domain}
                                    onChange={(e) => setDomain(e.target.value)}
                                    placeholder="acme-bio.com"
                                    className="font-mono text-xs"
                                />
                            </Field>
                            <Field label="Technical contact email (for setup updates & activation)">
                                <Input
                                    type="email"
                                    required
                                    value={opsContactEmail}
                                    onChange={(e) => setOpsContactEmail(e.target.value)}
                                    placeholder="platform-team@acme-bio.com"
                                />
                            </Field>
                            <Field label="Deployment & data region">
                                <NativeSelect aria-label="Deployment region" value={region} onChange={(e) => setRegion(e.target.value as "US" | "EU" | "INDIA" | "APAC")}>
                                    {REGIONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                                </NativeSelect>
                            </Field>
                            <Field label="Compliance & engineering profile">
                                <NativeSelect aria-label="Compliance profile" value={complianceProfile} onChange={(e) => setComplianceProfile(e.target.value)}>
                                    {COMPLIANCE_PROFILES.map((p) => <option key={p} value={p}>{p}</option>)}
                                </NativeSelect>
                            </Field>
                            <Field label="Default requirement ID prefix">
                                <Input
                                    maxLength={16}
                                    value={idPrefix}
                                    onChange={(e) => setIdPrefix(e.target.value.toUpperCase())}
                                    placeholder="URS"
                                    className="font-mono"
                                />
                            </Field>
                        </div>
                    </Section>
                )}

                {step === 2 && (
                    <Section label="Step 2: AI Providers & Key Policy" bodyClassName="space-y-4 p-5">
                        <Notice>
                            No API keys are entered or sent during setup intake. Select which AI providers your organization plans to use; once provisioned, your admins paste encrypted keys directly under Settings -&gt; AI Keys.
                        </Notice>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                            {PROVIDERS.map((p) => {
                                const selected = preferredProviders.includes(p.id);
                                return (
                                    <label
                                        key={p.id}
                                        className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-sm ${
                                            selected ? "border-foreground bg-muted/40" : "border-border hover:bg-muted/20"
                                        }`}
                                    >
                                        <input
                                            type="checkbox"
                                            className="h-4 w-4 accent-foreground"
                                            checked={selected}
                                            onChange={() => toggleProvider(p.id)}
                                        />
                                        <span>{p.label}</span>
                                    </label>
                                );
                            })}
                        </div>
                        <label className="flex cursor-pointer items-center gap-2.5 pt-2 text-sm">
                            <input
                                type="checkbox"
                                className="h-4 w-4 accent-foreground"
                                checked={requireOrgProviderKeys}
                                onChange={(e) => setRequireOrgProviderKeys(e.target.checked)}
                            />
                            Require members to spend only the organization&apos;s shared AI keys
                        </label>
                    </Section>
                )}

                {step === 3 && (
                    <Section label="Step 3: Servers & Search Indexing" bodyClassName="space-y-4 p-5">
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                            {[
                                {
                                    id: "dedicated",
                                    title: "SRA Dedicated Private TEI Server",
                                    desc: "We provision an isolated indexing server for your organization in your chosen region within 24-48h.",
                                    mode: "zero_third_party_tei" as OrgEmbeddingMode,
                                    dedicated: true,
                                },
                                {
                                    id: "self_tei",
                                    title: "Self-Hosted / VPC TEI Server",
                                    desc: "Connect your own HTTPS Text Embeddings Inference server inside your private infrastructure.",
                                    mode: "zero_third_party_tei" as OrgEmbeddingMode,
                                    dedicated: false,
                                },
                                {
                                    id: "openai",
                                    title: "Organization OpenAI Embeddings",
                                    desc: "Use your organization's OpenAI API key (stored later in AI Keys) for vector indexing.",
                                    mode: "org_byok_openai" as OrgEmbeddingMode,
                                    dedicated: false,
                                },
                                {
                                    id: "lexical",
                                    title: "Keyword-Only Search (Zero External Egress)",
                                    desc: "Postgres keyword search only. Zero vectors or text ever leave your database.",
                                    mode: "lexical_only" as OrgEmbeddingMode,
                                    dedicated: false,
                                },
                            ].map((opt) => {
                                const selected =
                                    indexingMode === opt.mode &&
                                    (opt.mode !== "zero_third_party_tei" || needsDedicatedTei === opt.dedicated);
                                return (
                                    <label
                                        key={opt.id}
                                        className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 text-sm ${
                                            selected ? "border-foreground bg-muted/40" : "border-border hover:bg-muted/20"
                                        }`}
                                    >
                                        <input
                                            type="radio"
                                            name="serverTopology"
                                            className="mt-1 h-4 w-4 accent-foreground"
                                            checked={selected}
                                            onChange={() => {
                                                setIndexingMode(opt.mode);
                                                setNeedsDedicatedTei(opt.dedicated);
                                            }}
                                        />
                                        <span>
                                            <span className="block font-medium">{opt.title}</span>
                                            <span className="mt-0.5 block text-xs text-muted-foreground">{opt.desc}</span>
                                        </span>
                                    </label>
                                );
                            })}
                        </div>

                        {indexingMode === "zero_third_party_tei" && !needsDedicatedTei && (
                            <div className="space-y-3 rounded-xl border border-border p-4">
                                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                                    <Field label="Private TEI HTTPS URL">
                                        <Input
                                            type="url"
                                            value={privateTeiUrl}
                                            onChange={(e) => setPrivateTeiUrl(e.target.value)}
                                            placeholder="https://tei.vpc.company.com"
                                            className="font-mono text-xs"
                                        />
                                    </Field>
                                    <Field label="Bearer token (optional, encrypted at rest)">
                                        <Input
                                            type="password"
                                            value={privateTeiToken}
                                            onChange={(e) => setPrivateTeiToken(e.target.value)}
                                            placeholder="Paste server token"
                                            className="font-mono text-xs"
                                        />
                                    </Field>
                                </div>
                                <div className="flex items-center gap-3">
                                    <Button type="button" size="sm" variant="outline" disabled={testingTei} onClick={() => void handleTestTei()}>
                                        {testingTei ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Server className="h-3.5 w-3.5" />}
                                        Test connection
                                    </Button>
                                    {teiProbeStatus && <span className="text-xs text-muted-foreground">{teiProbeStatus}</span>}
                                </div>
                            </div>
                        )}

                        <Field label="VPC, region, or infrastructure notes for our setup team (optional)">
                            <Textarea
                                rows={2}
                                value={networkNotes}
                                onChange={(e) => setNetworkNotes(e.target.value)}
                                placeholder="e.g. EU-central isolation preferred, expected 500 validation docs/quarter"
                            />
                        </Field>
                    </Section>
                )}

                {step === 4 && (
                    <Section label="Step 4: Standards, Uploaded Templates & Default Suite" bodyClassName="space-y-5 p-5">
                        <div>
                            <div className="mb-2 text-sm font-medium">Pin built-in standards for your workspace</div>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                                {builtinFormats.map((fmt) => {
                                    const checked = pinnedFormatIds.includes(fmt.id);
                                    return (
                                        <label
                                            key={fmt.id}
                                            className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
                                                checked ? "border-foreground bg-muted/40" : "border-border"
                                            }`}
                                        >
                                            <input
                                                type="checkbox"
                                                className="h-3.5 w-3.5 accent-foreground"
                                                checked={checked}
                                                onChange={() => togglePinnedFormat(fmt.id)}
                                            />
                                            <span className="truncate font-medium">{fmt.name}</span>
                                        </label>
                                    );
                                })}
                            </div>
                        </div>

                        <div className="rounded-xl border border-border p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <div className="text-sm font-medium">Upload your own company templates</div>
                                    <p className="text-xs text-muted-foreground">
                                        Upload .docx, .xlsx, .csv, .pdf, .md, or .reqif templates to compile and attach them to your onboarding request.
                                    </p>
                                </div>
                                <div className="flex items-center gap-2">
                                    <NativeSelect
                                        aria-label="Uploaded template category"
                                        value={uploadCategory}
                                        onChange={(e) => setUploadCategory(e.target.value as DocumentCategory)}
                                        className="w-28 text-xs"
                                    >
                                        {["URS", "FRS", "DS", "IQ", "OQ", "PQ", "SRS", "PRD", "CUSTOM"].map((c) => (
                                            <option key={c} value={c}>{c}</option>
                                        ))}
                                    </NativeSelect>
                                    <input
                                        ref={uploadRef}
                                        type="file"
                                        accept=".xlsx,.csv,.tsv,.docx,.pdf,.md,.txt,.reqif,.xml"
                                        className="hidden"
                                        onChange={handleUploadTemplate}
                                    />
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className={secondaryActionClass}
                                        disabled={uploadingTemplate}
                                        onClick={() => uploadRef.current?.click()}
                                    >
                                        {uploadingTemplate ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileUp className="h-3.5 w-3.5" />}
                                        {uploadingTemplate ? "Compiling..." : "Upload template"}
                                    </Button>
                                </div>
                            </div>
                            {uploadedTemplates.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                    {uploadedTemplates.map((t) => (
                                        <StatusBadge key={t.id} tone="success">
                                            {t.name} ({t.category})
                                        </StatusBadge>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                            <Field label="Default built-in standard">
                                <NativeSelect value={defaultFormatId} onChange={(e) => setDefaultFormatId(e.target.value)}>
                                    {builtinFormats.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                                </NativeSelect>
                            </Field>
                            <Field label="Or default company template">
                                <NativeSelect value={defaultTemplateId} onChange={(e) => setDefaultTemplateId(e.target.value)}>
                                    <option value="">Use default built-in standard</option>
                                    {uploadedTemplates.map((t) => (
                                        <option key={t.id} value={t.id}>{t.name} ({t.category})</option>
                                    ))}
                                </NativeSelect>
                            </Field>
                            <Field label="Default suite blueprint">
                                <NativeSelect value={defaultSuiteBlueprintId} onChange={(e) => setDefaultSuiteBlueprintId(e.target.value)}>
                                    <option value="">None pre-selected</option>
                                    {BUILTIN_SUITE_BLUEPRINTS.map((bp) => (
                                        <option key={bp.id} value={bp.id}>{bp.name}</option>
                                    ))}
                                </NativeSelect>
                            </Field>
                        </div>
                    </Section>
                )}

                {step === 5 && (
                    <Section label="Step 5: Security & Approval Governance" bodyClassName="space-y-4 p-5">
                        <div className="space-y-3">
                            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                                <input
                                    type="checkbox"
                                    className="h-4 w-4 accent-foreground"
                                    checked={restrictInvitesToDomain}
                                    onChange={(e) => setRestrictInvitesToDomain(e.target.checked)}
                                />
                                Restrict new member invites to verified @{domain || "company-domain"} email addresses
                            </label>
                            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                                <input
                                    type="checkbox"
                                    className="h-4 w-4 accent-foreground"
                                    checked={watermarkExports}
                                    onChange={(e) => setWatermarkExports(e.target.checked)}
                                />
                                Add confidentiality classification footer to exported documents
                            </label>
                            {watermarkExports && (
                                <Field label="Confidentiality label">
                                    <Input
                                        value={confidentialityLabel}
                                        onChange={(e) => setConfidentialityLabel(e.target.value)}
                                        placeholder="CONFIDENTIAL - INTERNAL USE ONLY"
                                    />
                                </Field>
                            )}
                            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                                <input
                                    type="checkbox"
                                    className="h-4 w-4 accent-foreground"
                                    checked={ssoRequested}
                                    onChange={(e) => setSsoRequested(e.target.checked)}
                                />
                                Request SSO / SAML &amp; custom IP allowlist setup during 24-48h provisioning
                            </label>
                            {ssoRequested && (
                                <Field label="IP allowlist / SSO IdP notes (optional)">
                                    <Input
                                        value={ipAllowlistNotes}
                                        onChange={(e) => setIpAllowlistNotes(e.target.value)}
                                        placeholder="Okta / Entra ID tenant, CIDR ranges..."
                                    />
                                </Field>
                            )}
                        </div>

                        <div className="border-t border-border pt-4">
                            <div className="mb-2 text-sm font-medium">Minimum baseline approver role per category</div>
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                {POLICY_CATEGORIES.map((cat) => (
                                    <label key={cat} className="space-y-1 text-xs">
                                        <span className="font-mono text-muted-foreground">{cat}</span>
                                        <NativeSelect
                                            value={categoryApprovers[cat] || "APPROVER"}
                                            onChange={(e) =>
                                                setCategoryApprovers((prev) => ({ ...prev, [cat]: e.target.value as OrgRole }))
                                            }
                                            className="h-8 text-xs"
                                        >
                                            <option value="APPROVER">Approver</option>
                                            <option value="STANDARDS_ARCHITECT">Standards architect</option>
                                            <option value="ADMIN">Admin</option>
                                            <option value="OWNER">Owner</option>
                                        </NativeSelect>
                                    </label>
                                ))}
                            </div>
                        </div>
                    </Section>
                )}

                {step === 6 && (
                    <Section label="Step 6: Starter Teams & Review Setup Request" bodyClassName="space-y-4 p-5">
                        <Field label="Starter teams to create automatically (comma-separated, optional)">
                            <Input
                                value={starterTeamsText}
                                onChange={(e) => setStarterTeamsText(e.target.value)}
                                placeholder="Validation QA, Regulatory Ops, Engineering"
                            />
                        </Field>
                        <div className="rounded-xl border border-border bg-muted/20 p-4 text-xs space-y-2">
                            <div className="flex items-center gap-2 font-medium text-foreground">
                                <ShieldCheck className="h-4 w-4" /> Summary sent to platform operations (24-48h setup SLA)
                            </div>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                <div>Organization: {organizationName} ({region})</div>
                                <div>Contact: {opsContactEmail || "Missing email"}</div>
                                <div>AI Providers (no keys sent): {preferredProviders.join(", ")}</div>
                                <div>
                                    Indexing / Server: {needsDedicatedTei ? "SRA Dedicated TEI" : indexingMode}
                                </div>
                                <div>Pinned Standards: {pinnedFormatIds.join(", ")}</div>
                                <div>Company Templates: {uploadedTemplates.length} uploaded</div>
                                <div>Security: {restrictInvitesToDomain ? "Domain-locked invites" : "Open invites"}{ssoRequested ? ", SSO requested" : ""}</div>
                            </div>
                        </div>
                    </Section>
                )}

                <div className="flex items-center justify-between gap-3">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={step === 1 || submitting}
                        onClick={() => setStep((s) => Math.max(1, s - 1))}
                    >
                        Back
                    </Button>
                    {step < 6 ? (
                        <Button type="button" className={primaryActionClass} onClick={() => setStep((s) => Math.min(6, s + 1))}>
                            Continue
                        </Button>
                    ) : (
                        <Button type="submit" disabled={submitting} className={primaryActionClass}>
                            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                            {submitting ? "Submitting request..." : "Submit setup request (24-48h)"}
                        </Button>
                    )}
                </div>
            </form>
        </div>
    );
}
