"use client"

import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Link from "next/link"
import { useAuth } from "@/lib/auth-context"
import { useWorkspace } from "@/lib/workspace-context"
import { fetchProject } from "@/lib/projects-api"
import { PromptSettings } from "@/types/project"
import { toast } from "sonner"
import { Folder, Sparkles, SlidersHorizontal, Loader2, ArrowUp, KeyRound, Users, Paperclip, UploadCloud, Building2, GitFork } from "lucide-react"
import { ImportSrsPanel } from "@/components/analysis/import-srs-panel"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Slider } from "@/components/ui/slider"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { buildModelOptions, type AiProviderEnum, type ModelOption } from "@/lib/models"
import { listFormatSpecs, type FormatMeta } from "@/lib/formats"
import { runValidation, ingestBriefFile } from "@/lib/analysis-api"
import { readApiJson, SUITE_ENDPOINTS, TEMPLATE_ENDPOINTS } from "@/lib/org-api"
import type { BlueprintItem } from "@/components/suites/types"
import { requestNotificationPermission } from "@/lib/notifications"
import { useAuthFetch } from "@/lib/hooks"
import { useModelQuota, describePickerQuota, quotaKey } from "@/lib/model-quota"
import { PlanUsageNotice } from "@/components/plan-usage-notice"
import { StartWithoutKey } from "@/components/start-without-key"
import { SuitePlanNotice } from "@/components/suites/suite-plan-notice"
import { suiteNeedsUpgrade, usePlanUsage } from "@/lib/plan-usage"
import { extractErrorMessage } from "@/lib/api-response"
import type { DocumentTemplateRecord } from "@/types/organization"

// No model id or format is hardcoded here — the picker fills modelName in from the models
// the user's own provider keys expose, and leaving format unset lets the organization's
// default format policy apply on the backend.
const DEFAULT_SETTINGS: PromptSettings = {
    profile: "default",
    depth: 3,
    strictness: 3,
    modelProvider: "google",
    modelName: "",
}

const AUTO_FORMAT_VALUE = "__default__"

const FORMAT_OPTIONS = listFormatSpecs(true)

const FORMAT_GROUP_ORDER: Array<{ label: string; categories: string[] }> = [
    { label: "Core Software Specs", categories: ["SRS", "PRD"] },
    { label: "Enterprise & Product", categories: ["BRD", "TEST"] },
    { label: "Architecture & Design", categories: ["DS", "HLD", "LLD", "ADR", "API"] },
    { label: "GxP & Regulated Validation", categories: ["URS", "FRS", "IQ", "OQ", "PQ", "RTM"] },
    { label: "Risk, Compliance & Security", categories: ["IEC62304", "FMEA", "PART11", "SOC2", "THREAT"] },
]

function groupFormatsByDomain(specs: FormatMeta[]): Array<{ label: string; items: FormatMeta[] }> {
    const used = new Set<string>()
    const groups: Array<{ label: string; items: FormatMeta[] }> = []
    for (const def of FORMAT_GROUP_ORDER) {
        const items = specs.filter((s) => def.categories.includes((s.category || "").toUpperCase()))
        if (items.length > 0) {
            items.forEach((s) => used.add(s.id))
            groups.push({ label: def.label, items })
        }
    }
    const rest = specs.filter((s) => !used.has(s.id))
    if (rest.length > 0) groups.push({ label: "Other Standards", items: rest })
    return groups
}

const GROUPED_FORMAT_OPTIONS = groupFormatsByDomain(FORMAT_OPTIONS)

const PROFILES = [
    { value: "default", label: "General Software (Default)" },
    { value: "business_analyst", label: "Business Analyst (ROI Focused)" },
    { value: "system_architect", label: "System Architect (Tech Focused)" },
    { value: "security_analyst", label: "Security Analyst (Safety Focused)" },
]

interface ProviderKeyLite {
    provider: AiProviderEnum
    isActive: boolean
    availableModels?: { id: string; label: string }[] | null
}

interface BriefAttachment {
    readonly id: number
    artifactId: string | null
    name: string
    promptText?: string
}

function canonicalProvider(provider: string | undefined): string {
    const value = (provider || "").toUpperCase()
    if (value === "GOOGLE" || value === "GEMINI") return "GEMINI"
    if (value === "ANTHROPIC") return "CLAUDE"
    if (value === "XAI") return "GROK"
    return value
}

const settingsProviders: Record<AiProviderEnum, NonNullable<PromptSettings["modelProvider"]>> = {
    GEMINI: "google",
    OPENAI: "openai",
    CLAUDE: "claude",
    GROK: "grok",
    GROQ: "groq",
}

const modelId = (model: ModelOption) => `${model.provider}:${model.value}`

const EXAMPLES = [
    "A subscription billing platform with tiered plans, dunning, and Stripe payouts.",
    "An IoT fleet dashboard that ingests sensor telemetry and raises threshold alerts.",
    "A patient intake portal with insurance verification and HIPAA-compliant records.",
    "A multi-vendor marketplace with escrow payments, reviews, and dispute resolution.",
]

function deriveName(text: string): string {
    const words = text.trim().replace(/\s+/g, " ").split(" ").slice(0, 6).join(" ")
    return words.length > 60 ? words.slice(0, 60) : words
}

function composeBrief(notes: string, attachments: BriefAttachment[]): string {
    return [notes, ...attachments.map(({ promptText }) => promptText ?? "")]
        .map(text => text.trim())
        .filter(Boolean)
        .join("\n\n")
}

function resolveBriefTitle(title: string, description: string): string {
    return title.trim() || deriveName(description) || "Untitled System"
}

const MAX_BRIEF_LENGTH = 50000

function serializedBriefLength(description: string, projectTitle: string): number {
    const combined = `Project: ${projectTitle}\n\nDescription:\n${description}`
    const words = combined.split(/\s+/).filter(Boolean)
    return JSON.stringify(words).length
}

