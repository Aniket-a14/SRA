"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { Check, CheckCircle2, Clock, FileUp, Loader2, Plus, Server, ShieldCheck, Trash2, UploadCloud } from "lucide-react";
import { describeDedicatedServer, orgBillingHref, savesSetupDirectly } from "@/lib/dedicated-server";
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
    OrgOnboardingReferenceFile,
    OrgOnboardingState,
    OrgRole,
} from "@/types/organization";

const STEPS = [
    { id: 1, title: "Profile & Compliance" },
    { id: 2, title: "AI Providers" },
    { id: 3, title: "Servers & Indexing" },
    { id: 4, title: "Templates & Suites" },
    { id: 5, title: "Security & Approvals" },
    { id: 6, title: "Custom Details, Files & Submit" },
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

const OTHER_PROVIDER_PRESETS = [
    "AWS Bedrock",
    "Azure OpenAI",
    "Google Vertex AI",
    "Self-Hosted vLLM / Ollama",
    "Mistral AI",
    "Cohere Enterprise",
] as const;

const SECURITY_APPROVAL_PRESETS = [
    "Dual / 2-stage sign-off",
    "Change Control Board (CCB) gate",
    "Security / AppSec sign-off required",
    "External auditor sign-off",
    "MFA / hardware token policy",
    "Zero data retention (ZDR) agreement",
] as const;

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
    const refFileUploadRef = useRef<HTMLInputElement>(null);
    const builtinFormats = listFormatSpecs(true);
    const [uploadedTemplates, setUploadedTemplates] = useState<DocumentTemplateRecord[]>(
        () => existingTemplates.filter((t) => !t.isSystem)
    );

    const existingPolicies = organization.policies || {};
    const existingIntake = initialState?.intake || organization.billing?.intakeJson || null;
    // A dedicated server is bought in Billing. The wizard shows it when the plan has one (or when an
    // earlier request for one is on file) and otherwise points to Billing, so it cannot be asked for
    // here without paying.
    // Mirrors the server, which decides for real: only an organization we run by hand sends a request.
    const savesDirectly = savesSetupDirectly(organization);
    const dedicatedServer = describeDedicatedServer(organization);
    const dedicatedAvailable = dedicatedServer.owned || Boolean(existingIntake?.needsDedicatedTei);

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
    const [customComplianceProfile, setCustomComplianceProfile] = useState(
        existingIntake?.customComplianceProfile || existingPolicies.customComplianceProfile || ""
    );
    const [region, setRegion] = useState<"US" | "EU" | "INDIA" | "APAC">(
        (existingIntake?.region as "US" | "EU" | "INDIA" | "APAC") || existingPolicies.region || "US"
    );
    const [idPrefix, setIdPrefix] = useState(existingIntake?.idPrefix || existingPolicies.idPrefix || "REQ");
    const [idPrefixesByCategory, setIdPrefixesByCategory] = useState<Record<string, string>>(
        () => existingIntake?.idPrefixesByCategory || existingPolicies.idPrefixesByCategory || {}
    );
    const [showMultiPrefixes, setShowMultiPrefixes] = useState(
        Boolean(existingIntake?.idPrefixesByCategory || existingPolicies.idPrefixesByCategory)
    );
    const [customPrefixNotes, setCustomPrefixNotes] = useState(
        existingIntake?.customPrefixNotes || existingPolicies.customPrefixNotes || ""
    );

    const [preferredProviders, setPreferredProviders] = useState<string[]>(
        existingIntake?.preferredProviders?.filter((p) => PROVIDERS.some((pr) => pr.id === p))
            || existingPolicies.preferredProviders?.filter((p) => PROVIDERS.some((pr) => pr.id === p))
            || ["GEMINI", "OPENAI"]
    );
    const [otherProviders, setOtherProviders] = useState<string[]>(
        () => existingIntake?.otherProviders || []
    );
    const [otherProviderInput, setOtherProviderInput] = useState("");
    const [otherProvidersNotes, setOtherProvidersNotes] = useState(
        existingIntake?.otherProvidersNotes || ""
    );
    const [requireOrgProviderKeys, setRequireOrgProviderKeys] = useState(
        Boolean(existingIntake?.requireOrgProviderKeys ?? existingPolicies.requireOrgProviderKeys)
    );

    const [indexingMode, setIndexingMode] = useState<OrgEmbeddingMode>(
        (existingIntake?.requestedIndexingMode as OrgEmbeddingMode)
            || (dedicatedServer.owned ? "zero_third_party_tei" : existingPolicies.embeddings?.mode)
            || "lexical_only"
    );
    const [needsDedicatedTei, setNeedsDedicatedTei] = useState(
        Boolean(existingIntake?.needsDedicatedTei ?? false) || dedicatedServer.owned
    );
    const [privateTeiUrl, setPrivateTeiUrl] = useState(existingPolicies.embeddings?.privateTeiUrl || "");
    const [privateTeiToken, setPrivateTeiToken] = useState("");
    const [customIndexingProvider, setCustomIndexingProvider] = useState(
        existingIntake?.customIndexingProvider || existingPolicies.customIndexing?.provider || ""
    );
    const [customIndexingNotes, setCustomIndexingNotes] = useState(
        existingIntake?.customIndexingNotes || existingPolicies.customIndexing?.notes || ""
    );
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
    const [customSecurityApprovals, setCustomSecurityApprovals] = useState<string[]>(
        () => existingIntake?.security?.customSecurityApprovals || existingPolicies.security?.customSecurityApprovals || []
    );
    const [customApprovalNotes, setCustomApprovalNotes] = useState(
        existingIntake?.security?.customApprovalNotes || existingPolicies.security?.customApprovalNotes || ""
    );
    const [customSetupNotes, setCustomSetupNotes] = useState(
        existingIntake?.customSetupNotes || ""
    );
    const [referenceFiles, setReferenceFiles] = useState<OrgOnboardingReferenceFile[]>(
        () => existingIntake?.referenceFiles || []
    );
    const [uploadingRefFiles, setUploadingRefFiles] = useState(false);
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
    const [savedAt, setSavedAt] = useState<string | null>(null);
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
        setPreferredProviders((prev) => {
            if (prev.includes(id)) {
                const hasCustom = otherProviders.length > 0 || otherProvidersNotes.trim().length > 0;
                if (prev.length <= 1 && !hasCustom) return prev;
                return prev.filter((x) => x !== id);
            }
            return [...prev, id];
        });
    };

    const toggleOtherProvider = (label: string) => {
        setOtherProviders((prev) =>
            prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]
        );
    };

    const handleAddOtherProvider = () => {
        const clean = otherProviderInput.trim();
        if (!clean) return;
        setOtherProviders((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
        setOtherProviderInput("");
    };

    const toggleCustomSecurity = (label: string) => {
        setCustomSecurityApprovals((prev) =>
            prev.includes(label) ? prev.filter((x) => x !== label) : [...prev, label]
        );
    };

    const handleUploadReferenceFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        if (files.length === 0) return;
        setUploadingRefFiles(true);
        try {
            let uploadedCount = 0;
            for (const file of files) {
                const base64Data = await readFileAsBase64(file);
                const res = await authFetch(ORG_ENDPOINTS.onboardingFiles(organization.slug), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        filename: file.name,
                        mimeType: file.type || undefined,
                        base64Data,
                    }),
                });
                const data = await readApiJson<{ file?: OrgOnboardingReferenceFile }>(res);
                if (data.file) {
                    setReferenceFiles((prev) => [...prev, data.file!]);
                    uploadedCount += 1;
                }
            }
            if (uploadedCount > 0) {
                toast.success(`Uploaded ${uploadedCount} reference file${uploadedCount === 1 ? "" : "s"} for onboarding`);
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to upload reference file");
        } finally {
            setUploadingRefFiles(false);
            if (refFileUploadRef.current) refFileUploadRef.current.value = "";
        }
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
        if (!savesDirectly && (!opsContactEmail.trim() || !opsContactEmail.includes("@"))) {
            toast.error("Provide a valid technical setup contact email.");
            setStep(1);
            return;
        }
        if (complianceProfile === "Custom" && !customComplianceProfile.trim()) {
            toast.error("Describe your custom compliance or engineering framework in Step 1.");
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
            const cleanCategoryPrefixes = Object.fromEntries(
                Object.entries(idPrefixesByCategory)
                    .map(([k, v]) => [k, v.trim().toUpperCase()])
                    .filter(([, v]) => Boolean(v))
            );

            const res = await authFetch(ORG_ENDPOINTS.onboarding(organization.slug), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    organizationName: organizationName.trim(),
                    domain: domain.trim() || null,
                    ...(opsContactEmail.trim() ? { opsContactEmail: opsContactEmail.trim() } : {}),
                    complianceProfile,
                    ...(complianceProfile === "Custom" || customComplianceProfile.trim()
                        ? { customComplianceProfile: customComplianceProfile.trim() || null }
                        : {}),
                    region,
                    idPrefix: idPrefix.trim() || undefined,
                    ...(Object.keys(cleanCategoryPrefixes).length > 0 ? { idPrefixesByCategory: cleanCategoryPrefixes } : {}),
                    ...(customPrefixNotes.trim() ? { customPrefixNotes: customPrefixNotes.trim() } : {}),
                    preferredProviders,
                    ...(otherProviders.length > 0 ? { otherProviders } : {}),
                    ...(otherProvidersNotes.trim() ? { otherProvidersNotes: otherProvidersNotes.trim() } : {}),
                    requireOrgProviderKeys,
                    indexingMode,
                    needsDedicatedTei,
                    privateTeiUrl: indexingMode === "zero_third_party_tei" && !needsDedicatedTei ? (privateTeiUrl.trim() || null) : null,
                    ...(privateTeiToken.trim() ? { privateTeiToken: privateTeiToken.trim() } : {}),
                    ...(customIndexingProvider.trim() ? { customIndexingProvider: customIndexingProvider.trim() } : {}),
                    ...(customIndexingNotes.trim() ? { customIndexingNotes: customIndexingNotes.trim() } : {}),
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
                    ...(customSecurityApprovals.length > 0 ? { customSecurityApprovals } : {}),
                    ...(customApprovalNotes.trim() ? { customApprovalNotes: customApprovalNotes.trim() } : {}),
                    ...(customSetupNotes.trim() ? { customSetupNotes: customSetupNotes.trim() } : {}),
                    ...(referenceFiles.length > 0 ? { referenceFiles } : {}),
                    starterTeams,
                }),
            });
            const data = await readApiJson<{ onboarding: { saved?: boolean; estimatedReadyAt: string | null; intakeSubmittedAt: string | null } }>(res);
            if (data.onboarding.saved || !data.onboarding.intakeSubmittedAt || !data.onboarding.estimatedReadyAt) {
                setSubmittedResult(null);
                setSavedAt(new Date().toISOString());
                toast.success("Settings saved. They apply right away.");
            } else {
                setSavedAt(null);
                setSubmittedResult({
                    estimatedReadyAt: data.onboarding.estimatedReadyAt,
                    intakeSubmittedAt: data.onboarding.intakeSubmittedAt,
                });
                toast.success("Setup request sent to platform operations (24-48h turnaround)");
            }
            await onSubmitted();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : savesDirectly ? "Could not save your settings" : "Could not submit onboarding request");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="space-y-8">
            {savedAt && (
                <Section label="Settings saved" bodyClassName="flex flex-wrap items-center justify-between gap-4 p-5">
                    <div className="flex items-start gap-3" role="status">
                        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-green-600" />
                        <div className="space-y-1 text-sm">
                            <div className="font-medium">Your preferences for {organizationName} are saved and in effect.</div>
                            <p className="text-xs text-muted-foreground">
                                Nothing is waiting on us.
                                {dedicatedServer.phase === "setting_up" ? ` ${dedicatedServer.text}` : ""}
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
                            {savesDirectly && item.id === 6 ? "Custom Details & Save" : item.title}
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
                            {!savesDirectly && (
                                <Field label="Technical contact email (for setup updates & activation)">
                                    <Input
                                        type="email"
                                        required
                                        value={opsContactEmail}
                                        onChange={(e) => setOpsContactEmail(e.target.value)}
                                        placeholder="platform-team@acme-bio.com"
                                    />
                                </Field>
                            )}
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
                                    maxLength={24}
                                    value={idPrefix}
                                    onChange={(e) => setIdPrefix(e.target.value.toUpperCase())}
                                    placeholder="REQ / URS / SYS"
                                    className="font-mono"
                                />
                            </Field>
                        </div>

                        {complianceProfile === "Custom" && (
                            <Field label="Specify your custom compliance / engineering framework *">
                                <Input
                                    required
                                    value={customComplianceProfile}
                                    onChange={(e) => setCustomComplianceProfile(e.target.value)}
                                    placeholder="e.g. DO-178C Level A, ISO 26262, FedRAMP Moderate, internal GxP SOP-402"
                                />
                            </Field>
                        )}

                        <div className="rounded-xl border border-border bg-muted/15 p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                    <div className="text-xs font-medium">Multiple / per-document requirement ID prefixes (optional)</div>
                                    <p className="text-[11px] text-muted-foreground">
                                        Many organizations use distinct ID prefixes across URS, FRS, DSW, IQ, OQ, PQ, or custom specs.
                                    </p>
                                </div>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className={secondaryActionClass}
                                    onClick={() => setShowMultiPrefixes((prev) => !prev)}
                                >
                                    {showMultiPrefixes ? "Hide per-category prefixes" : "Configure per-category prefixes"}
                                </Button>
                            </div>
                            {showMultiPrefixes && (
                                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                                    {POLICY_CATEGORIES.map((cat) => (
                                        <label key={cat} className="space-y-1 text-xs">
                                            <span className="font-mono text-muted-foreground">{cat} prefix</span>
                                            <Input
                                                maxLength={24}
                                                value={idPrefixesByCategory[cat] || ""}
                                                onChange={(e) =>
                                                    setIdPrefixesByCategory((prev) => ({
                                                        ...prev,
                                                        [cat]: e.target.value.toUpperCase(),
                                                    }))
                                                }
                                                placeholder={cat}
                                                className="h-8 font-mono text-xs"
                                            />
                                        </label>
                                    ))}
                                </div>
                            )}
                            <Field label="Custom ID numbering conventions or extra prefixes (optional)">
                                <Input
                                    value={customPrefixNotes}
                                    onChange={(e) => setCustomPrefixNotes(e.target.value)}
                                    placeholder="e.g. API-### for endpoints, SEC-### for security controls, zero-padded IDs (URS-001)"
                                    className="text-xs"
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

                        <div className="space-y-3 border-t border-border pt-4">
                            <div>
                                <div className="text-sm font-medium">Other / custom AI providers, cloud endpoints, or self-hosted models</div>
                                <p className="text-xs text-muted-foreground">
                                    Need Bedrock, Azure OpenAI, Vertex AI, vLLM, Ollama, Mistral, or an internal gateway? Select or list them here for our setup team.
                                </p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                {OTHER_PROVIDER_PRESETS.map((preset) => {
                                    const active = otherProviders.includes(preset);
                                    return (
                                        <button
                                            key={preset}
                                            type="button"
                                            onClick={() => toggleOtherProvider(preset)}
                                            className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                                                active ? "border-foreground bg-foreground text-background" : "border-border hover:bg-muted/30"
                                            }`}
                                        >
                                            {preset}
                                        </button>
                                    );
                                })}
                            </div>
                            <div className="flex gap-2">
                                <Input
                                    value={otherProviderInput}
                                    onChange={(e) => setOtherProviderInput(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter") {
                                            e.preventDefault();
                                            handleAddOtherProvider();
                                        }
                                    }}
                                    placeholder="Add another provider (e.g. Cohere, DeepSeek VPC, Internal LLM Proxy)..."
                                    className="text-xs"
                                />
                                <Button type="button" size="sm" variant="outline" className={secondaryActionClass} onClick={handleAddOtherProvider}>
                                    <Plus className="h-3.5 w-3.5" /> Add
                                </Button>
                            </div>
                            {otherProviders.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                    {otherProviders.map((prov) => (
                                        <StatusBadge key={prov} tone="solid" className="gap-1.5">
                                            {prov}
                                            <button
                                                type="button"
                                                aria-label={`Remove ${prov}`}
                                                className="ml-1 opacity-75 hover:opacity-100"
                                                onClick={() => toggleOtherProvider(prov)}
                                            >
                                                x
                                            </button>
                                        </StatusBadge>
                                    ))}
                                </div>
                            )}
                            <Field label="Provider endpoint, model pinning, or gateway requirements (optional)">
                                <Textarea
                                    rows={2}
                                    value={otherProvidersNotes}
                                    onChange={(e) => setOtherProvidersNotes(e.target.value)}
                                    placeholder="e.g. Route Claude calls via AWS Bedrock us-east-1 or Azure OpenAI deployment ID"
                                />
                            </Field>
                        </div>
                    </Section>
                )}

                {step === 3 && (
                    <Section label="Step 3: Servers & Search Indexing" bodyClassName="space-y-4 p-5">
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                            {[
                                {
                                    id: "dedicated",
                                    title: "Dedicated indexing server (we run it for you)",
                                    desc: dedicatedServer.owned
                                        ? `Included in your plan. ${dedicatedServer.text}`
                                        : "An isolated indexing server that we set up and run for your organization.",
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
                                {
                                    id: "custom_index",
                                    title: "Other / Custom Vector DB or Search Engine",
                                    desc: "Qdrant, Pinecone, Azure AI Search, Amazon OpenSearch, Weaviate, Milvus, or custom pgvector setup.",
                                    mode: "custom" as OrgEmbeddingMode,
                                    dedicated: false,
                                },
                            ].map((opt) => {
                                const selected =
                                    indexingMode === opt.mode &&
                                    (opt.mode !== "zero_third_party_tei" || needsDedicatedTei === opt.dedicated);
                                if (opt.id === "dedicated" && !dedicatedAvailable) {
                                    // Not on the plan: this is bought, not requested.
                                    return (
                                        <div key={opt.id} className="flex items-start gap-3 rounded-xl border border-dashed border-border p-4 text-sm">
                                            <Server className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                                            <span>
                                                <span className="block font-medium">{opt.title}</span>
                                                <span className="mt-0.5 block text-xs text-muted-foreground">
                                                    {opt.desc} It is an add-on (from $299 a month plus a one-time $149 setup).{" "}
                                                    {organization.billing?.status === "MANUAL"
                                                        ? "Your plan is managed by our team, so contact us to add one."
                                                        : <Link href={orgBillingHref(organization.slug)} className="underline underline-offset-2">Add it in Billing</Link>}
                                                </span>
                                            </span>
                                        </div>
                                    );
                                }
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

                        {indexingMode === "custom" && (
                            <div className="space-y-3 rounded-xl border border-border p-4">
                                <Field label="Custom search / vector database provider *">
                                    <Input
                                        value={customIndexingProvider}
                                        onChange={(e) => setCustomIndexingProvider(e.target.value)}
                                        placeholder="e.g. Qdrant Cloud VPC, Azure AI Search, Amazon OpenSearch, Pinecone"
                                    />
                                </Field>
                                <Field label="Custom indexing configuration, dimensions, or retention rules">
                                    <Textarea
                                        rows={2}
                                        value={customIndexingNotes}
                                        onChange={(e) => setCustomIndexingNotes(e.target.value)}
                                        placeholder="e.g. 1024-dim BGE embeddings, tenant-isolated namespace, VPC peering required"
                                    />
                                </Field>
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
                                {savesDirectly
                                    ? "Tell us you want SSO / SAML and a custom IP allowlist (coming soon, we will be in touch)"
                                    : "Request SSO / SAML & custom IP allowlist setup during 24-48h provisioning"}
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
                        <div className="space-y-3 border-t border-border pt-4">
                            <div>
                                <div className="text-sm font-medium">Custom security controls &amp; approval gates</div>
                                <p className="text-xs text-muted-foreground">
                                    Select additional governance workflows or describe custom multi-stage approvals required before release.
                                </p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                {SECURITY_APPROVAL_PRESETS.map((item) => {
                                    const active = customSecurityApprovals.includes(item);
                                    return (
                                        <button
                                            key={item}
                                            type="button"
                                            onClick={() => toggleCustomSecurity(item)}
                                            className={`rounded-full border px-3 py-1 text-xs transition-colors ${
                                                active ? "border-foreground bg-foreground text-background" : "border-border hover:bg-muted/30"
                                            }`}
                                        >
                                            {item}
                                        </button>
                                    );
                                })}
                            </div>
                            <Field label="Additional security, approval chain, or audit requirements (optional)">
                                <Textarea
                                    rows={3}
                                    value={customApprovalNotes}
                                    onChange={(e) => setCustomApprovalNotes(e.target.value)}
                                    placeholder="e.g. Require QA Lead + Principal Architect dual electronic signature for FRS/DSW; enforce IP allowlist + SAML groups..."
                                />
                            </Field>
                        </div>
                    </Section>
                )}

                {step === 6 && (
                    <Section label={savesDirectly ? "Step 6: Custom details & save" : "Step 6: Custom Requirements, Uploaded Reference Files & Submit"} bodyClassName="space-y-6 p-5">
                        <div className="space-y-4 rounded-xl border border-border bg-muted/15 p-4">
                            <div>
                                <div className="text-sm font-medium">{savesDirectly ? "Anything you want us to do by hand (optional)" : "Custom setup instructions & reference files"}</div>
                                <p className="text-xs text-muted-foreground">
                                    {savesDirectly
                                        ? "Your settings are saved without sending us anything. Only fill this in, or attach files, if you want our team to act on it."
                                        : "Share any additional workflow requirements or upload any number of SOPs, architecture diagrams, security questionnaires, branding guides, or sample documents for our setup team."}
                                </p>
                            </div>

                            <Field label="All other custom setup details (optional)">
                                <Textarea
                                    rows={4}
                                    value={customSetupNotes}
                                    onChange={(e) => setCustomSetupNotes(e.target.value)}
                                    placeholder={savesDirectly ? "For example custom cover logos or headers, regulatory clauses, Jira or Linear integration, a terminology glossary..." : "Tell us anything else we should tailor during your 24-48h setup (custom cover logos/headers, regulatory clauses, Jira/Linear integration, terminology glossary, custom suite chains)..."}
                                />
                            </Field>

                            <div className="space-y-3 rounded-xl border border-dashed border-border bg-background/70 p-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                        <div className="text-xs font-medium">Upload reference files (unlimited count)</div>
                                        <p className="text-[11px] text-muted-foreground">
                                            Supports .pdf, .docx, .xlsx, .csv, .md, .txt, .json, .yaml, .reqif, .png, .jpg
                                        </p>
                                    </div>
                                    <input
                                        ref={refFileUploadRef}
                                        type="file"
                                        multiple
                                        accept=".pdf,.docx,.xlsx,.csv,.tsv,.md,.txt,.json,.yaml,.yml,.reqif,.xml,.png,.jpg,.jpeg,.webp"
                                        className="hidden"
                                        onChange={handleUploadReferenceFiles}
                                    />
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        className={secondaryActionClass}
                                        disabled={uploadingRefFiles}
                                        onClick={() => refFileUploadRef.current?.click()}
                                    >
                                        {uploadingRefFiles ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UploadCloud className="h-3.5 w-3.5" />}
                                        {uploadingRefFiles ? "Uploading files..." : "Upload reference files"}
                                    </Button>
                                </div>

                                {referenceFiles.length > 0 && (
                                    <div className="divide-y divide-border rounded-lg border border-border bg-background">
                                        {referenceFiles.map((file, idx) => (
                                            <div key={file.id || `${file.filename}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                                                <div className="min-w-0 flex-1 space-y-1">
                                                    <div className="flex items-center gap-2">
                                                        <span className="truncate font-medium">{file.filename}</span>
                                                        {typeof file.byteSize === "number" && (
                                                            <span className="font-mono text-[11px] text-muted-foreground">
                                                                {Math.max(1, Math.round(file.byteSize / 1024))} KB
                                                            </span>
                                                        )}
                                                    </div>
                                                    <Input
                                                        value={file.notes || ""}
                                                        onChange={(e) => {
                                                            const nextNote = e.target.value;
                                                            setReferenceFiles((prev) =>
                                                                prev.map((item, i) => (i === idx ? { ...item, notes: nextNote } : item))
                                                            );
                                                        }}
                                                        placeholder="Optional note for this file (e.g. Apply Section 4 table layout)"
                                                        className="h-7 text-[11px]"
                                                    />
                                                </div>
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="icon"
                                                    className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                                    aria-label={`Remove ${file.filename}`}
                                                    onClick={() => setReferenceFiles((prev) => prev.filter((_, i) => i !== idx))}
                                                >
                                                    <Trash2 className="h-3.5 w-3.5" />
                                                </Button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>

                        <Field label="Starter teams to create automatically (comma-separated, optional)">
                            <Input
                                value={starterTeamsText}
                                onChange={(e) => setStarterTeamsText(e.target.value)}
                                placeholder="Validation QA, Regulatory Ops, Engineering"
                            />
                        </Field>
                        <div className="rounded-xl border border-border bg-muted/20 p-4 text-xs space-y-2">
                            <div className="flex items-center gap-2 font-medium text-foreground">
                                <ShieldCheck className="h-4 w-4" /> {savesDirectly ? "What will be saved" : "Summary sent to platform operations (24-48h setup SLA)"}
                            </div>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                <div>
                                    Organization: {organizationName} ({region})
                                    {complianceProfile === "Custom" && customComplianceProfile ? ` · ${customComplianceProfile}` : ` · ${complianceProfile}`}
                                </div>
                                {!savesDirectly && <div>Contact: {opsContactEmail || "Missing email"}</div>}
                                <div>
                                    AI Providers (no keys sent): {[...preferredProviders, ...otherProviders].join(", ") || "Custom"}
                                </div>
                                <div>
                                    Indexing / Server: {needsDedicatedTei ? "Dedicated indexing server" : (customIndexingProvider || indexingMode)}
                                </div>
                                <div>Pinned Standards: {pinnedFormatIds.join(", ")}</div>
                                <div>
                                    Uploads: {uploadedTemplates.length} template{uploadedTemplates.length === 1 ? "" : "s"}, {referenceFiles.length} reference file{referenceFiles.length === 1 ? "" : "s"}
                                </div>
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
                            {savesDirectly ? (submitting ? "Saving..." : "Save settings") : (submitting ? "Submitting request..." : "Submit setup request (24-48h)")}
                        </Button>
                    )}
                </div>
            </form>
        </div>
    );
}