function NewAnalysisContent() {
    const router = useRouter()
    const searchParams = useSearchParams()
    const { token, user } = useAuth()
    const { activeTeam, activeTeamId, teams, refreshWorkspaceData } = useWorkspace()
    const { usage: planUsage } = usePlanUsage()
    const authFetch = useAuthFetch()
    const projectId = searchParams.get("projectId")
    const urlTeamId = searchParams.get("teamId")
    const organizationIdParam = searchParams.get("organizationId")
    const orgSlugParam = searchParams.get("orgSlug")
    const targetTeamId = !projectId ? (urlTeamId || activeTeamId || null) : null
    const [composerMode, setComposerMode] = useState<"generate" | "import">(() =>
        searchParams.get("mode") === "import" ? "import" : "generate"
    )
    const [generationScope, setGenerationScope] = useState<"single" | "suite">(() =>
        searchParams.get("scope") === "suite" ? "suite" : "single"
    )
    const [availableBlueprints, setAvailableBlueprints] = useState<BlueprintItem[]>([])
    const [selectedBlueprintId, setSelectedBlueprintId] = useState<string>(() =>
        searchParams.get("blueprint") || "urs-frs-dsw"
    )
    const targetTeam = targetTeamId
        ? teams.find((t) => t.id === targetTeamId) || (activeTeam?.id === targetTeamId ? activeTeam : null)
        : null
    const initialTemplate = searchParams.get("template")
    const initialTemplateId = searchParams.get("templateId")
    const initialTitle = searchParams.get("title")
    const initialDesc = searchParams.get("desc")
    const initialFormat = searchParams.get("format")

    const [projectName, setProjectName] = useState(() => {
        if (initialTitle) return initialTitle
        if (initialTemplate === "ecommerce") return "E-Commerce Microservices Engine"
        if (initialTemplate === "telehealth") return "HIPAA Telehealth Consultations"
        if (initialTemplate === "fintech") return "FinTech Real-Time Ledger & Payments"
        if (initialTemplate === "ai_agent") return "Autonomous AI Agent Platform"
        return ""
    })
    const [description, setDescription] = useState(() => {
        if (initialDesc) return initialDesc
        if (initialTemplate === "ecommerce") return "A high-throughput distributed e-commerce architecture with inventory reservation, payment orchestration, and PCI-DSS compliance."
        if (initialTemplate === "telehealth") return "Doctor-patient video platform with end-to-end encrypted consultations, EHR integration, and medical record audit logging."
        if (initialTemplate === "fintech") return "Multi-currency ledger system with automated reconciliation, fraud detection risk engine, and idempotency guarantees."
        if (initialTemplate === "ai_agent") return "Multi-agent task orchestration system with tool execution sandboxes, server-authoritative persistence, and token budget governance."
        return ""
    })
    const [settings, setSettings] = useState<PromptSettings>(() => ({
        ...DEFAULT_SETTINGS,
        ...(initialFormat ? { format: initialFormat } : {}),
        ...(initialTemplateId ? { templateId: initialTemplateId } : {}),
    }))
    const [providerKeys, setProviderKeys] = useState<ProviderKeyLite[]>([])
    const [availableTemplates, setAvailableTemplates] = useState<DocumentTemplateRecord[]>([])
    const [keysLoaded, setKeysLoaded] = useState(false)
    // The workspace ("" for personal, else the organization id) the loaded keys belong to. The
    // project, and with it the organization, can load after the personal keys do.
    const [keysScope, setKeysScope] = useState<string | null>(null)
    const [keysError, setKeysError] = useState(false)
    const [keyLoadAttempt, setKeyLoadAttempt] = useState(0)
    const [contextProject, setContextProject] = useState<{
        id: string;
        name: string;
        teamName?: string | null;
        organizationId?: string | null;
        canEdit?: boolean;
        missing?: boolean;
    } | null>(null)
    const [isAnalyzing, setIsAnalyzing] = useState(false)
    const [submitError, setSubmitError] = useState<string | null>(null)
    const [isIngesting, setIsIngesting] = useState(false)
    const [attachedArtifacts, setAttachedArtifacts] = useState<BriefAttachment[]>([])
    const briefText = useMemo(() => composeBrief(description, attachedArtifacts), [description, attachedArtifacts])
    const nextAttachmentId = useRef(0)
    const committedBrief = useRef({ description, projectName, attachedArtifacts })
    useLayoutEffect(() => {
        committedBrief.current = { description, projectName, attachedArtifacts }
    }, [description, projectName, attachedArtifacts])
    const fileInputRef = useRef<HTMLInputElement>(null)
    const { quota } = useModelQuota()
    const textareaRef = useRef<HTMLTextAreaElement>(null)

    const handleAttachBrief = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0]
        e.target.value = ""
        if (!file || !token || isAnalyzing || isIngesting) return
        if (attachedArtifacts.length >= 10) {
            toast.error("Maximum of 10 attached brief artifacts reached. Remove one before adding another.")
            return
        }
        const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || ""
        const isLocalBackend = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(backendUrl)
        const maxHostedBinaryBytes = Math.floor(3.2 * 1024 * 1024)
        const maxBytes = isLocalBackend ? 10 * 1024 * 1024 : maxHostedBinaryBytes
        if (file.size > maxBytes) {
            toast.error(isLocalBackend
                ? "Files can be up to 10 MB. Please use a smaller file."
                : "Files can be up to 3.2 MB. Please use a smaller file.")
            return
        }
        setIsIngesting(true)
        try {
            const buffer = await file.arrayBuffer()
            const bytes = new Uint8Array(buffer)
            let binary = ""
            const chunkSize = 0x8000
            for (let i = 0; i < bytes.length; i += chunkSize) {
                binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
            }
            const base64Data = btoa(binary)
            const artifact = await ingestBriefFile(token, {
                filename: file.name,
                mimeType: file.type || undefined,
                base64Data,
                projectId: projectId || null,
                modelProvider: selectedModel ? settingsProviders[selectedModel.provider] : (settings.modelProvider || null),
                modelName: selectedModel?.value || settings.modelName || null
            }, authFetch)
            if (artifact.warnings?.length) {
                toast.warning(artifact.warnings[0])
            }
            if (!artifact.promptReadyText && !artifact.artifactId) return

            const committed = committedBrief.current
            if (artifact.artifactId && committed.attachedArtifacts.some(a => a.artifactId === artifact.artifactId)) return
            const attachment: BriefAttachment = {
                id: nextAttachmentId.current++,
                artifactId: artifact.artifactId,
                name: file.name,
                promptText: artifact.promptReadyText || undefined,
            }
            const nextAttachments = [...committed.attachedArtifacts, attachment]
            if (attachment.promptText) {
                const filenameTitle = file.name.replace(/\.[^.]+$/, "").trim()
                const committedTitle = committed.projectName.trim()
                const nextCandidate = composeBrief(committed.description, nextAttachments)
                const effectiveTitle = resolveBriefTitle(committedTitle || filenameTitle, nextCandidate)
                const length = Math.max(nextCandidate.length, serializedBriefLength(nextCandidate, effectiveTitle))
                if (length > MAX_BRIEF_LENGTH) {
                    toast.error(`Attaching ${file.name} would exceed the 50,000-character generation limit (${length.toLocaleString()} characters). Trim existing text or upload a smaller brief.`)
                    return
                }
                if (!committedTitle && filenameTitle) setProjectName(filenameTitle)
                toast.success(`Ingested ${file.name}`)
            }
            setAttachedArtifacts(nextAttachments)
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to ingest brief file")
        } finally {
            setIsIngesting(false)
        }
    }

    useEffect(() => {
        let active = true
        if (projectId && token) {
            fetchProject(token, projectId, authFetch).then(p => {
                if (!active) return
                const canEdit = p.capabilities ? p.capabilities.canEditContent : (!p.myRole || p.myRole !== "VIEWER")
                setContextProject({
                    id: projectId,
                    name: p.name,
                    teamName: p.team?.name || null,
                    organizationId: p.organizationId || null,
                    canEdit,
                })
                if (p.settings) {
                    setSettings(prev => ({
                        ...prev,
                        ...p.settings,
                        ...(initialFormat ? { format: initialFormat, templateId: undefined } : {}),
                        ...(initialTemplateId ? { templateId: initialTemplateId, format: undefined } : {}),
                    }))
                }
            }).catch(() => {
                if (active) setContextProject({ id: projectId, name: "Unavailable project", canEdit: false, missing: true })
            })
        }
        return () => { active = false }
    }, [projectId, token, authFetch, initialFormat, initialTemplateId])

    const effectiveOrgId = organizationIdParam || contextProject?.organizationId || null
    // Suites are on paid plans. Inside an organization or shared team the server decides by that workspace.
    const suiteLocked = suiteNeedsUpgrade(planUsage, { organizationId: effectiveOrgId, teamId: targetTeamId })

    useEffect(() => {
        if (!token) return
        const request = new AbortController()
        const keysUrl = effectiveOrgId
            ? `${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/provider-keys?organizationId=${encodeURIComponent(effectiveOrgId)}`
            : `${process.env.NEXT_PUBLIC_BACKEND_URL}/settings/provider-keys`
        authFetch(keysUrl, {
            headers: { Authorization: `Bearer ${token}` },
            signal: request.signal,
        })
            .then(res => {
                if (!res.ok) throw new Error("Provider key request failed")
                return res.json()
            })
            .then(json => {
                const keys = (json.data || json) as ProviderKeyLite[]
                if (!Array.isArray(keys)) throw new Error("Invalid provider key response")
                if (!request.signal.aborted) {
                    setProviderKeys(keys.filter(k => k.isActive))
                    setKeysError(false)
                }
            })
            .catch(() => {
                if (!request.signal.aborted) setKeysError(true)
            })
            .finally(() => {
                if (!request.signal.aborted) {
                    setKeysLoaded(true)
                    setKeysScope(effectiveOrgId || "")
                }
            })
        return () => request.abort()
    }, [token, authFetch, keyLoadAttempt, effectiveOrgId])

    useEffect(() => {
        if (!token) return
        let cancelled = false
        const query = effectiveOrgId
            ? `?organizationId=${encodeURIComponent(effectiveOrgId)}&includeSystem=true`
            : "?includeSystem=true"
        const bpQuery = effectiveOrgId ? `?organizationId=${encodeURIComponent(effectiveOrgId)}` : ""
        Promise.all([
            authFetch(TEMPLATE_ENDPOINTS.list(query)).then((res) => readApiJson<{ templates: DocumentTemplateRecord[] }>(res)).catch(() => null),
            authFetch(TEMPLATE_ENDPOINTS.blueprints(bpQuery)).then((res) => readApiJson<{ blueprints: BlueprintItem[] }>(res)).catch(() => null),
        ]).then(([tplData, bpData]) => {
            if (cancelled) return
            if (Array.isArray(tplData?.templates)) {
                setAvailableTemplates(tplData.templates)
            }
            if (Array.isArray(bpData?.blueprints) && bpData.blueprints.length > 0) {
                setAvailableBlueprints(bpData.blueprints)
                setSelectedBlueprintId((prev) =>
                    bpData.blueprints.some((b) => b.id === prev) ? prev : bpData.blueprints[0].id
                )
            }
        })
        return () => {
            cancelled = true
        }
    }, [token, authFetch, effectiveOrgId])

    const customTemplates = useMemo(
        () => availableTemplates.filter((t) => !t.isSystem),
        [availableTemplates]
    )

    // Models the user can actually generate with — driven entirely by their own keys.
    const modelOptions = useMemo(() => buildModelOptions(providerKeys), [providerKeys])
    const selectedModel = modelOptions.find(model => (
        model.value === settings.modelName
        && canonicalProvider(model.provider) === canonicalProvider(settings.modelProvider)
    )) ?? modelOptions.find(model => !quota[quotaKey(model.provider, model.value)]?.isExhausted)
    const fallbackOptions = useMemo(() => modelOptions.filter(model => model !== selectedModel), [modelOptions, selectedModel])
    const projectLoading = Boolean(projectId && token && contextProject?.id !== projectId)
    // Only claim "no keys" for the workspace the keys were actually loaded for, and not while the
    // project (which decides the workspace) is still loading.
    const hasNoKeys = keysLoaded && !keysError && !projectLoading
        && keysScope === (effectiveOrgId || "") && providerKeys.length === 0
    const modelUsable = keysLoaded && !keysError && selectedModel
        && !quota[quotaKey(selectedModel.provider, selectedModel.value)]?.isExhausted
    const availableFallbackOptions = useMemo(() => fallbackOptions.filter((model) => (
        !quota[quotaKey(model.provider, model.value)]?.isExhausted
    )), [fallbackOptions, quota])
    const fallbackModels = useMemo(() => settings.fallbackModels || [], [settings.fallbackModels])
    const eligibleFallbackModels = useMemo(() => fallbackModels.filter((model) => (
        availableFallbackOptions.some((option) => (
            option.value === model.modelName
            && canonicalProvider(option.provider) === canonicalProvider(model.modelProvider)
        ))
    )), [availableFallbackOptions, fallbackModels])
    const isFallbackSelected = (provider: string, modelName: string) => eligibleFallbackModels.some((model) => (
        model.modelName === modelName && canonicalProvider(model.modelProvider) === canonicalProvider(provider)
    ))

    const toggleFallbackModel = (provider: string, modelName: string) => {
        setSettings((prev) => {
            const current = prev.fallbackModels || []
            const exists = current.some((model) => (
                model.modelName === modelName
                && canonicalProvider(model.modelProvider) === canonicalProvider(provider)
            ))
            return {
                ...prev,
                fallbackModels: exists
                    ? current.filter((model) => !(
                        model.modelName === modelName
                        && canonicalProvider(model.modelProvider) === canonicalProvider(provider)
                    ))
                    : [...current, { modelProvider: provider, modelName }],
            }
        })
    }

    // Auto-grow the composer as the description grows, ChatGPT-style.
    useEffect(() => {
        const el = textareaRef.current
        if (!el) return
        el.style.height = "auto"
        el.style.height = `${Math.min(el.scrollHeight, 320)}px`
    }, [description])

    const handleAnalyze = async () => {
        if (!token) {
            toast.error("You must be logged in to start an analysis.")
            return
        }
        if (isAnalyzing || isIngesting || projectLoading || !modelUsable) {
            return
        }
        if (projectId && contextProject && contextProject.canEdit === false) {
            toast.error(
                contextProject.missing
                    ? "The target project is unavailable or you no longer have access."
                    : "Read-only viewers cannot start a new analysis in this project.",
            )
            return
        }
        if (!projectId && targetTeam && targetTeam.capabilities && !targetTeam.capabilities.canCreateProjects) {
            toast.error("Your role in this team cannot create new specs or projects.")
            return
        }
        if (settings.allowModelFallback === true && eligibleFallbackModels.length === 0) {
            toast.error("Choose at least one approved fallback model, or turn automatic fallback off.")
            return
        }
        const desc = briefText
        if (!desc) {
            toast.error("Describe what the system should do to get started.")
            return
        }
        const effectiveName = resolveBriefTitle(projectName, desc)
        const length = Math.max(desc.length, serializedBriefLength(desc, effectiveName))
        if (length > MAX_BRIEF_LENGTH) {
            toast.error(`Your brief exceeds the 50,000-character generation limit (${length.toLocaleString()} characters). Shorten your brief or remove an attachment before starting analysis.`)
            return
        }
        if (generationScope === "suite" && suiteLocked) {
            toast.error("Document suites are on Pro, Team and Organization. Switch to a single document, or upgrade to Pro.")
            return
        }
        const attachedArtifactIds = attachedArtifacts.flatMap(a => a.artifactId ? [a.artifactId] : [])
        const snapshotTeamId = targetTeamId

        setIsAnalyzing(true)
        setSubmitError(null)
        const loadingToast = toast.loading(
            generationScope === "suite" ? "Launching interconnected suite..." : "Capturing your brief..."
        )

        void requestNotificationPermission()

        try {
            if (generationScope === "suite") {
                const chainRes = await authFetch(SUITE_ENDPOINTS.generateChain(), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        name: effectiveName,
                        blueprintId: selectedBlueprintId,
                        ...(effectiveOrgId ? { organizationId: effectiveOrgId } : {}),
                        ...(projectId ? { projectId } : {}),
                        ...(snapshotTeamId ? { teamId: snapshotTeamId } : {}),
                        systemBrief: desc,
                        mode: "ai",
                        modelName: selectedModel.value,
                        modelProvider: settingsProviders[selectedModel.provider],
                    }),
                })
                const chainData = await readApiJson<{ suite: { id: string } }>(chainRes)
                toast.success("Interconnected suite generation started", { id: loadingToast })
                await refreshWorkspaceData()
                router.push(orgSlugParam ? `/org/${orgSlugParam}/suites/${chainData.suite.id}` : `/suites/${chainData.suite.id}`)
                return
            }

            const { format: selectedFormat, templateId: selectedTemplateId, ...restSettings } = settings
            const response = await authFetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/analyze`, {
                method: "POST",
                credentials: "include",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({
                    text: desc,
                    // Must be the `details` shape — that is what createDraftAnalysis, the
                    // draft editor, and the pipeline all read. Sending anything else
                    // creates an empty draft and makes the next screen ask for the same
                    // name + description all over again.
                    srsData: {
                        details: {
                            projectName: { content: effectiveName },
                            fullDescription: { content: desc },
                        },
                    },
                    projectId: projectId || undefined,
                    teamId: snapshotTeamId || undefined,
                    ...(organizationIdParam && !projectId ? { organizationId: organizationIdParam } : {}),
                    ...(selectedTemplateId ? { templateId: selectedTemplateId } : {}),
                    ...(attachedArtifactIds.length > 0 ? { artifactIds: attachedArtifactIds } : {}),
                    settings: {
                        ...restSettings,
                        ...(selectedFormat && !selectedTemplateId ? { format: selectedFormat } : {}),
                        ...(selectedTemplateId ? { templateId: selectedTemplateId } : {}),
                        modelName: selectedModel.value,
                        modelProvider: settingsProviders[selectedModel.provider],
                        // Project settings can contain a fallback that was later made primary,
                        // removed from a provider key, or exhausted. Submit only choices that
                        // are still visible and usable in this run.
                        fallbackModels: eligibleFallbackModels,
                    },
                    draft: true,
                }),
            })

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}))
                throw new Error(extractErrorMessage(errorData, "Failed to initialize analysis."))
            }

            const json = await response.json()
            const data = json.data || json
            if (data.status === "draft" && data.id) {
                // This composer is the one and only input layer. Run the Layer-2 quality
                // gate right here so the user goes straight to the review screen — there is
                // no second form re-asking for name + description.
                toast.loading("Checking your brief for gaps...", { id: loadingToast })
                try {
                    const validation = await runValidation(data.id, token, authFetch)
                    // A check that cannot run comes back 200 with SERVICE_ERROR in the body,
                    // not as a thrown error. Reporting that as success sent the user to a
                    // review screen whose findings were missing with no reason given.
                    const status = (validation?.data || validation)?.metadata?.validationResult?.validation_status
                    if (status === 'SERVICE_ERROR') {
                        toast.warning("Saved your brief — the quality check is unavailable. You can retry it or generate anyway.", { id: loadingToast })
                    } else {
                        toast.success("Brief captured — reviewing it now.", { id: loadingToast })
                    }
                } catch {
                    // Validation is an AI call and can be rate-limited/unavailable. The draft
                    // is already saved with everything the user typed, so drop them into the
                    // review screen (pre-filled) where they can retry the check.
                    toast.warning("Saved your brief — the quality check is busy, you can retry it there.", { id: loadingToast })
                }
                await refreshWorkspaceData()
                router.push(`/analysis/${data.id}`)
            } else {
                throw new Error("Unexpected response from server.")
            }
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : "Failed to initialize analysis"
            setSubmitError(message)
            toast.error(message, { id: loadingToast })
        } finally {
            setIsAnalyzing(false)
        }
    }

    const firstName = user?.name?.split(" ")[0]

    return (
        <div className="min-h-[calc(100vh-1px)] flex flex-col items-center justify-center px-4 py-16">
            <div className="w-full max-w-2xl">
                {projectId ? (
                    <div className="mb-6 mx-auto w-fit border border-foreground/10 rounded-full px-3 py-1.5 flex items-center gap-2 text-xs">
                        <Folder size={13} className="text-muted-foreground" />
                        <span className="text-muted-foreground">Adding to</span>
                        <strong className="font-medium">{projectLoading ? "…" : contextProject?.name}</strong>
                        {contextProject?.teamName && (
                            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                                {contextProject.teamName}
                            </span>
                        )}
                    </div>
                ) : targetTeam ? (
                    <div className="mb-6 mx-auto w-fit border border-primary/30 bg-primary/5 rounded-full px-3 py-1.5 flex items-center gap-2 text-xs">
                        <Users size={13} className="text-primary" />
                        <span className="text-muted-foreground">Team Workspace:</span>
                        <strong className="font-medium text-foreground">{targetTeam.name}</strong>
                    </div>
                ) : organizationIdParam ? (
                    <div className="mb-6 mx-auto w-fit border border-primary/30 bg-primary/5 rounded-full px-3 py-1.5 flex items-center gap-2 text-xs">
                        <Building2 size={13} className="text-primary" />
                        <span className="text-muted-foreground">Organization document</span>
                        {(settings.templateId || settings.format) && (
                            <span className="rounded-full bg-background/80 px-2 py-0.5 font-mono text-[10px] text-foreground">
                                {customTemplates.find((t) => t.id === settings.templateId)?.name || FORMAT_OPTIONS.find((f) => f.id === settings.format)?.name || settings.format}
                            </span>
                        )}
                    </div>
                ) : null}

                <div className="text-center mb-8">
                    <div className="inline-flex items-center gap-1 rounded-lg bg-muted/50 p-1 mb-4 border border-foreground/10">
                        <button
                            type="button"
                            onClick={() => setComposerMode("generate")}
                            className={cn(
                                "px-3 py-1 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5",
                                composerMode === "generate" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            <Sparkles className="w-3.5 h-3.5" /> Generate with AI
                        </button>
                        <button
                            type="button"
                            onClick={() => setComposerMode("import")}
                            className={cn(
                                "px-3 py-1 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5",
                                composerMode === "import" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            <UploadCloud className="w-3.5 h-3.5" /> Upload Existing SRS
                        </button>
                    </div>
                    <h1 className="text-3xl lg:text-4xl font-display tracking-tight mb-2">
                        {composerMode === "import"
                            ? "Import & update an existing specification"
                            : (firstName ? `What are we specifying, ${firstName}?` : "What are we specifying today?")}
                    </h1>
                    <p className="text-muted-foreground text-sm">
                        {composerMode === "import"
                            ? "Upload an existing Word, Excel, CSV, ReqIF, PDF, or Markdown SRS to preserve IDs, edit in Live Grid, or evolve into new versions."
                            : "Paste raw stakeholder notes or a rough brief. SRA picks out the scope, features and requirements and writes them in the format you choose."}
                    </p>
                </div>

                {composerMode === "import" ? (
                    <div className="rounded-2xl border border-foreground/15 bg-background shadow-sm p-5">
                        <ImportSrsPanel
                            projectId={projectId || null}
                            teamId={targetTeamId || null}
                            organizationId={organizationIdParam || null}
                            onImported={(id) => router.push(`/analysis/${id}`)}
                        />
                    </div>
                ) : (
                <>

                {/* Chat-style composer — the input layer. A single focused surface: name it,
                    describe it, pick a model, send. */}
                <div className="rounded-2xl border border-foreground/15 bg-background shadow-sm focus-within:border-foreground/30 focus-within:shadow-md transition-all">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-foreground/[0.06] px-4 py-2.5">
                        <div className="inline-flex items-center rounded-lg border border-foreground/10 bg-muted/40 p-0.5 text-xs">
                            <button
                                type="button"
                                onClick={() => setGenerationScope("single")}
                                className={cn(
                                    "rounded-md px-2.5 py-1 font-medium transition-colors",
                                    generationScope === "single" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                                )}
                            >
                                Single Document
                            </button>
                            <button
                                type="button"
                                onClick={() => setGenerationScope("suite")}
                                className={cn(
                                    "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors",
                                    generationScope === "suite" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                                )}
                            >
                                <GitFork className="h-3 w-3" /> Interconnected Suite
                            </button>
                        </div>

                        {generationScope === "suite" && suiteLocked && <div className="basis-full"><SuitePlanNotice /></div>}
                        {generationScope === "suite" && (
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <Select
                                    value={selectedBlueprintId}
                                    onValueChange={setSelectedBlueprintId}
                                >
                                    <SelectTrigger size="sm" className="h-7 w-auto max-w-[260px] rounded-full border-foreground/15 text-xs">
                                        <SelectValue placeholder="Choose suite blueprint" />
                                    </SelectTrigger>
                                    <SelectContent align="end" className="max-h-72">
                                        {(availableBlueprints.length > 0 ? availableBlueprints : [
                                            { id: "urs-frs-dsw", name: "Core Engineering Suite (URS + FRS + DSW)", nodes: [] },
                                        ]).map((bp) => (
                                            <SelectItem key={bp.id} value={bp.id} className="text-xs">
                                                {bp.name}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        )}
                    </div>

                    {generationScope === "suite" && (() => {
                        const bp = availableBlueprints.find((b) => b.id === selectedBlueprintId)
                        const nodes = bp?.nodes || bp?.documentsJson || []
                        if (nodes.length === 0) return null
                        return (
                            <div className="flex flex-wrap items-center gap-1.5 border-b border-foreground/[0.06] bg-muted/20 px-4 py-2 text-[11px]">
                                <span className="text-muted-foreground mr-1">Connected outputs:</span>
                                {nodes.map((n, idx) => (
                                    <span key={n.slotKey} className="inline-flex items-center gap-1">
                                        {idx > 0 && <span className="text-muted-foreground/60">→</span>}
                                        <span className="rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] font-medium">
                                            {n.label || n.title || n.category}
                                        </span>
                                    </span>
                                ))}
                            </div>
                        )
                    })()}

                    <input
                        type="text"
                        placeholder="Name your project (optional)"
                        value={projectName}
                        onChange={(e) => setProjectName(e.target.value)}
                        disabled={isAnalyzing}
                        className="w-full bg-transparent px-4 pt-3.5 pb-1 text-sm font-medium outline-none placeholder:text-muted-foreground/60 placeholder:font-normal"
                    />
                    <textarea
                        ref={textareaRef}
                        placeholder="Describe what the system should do…"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        disabled={isAnalyzing}
                        rows={2}
                        onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault()
                                if (!isAnalyzing && briefText) handleAnalyze()
                            }
                        }}
                        className="w-full resize-none bg-transparent px-4 pt-1 pb-2 text-sm leading-relaxed outline-none placeholder:text-muted-foreground/60 min-h-[64px]"
                    />

                    {attachedArtifacts.map(attachment => (
                        <div key={attachment.id} className="mx-4 mb-2 overflow-hidden rounded-lg border border-foreground/10">
                            <div className="flex items-center justify-between gap-2 bg-muted/30 px-3 py-1.5">
                                <span className="truncate text-xs text-muted-foreground">{attachment.name}</span>
                                <button
                                    type="button"
                                    aria-label={`Remove ${attachment.name}`}
                                    disabled={isAnalyzing}
                                    className="rounded px-1.5 text-muted-foreground hover:text-foreground"
                                    onClick={() => setAttachedArtifacts(prev => prev.filter(a => a.id !== attachment.id))}
                                >
                                    ×
                                </button>
                            </div>
                            {attachment.promptText !== undefined && (
                                <textarea
                                    aria-label={attachment.name}
                                    value={attachment.promptText}
                                    disabled={isAnalyzing}
                                    rows={3}
                                    onChange={e => {
                                        const promptText = e.target.value
                                        setAttachedArtifacts(prev => prev.map(a => a.id === attachment.id ? { ...a, promptText } : a))
                                    }}
                                    className="block w-full resize-y bg-transparent px-3 py-2 text-sm leading-relaxed"
                                />
                            )}
                        </div>
                    ))}

                    <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-t border-foreground/[0.06]">
                        <div className="flex items-center gap-1.5 min-w-0">
                            {/* Model picker — a standalone Select (portals to the body on its
                                own). Kept out of the settings Popover on purpose: nesting one
                                Radix portal inside another breaks the dropdown's collision
                                detection, which is what clipped the list before. */}
                            <Select
                                value={selectedModel ? modelId(selectedModel) : ""}
                                disabled={!keysLoaded || keysError}
                                onValueChange={(val) => {
                                    const model = modelOptions.find(m => modelId(m) === val)
                                    if (!model) return
                                    setSettings(prev => ({
                                        ...prev,
                                        modelName: model.value,
                                        modelProvider: settingsProviders[model.provider]
                                    }))
                                }}
                            >
                                <SelectTrigger
                                    size="sm"
                                    className="h-7 w-auto max-w-[190px] rounded-full border-foreground/10 px-2.5 text-xs gap-1.5 shadow-none"
                                    aria-label="AI model"
                                >
                                    <Sparkles className="h-3 w-3 text-muted-foreground" />
                                    <SelectValue placeholder="Model" />
                                </SelectTrigger>
                                <SelectContent align="start" className="max-w-[calc(100vw-2rem)]">
                                    {modelOptions.length === 0 ? (
                                        <div className="px-2 py-1.5 text-xs text-muted-foreground">
                                            {hasNoKeys ? "Add a provider key in Settings" : "Verify an available model in Settings"}
                                        </div>
                                    ) : modelOptions.map(m => {
                                        const q = quota[quotaKey(m.provider, m.value)]
                                        const note = describePickerQuota(q)
                                        return (
                                            <SelectItem
                                                key={`${m.provider}:${m.value}`}
                                                value={modelId(m)}
                                                // Out of quota means the run would die partway
                                                // through, so the choice is removed rather than
                                                // merely warned about.
                                                disabled={q?.isExhausted}
                                            >
                                                <span className="flex flex-col items-start gap-0.5">
                                                    <span>{m.label}{m.hint ? ` · ${m.hint}` : ""}</span>
                                                    {note && (
                                                        <span className={cn(
                                                            "text-[10px]",
                                                            q?.isExhausted ? "text-destructive" : "text-muted-foreground"
                                                        )}>
                                                            {note}
                                                        </span>
                                                    )}
                                                </span>
                                            </SelectItem>
                                        )
                                    })}
                                </SelectContent>
                            </Select>

                            {/* Advanced settings — persona uses buttons (not a nested Select)
                                so nothing inside the Popover opens a second portal. */}
                            <Popover>
                                <PopoverTrigger asChild>
                                    <Button variant="ghost" size="icon" className="h-7 w-7 rounded-full text-muted-foreground" aria-label="Analysis settings">
                                        <SlidersHorizontal className="h-3.5 w-3.5" />
                                    </Button>
                                </PopoverTrigger>
                                <PopoverContent
                                    side="top"
                                    align="start"
                                    sideOffset={8}
                                    collisionPadding={16}
                                    className="w-80 p-4 max-h-[min(28rem,var(--radix-popover-content-available-height))] overflow-y-auto"
                                >
                                    <div className="space-y-4">
                                        <h4 className="font-medium leading-none flex items-center gap-2 text-sm">
                                            <SlidersHorizontal className="h-4 w-4" /> Analysis settings
                                        </h4>

                                        {providerKeys.length > 0 && (
                                            <Link href="/settings" className="flex items-center gap-1.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors">
                                                <KeyRound className="h-3 w-3 shrink-0" />
                                                Manage provider keys &amp; models in Settings
                                            </Link>
                                        )}

                                        <div className="space-y-1.5">
                                            <Label>Output format</Label>
                                            <Select
                                                value={
                                                    settings.templateId
                                                        ? `tpl:${settings.templateId}`
                                                        : (settings.format || AUTO_FORMAT_VALUE)
                                                }
                                                onValueChange={(val) =>
                                                    setSettings(prev => {
                                                        if (val === AUTO_FORMAT_VALUE) {
                                                            return { ...prev, format: undefined, templateId: undefined }
                                                        }
                                                        if (val.startsWith("tpl:")) {
                                                            return { ...prev, templateId: val.slice(4), format: undefined }
                                                        }
                                                        return { ...prev, format: val, templateId: undefined }
                                                    })
                                                }
                                            >
                                                <SelectTrigger className="h-8 text-xs">
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent className="max-h-80 overflow-y-auto">
                                                    <SelectItem value={AUTO_FORMAT_VALUE} className="text-xs">
                                                        Workspace / Organization Default
                                                    </SelectItem>
                                                    {customTemplates.length > 0 && (
                                                        <SelectGroup>
                                                            <SelectLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
                                                                Organization &amp; Custom Templates
                                                            </SelectLabel>
                                                            {customTemplates.map((tpl) => (
                                                                <SelectItem key={tpl.id} value={`tpl:${tpl.id}`} className="text-xs">
                                                                    {tpl.name} ({tpl.category})
                                                                </SelectItem>
                                                            ))}
                                                        </SelectGroup>
                                                    )}
                                                    {GROUPED_FORMAT_OPTIONS.map((grp) => (
                                                        <SelectGroup key={grp.label}>
                                                            <SelectLabel className="text-[10px] uppercase tracking-wider text-muted-foreground">
                                                                {grp.label}
                                                            </SelectLabel>
                                                            {grp.items.map((f) => (
                                                                <SelectItem key={f.id} value={f.id} className="text-xs">
                                                                    {f.name}
                                                                </SelectItem>
                                                            ))}
                                                        </SelectGroup>
                                                    ))}
                                                </SelectContent>
                                            </Select>
                                            <p className="text-[11px] text-muted-foreground">
                                                {settings.templateId
                                                    ? (customTemplates.find((t) => t.id === settings.templateId)?.description || "Uses the selected company template structure.")
                                                    : settings.format
                                                        ? FORMAT_OPTIONS.find(f => f.id === settings.format)?.description
                                                        : "Uses your organization's default format or template policy (or IEEE 830 if unset)."}
                                            </p>
                                        </div>

                                        <div className="space-y-2 rounded-lg border border-foreground/10 p-3">
                                            <div className="flex items-start gap-2">
                                                <Checkbox
                                                    id="allow-model-fallback"
                                                    checked={settings.allowModelFallback === true}
                                                    disabled={settings.allowModelFallback !== true && availableFallbackOptions.length === 0}
                                                    onCheckedChange={(checked) => setSettings(prev => ({
                                                        ...prev,
                                                        allowModelFallback: checked === true,
                                                        fallbackModels: checked === true ? (prev.fallbackModels || []) : [],
                                                    }))}
                                                />
                                                <div className="space-y-0.5">
                                                    <Label htmlFor="allow-model-fallback" className="cursor-pointer text-xs">
                                                        Allow automatic model fallback
                                                    </Label>
                                                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                                                        If this model runs out of quota, continue only with the models you approve below.
                                                        This may use those stored provider keys and their billing plans.
                                                    </p>
                                                </div>
                                            </div>

                                            {settings.allowModelFallback === true && fallbackOptions.length > 0 && (
                                                <div className="space-y-1.5 pl-6">
                                                    <p className="text-[11px] font-medium text-muted-foreground">Fallback order</p>
                                                    {fallbackOptions.map((model) => (
                                                        <label
                                                            key={`${model.provider}:${model.value}`}
                                                            htmlFor={`fallback-${model.provider}-${model.value}`}
                                                            className={cn(
                                                                "flex items-center gap-2 text-xs",
                                                                quota[quotaKey(model.provider, model.value)]?.isExhausted
                                                                    ? "cursor-not-allowed text-muted-foreground/50"
                                                                    : "cursor-pointer"
                                                            )}
                                                        >
                                                            <Checkbox
                                                                id={`fallback-${model.provider}-${model.value}`}
                                                                checked={isFallbackSelected(model.provider, model.value)}
                                                                disabled={quota[quotaKey(model.provider, model.value)]?.isExhausted}
                                                                onCheckedChange={() => toggleFallbackModel(model.provider, model.value)}
                                                            />
                                                            <span>
                                                                {isFallbackSelected(model.provider, model.value)
                                                                    ? `${eligibleFallbackModels.findIndex((candidate) => (
                                                                        candidate.modelName === model.value
                                                                        && canonicalProvider(candidate.modelProvider) === canonicalProvider(model.provider)
                                                                    )) + 1}. `
                                                                    : ""}
                                                                {model.label}{model.hint ? ` · ${model.hint}` : ""}
                                                                {quota[quotaKey(model.provider, model.value)]?.isExhausted ? " · out of quota" : ""}
                                                            </span>
                                                        </label>
                                                    ))}
                                                    {eligibleFallbackModels.length === 0 && (
                                                        <p className="text-[11px] text-amber-700">
                                                            Choose at least one model before starting.
                                                        </p>
                                                    )}
                                                </div>
                                            )}

                                            {settings.allowModelFallback === true && availableFallbackOptions.length === 0 && (
                                                <p className="pl-6 text-[11px] text-amber-700">
                                                    Turn off fallback to continue with the primary model.
                                                </p>
                                            )}
                                            {settings.allowModelFallback !== true && fallbackOptions.length === 0 && (
                                                <p className="pl-6 text-[11px] text-muted-foreground">
                                                    Add or verify another provider model in Settings to enable fallback.
                                                </p>
                                            )}
                                        </div>

                                        <div className="space-y-1.5">
                                            <Label>Analyst persona</Label>
                                            <div className="grid gap-1">
                                                {PROFILES.map(p => (
                                                    <button
                                                        key={p.value}
                                                        type="button"
                                                        onClick={() => setSettings(prev => ({ ...prev, profile: p.value }))}
                                                        className={cn(
                                                            "text-left text-xs rounded-md px-2.5 py-1.5 border transition-colors",
                                                            settings.profile === p.value
                                                                ? "border-foreground/30 bg-foreground/5 text-foreground"
                                                                : "border-transparent text-muted-foreground hover:bg-foreground/5"
                                                        )}
                                                    >
                                                        {p.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        <div className="space-y-2">
                                            <div className="flex justify-between">
                                                <Label>Depth &amp; verbosity</Label>
                                                <span className="text-xs text-muted-foreground">{settings.depth}/5</span>
                                            </div>
                                            <Slider
                                                value={[settings.depth]}
                                                min={1}
                                                max={5}
                                                step={1}
                                                onValueChange={(v: number[]) => setSettings(prev => ({ ...prev, depth: v[0] }))}
                                            />
                                        </div>

                                        <div className="space-y-2">
                                            <div className="flex justify-between">
                                                <Label>Creative strictness</Label>
                                                <span className="text-xs text-muted-foreground">{settings.strictness}/5</span>
                                            </div>
                                            <Slider
                                                value={[settings.strictness]}
                                                min={1}
                                                max={5}
                                                step={1}
                                                onValueChange={(v: number[]) => setSettings(prev => ({ ...prev, strictness: v[0] }))}
                                            />
                                        </div>
                                    </div>
                                </PopoverContent>
                            </Popover>

                            <input
                                ref={fileInputRef}
                                type="file"
                                accept=".pdf,.docx,.md,.txt,.png,.jpg,.jpeg,.webp"
                                className="hidden"
                                disabled={isIngesting || isAnalyzing}
                                onChange={handleAttachBrief}
                            />
                            <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 rounded-full text-muted-foreground"
                                onClick={() => fileInputRef.current?.click()}
                                disabled={isIngesting || isAnalyzing || !token || attachedArtifacts.length >= 10}
                                aria-label="Attach PDF, DOCX, or architecture image"
                                title={attachedArtifacts.length >= 10 ? "Maximum 10 attachments reached" : "Attach PDF, DOCX, Markdown, or diagram image"}
                            >
                                {isIngesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}
                            </Button>

                            <span className="hidden sm:inline text-[11px] text-muted-foreground/60 font-mono truncate">
                                Enter to send · Shift+Enter for a new line
                            </span>
                        </div>

                        <Button
                            size="icon"
                            className="h-8 w-8 rounded-full bg-foreground hover:bg-foreground/90 text-background shrink-0 disabled:opacity-40"
                            onClick={handleAnalyze}
                            disabled={isAnalyzing || isIngesting || !briefText || (Boolean(token) && (projectLoading || !modelUsable))
                                || (settings.allowModelFallback === true && eligibleFallbackModels.length === 0)}
                            aria-label="Start analysis"
                        >
                            {isAnalyzing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-4 w-4" />}
                        </Button>
                    </div>
                </div>

                <PlanUsageNotice />

                {submitError && (
                    <p role="alert" className="mt-3 rounded-xl border border-destructive/40 px-3 py-2 text-xs text-destructive">
                        {submitError}
                    </p>
                )}

                {keysError && (
                    <div role="alert" className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 px-3 py-2 text-xs">
                        <span>Provider keys could not be loaded.</span>
                        <Button variant="outline" size="sm" onClick={() => {
                            setKeysError(false)
                            setKeysLoaded(false)
                            setKeyLoadAttempt(attempt => attempt + 1)
                        }}>Retry</Button>
                    </div>
                )}
                {hasNoKeys && effectiveOrgId && (
                    <Link
                        href="/settings"
                        className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-xs text-amber-700 hover:bg-amber-500/10 transition-colors"
                    >
                        <KeyRound className="h-3.5 w-3.5 shrink-0" />
                        No usable API key for this organization yet. Ask an org admin to save a shared key in Policies &amp; audit, or add your own key in Settings.
                    </Link>
                )}
                {hasNoKeys && !effectiveOrgId && (
                    <StartWithoutKey
                        onKeySaved={() => {
                            setKeysLoaded(false)
                            setKeyLoadAttempt(attempt => attempt + 1)
                        }}
                    />
                )}

                {/* Starter prompts */}
                <div className="mt-8">
                    <p className="text-center text-[11px] font-mono uppercase tracking-wide text-muted-foreground/60 mb-3">
                        Or start from an example
                    </p>
                    <div className="grid sm:grid-cols-2 gap-2">
                        {EXAMPLES.map((ex) => (
                            <button
                                key={ex}
                                type="button"
                                disabled={isAnalyzing}
                                onClick={() => {
                                    setDescription(ex)
                                    textareaRef.current?.focus()
                                }}
                                className={cn(
                                    "text-left text-sm text-muted-foreground rounded-xl border border-foreground/10 px-3.5 py-3",
                                    "hover:border-foreground/25 hover:text-foreground hover:bg-foreground/[0.02] transition-all"
                                )}
                            >
                                {ex}
                            </button>
                        ))}
                    </div>
                </div>
                </>
                )}
            </div>
        </div>
    )
}

export default function NewAnalysisPage() {
    return (
        <Suspense fallback={
            <div className="flex min-h-[50vh] items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
        }>
            <NewAnalysisContent />
        </Suspense>
    )
}
