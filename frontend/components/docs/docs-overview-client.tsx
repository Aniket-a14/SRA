"use client"

import * as React from "react"
import Link from "next/link"
import {
    Sparkles,
    Cpu,
    FileText,
    Terminal,
    Code,
    ShieldCheck,
    Server,
    BookOpen,
    ArrowRight,
    Lock,
    GitBranch,
    ListFilter,
    Share2,
    Check,
    ArrowUp
} from "lucide-react"
import { DOCS_CATEGORIES } from "@/lib/docs-data"
import { DocsCodeBlock } from "@/components/docs/docs-code-block"
import { Button } from "@/components/ui/button"
import { toast } from "sonner"
import dynamic from "next/dynamic"

const MermaidRenderer = dynamic(() => import("@/components/mermaid-renderer").then(m => m.MermaidRenderer), {
    loading: () => <div className="h-[280px] w-full bg-muted/5 animate-pulse" />,
    ssr: false
})

const ICON_MAP: Record<string, React.ElementType> = {
    Sparkles,
    Cpu,
    FileText,
    Terminal,
    Code,
    ShieldCheck,
    Server,
    BookOpen
}

const HOW_IT_WORKS_CHART = `graph LR
    Notes[Your notes] --> Draft[Structured draft]
    Draft --> Check[Quality check]
    Check --> Review[Your team reviews]
    Review --> Approve[Approved version]
    Approve --> Export[PDF, Word and more]`

export function DocsOverviewClient() {
    const [copied, setCopied] = React.useState(false)

    const copyPageLink = async () => {
        try {
            await navigator.clipboard.writeText(window.location.href)
            setCopied(true)
            toast.success("Page link copied to clipboard")
            setTimeout(() => setCopied(false), 2000)
        } catch {
            toast.error("Failed to copy link")
        }
    }

    return (
        <div className="flex min-h-full">
            {/* Center Content Column */}
            <div className="flex-1 min-w-0 max-w-4xl px-6 sm:px-10 py-10 sm:py-14 space-y-16">
                {/* Hero Section */}
                <div className="space-y-4 border-b border-foreground/10 pb-10">
                    <div className="inline-flex items-center gap-3 text-xs font-mono text-muted-foreground">
                        <span className="w-6 h-px bg-foreground/30" />
                        <span>Documentation</span>
                    </div>
                    <h1 className="text-4xl sm:text-5xl font-display leading-[1.05] tracking-tight text-foreground">
                        Smart Requirements Analyzer
                    </h1>
                    <p className="text-sm sm:text-base text-muted-foreground leading-relaxed max-w-2xl font-sans">
                        How to turn your notes into a requirements document, work on it with your team and share it. Developers will also find the command line and API guides here.
                    </p>
                </div>

                {/* Architecture Blueprint Card */}
                <div id="blueprint" className="border border-foreground/10 bg-background p-6 sm:p-8 space-y-6 scroll-mt-20">
                    <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 border-b border-foreground/10 pb-4">
                        <div>
                            <span className="inline-flex items-center gap-3 text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground/70">
                                <span className="w-6 h-px bg-foreground/30" />
                                Overview
                            </span>
                            <h2 className="text-2xl font-display font-medium mt-1">From notes to an approved document</h2>
                        </div>
                    </div>

                    <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                        Describe what you want to build. SRA drafts it in a recognised format and checks it, then your team edits and approves it.
                    </p>

                    {/* How it works */}
                    <div className="p-4 border border-foreground/10 bg-muted/5 overflow-hidden">
                        <MermaidRenderer chart={HOW_IT_WORKS_CHART} title="How SRA works" />
                    </div>

                    {/* What you can rely on */}
                    <div className="grid sm:grid-cols-2 gap-4 pt-2">
                        <div className="p-4 border border-foreground/10 bg-muted/5 space-y-1">
                            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                                <GitBranch className="h-4 w-4 text-emerald-600" />
                                <span>Every version is kept</span>
                            </div>
                            <p className="text-[11px] text-muted-foreground leading-normal">
                                A change creates a new version, so you can compare it with earlier ones or go back.
                            </p>
                        </div>

                        <div className="p-4 border border-foreground/10 bg-muted/5 space-y-1">
                            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                                <Lock className="h-4 w-4 text-primary" />
                                <span>Your own AI key</span>
                            </div>
                            <p className="text-[11px] text-muted-foreground leading-normal">
                                Your provider key is stored encrypted and is never shown in full again.
                            </p>
                        </div>
                    </div>
                </div>

                {/* Chapters */}
                <div id="chapters" className="space-y-6 scroll-mt-20">
                    <div className="border-b border-foreground/10 pb-4">
                        <span className="inline-flex items-center gap-3 text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground/70">
                            <span className="w-6 h-px bg-foreground/30" />
                            Contents
                        </span>
                        <h2 className="text-2xl font-display font-medium mt-1">Chapters</h2>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-4">
                        {DOCS_CATEGORIES.map((cat, idx) => {
                            const Icon = ICON_MAP[cat.icon] || FileText

                            return (
                                <Link
                                    key={cat.id}
                                    href={`/docs/${cat.slug}`}
                                    className="group p-5 border border-foreground/10 bg-background hover:bg-muted/10 transition-all flex flex-col justify-between"
                                >
                                    <div className="space-y-3">
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                                <span className="font-mono text-[10px] text-muted-foreground/50">
                                                    0{idx + 1}
                                                </span>
                                                <div className="p-1.5 border border-foreground/10 bg-foreground/5 text-foreground group-hover:bg-foreground group-hover:text-background transition-colors">
                                                    <Icon className="h-4 w-4" />
                                                </div>
                                            </div>
                                            {cat.badge && (
                                                <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 border border-foreground/10 text-muted-foreground">
                                                    {cat.badge}
                                                </span>
                                            )}
                                        </div>
                                        <div>
                                            <h3 className="font-display font-semibold text-base text-foreground group-hover:text-primary transition-colors">
                                                {cat.title}
                                            </h3>
                                            <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed line-clamp-2 font-sans">
                                                {cat.description}
                                            </p>
                                        </div>
                                    </div>

                                    <div className="flex items-center gap-1.5 text-xs font-medium text-foreground/80 mt-4 pt-3 border-t border-foreground/5">
                                        <span>Read {cat.sections.length} topics</span>
                                        <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform" />
                                    </div>
                                </Link>
                            )
                        })}
                    </div>
                </div>

                {/* Quickstart Execution */}
                <div id="quickstart" className="border border-foreground/10 bg-background p-6 sm:p-8 space-y-4 scroll-mt-20">
                    <div className="space-y-1 border-b border-foreground/10 pb-3">
                        <span className="inline-flex items-center gap-3 text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground/70">
                            <span className="w-6 h-px bg-foreground/30" />
                            For developers
                        </span>
                        <h3 className="text-lg font-display font-semibold">Use it from your terminal</h3>
                        <p className="text-xs text-muted-foreground">
                            Install the command line tool, sign in and start an analysis:
                        </p>
                    </div>

                    <DocsCodeBlock
                        tabs={[
                            {
                                label: "npm",
                                language: "bash",
                                code: `# Install CLI globally\nnpm install -g @sra-srs/sra-cli\n\n# Sign in\nsra auth login\n\n# Analyze a requirements file and follow it live\nsra analyze requirements.md --format ieee830\n\n# Check the result against your code\nsra check --suggest`
                            },
                            {
                                label: "pnpm",
                                language: "bash",
                                code: `pnpm add -g @sra-srs/sra-cli\nsra auth login\nsra analyze requirements.md --format volere\nsra check --suggest`
                            }
                        ]}
                    />
                </div>
            </div>

            {/* Right-Hand Structure Sidebar for Overview */}
            <div className="hidden lg:block w-72 shrink-0 border-l border-foreground/10">
                <div className="sticky top-13 max-h-[calc(100vh-3.25rem)] overflow-hidden">
                    <aside className="flex flex-col h-full bg-background/50 p-5 space-y-6 text-xs select-none">
                        {/* Page Structure */}
                        <div className="space-y-3 flex-1 overflow-y-auto pr-1">
                            <div className="flex items-center justify-between">
                                <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-muted-foreground/70 font-semibold flex items-center gap-1.5">
                                    <ListFilter className="h-3.5 w-3.5 text-primary" />
                                    On this page
                                </p>
                            </div>

                            <nav className="space-y-1 border-l border-foreground/10 pl-2 ml-1">
                                <a
                                    href="#blueprint"
                                    className="block py-1 px-1.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/10 transition-colors font-medium"
                                >
                                    01. Overview
                                </a>
                                <a
                                    href="#chapters"
                                    className="block py-1 px-1.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/10 transition-colors font-medium"
                                >
                                    02. Chapters
                                </a>
                                <div className="ml-3 pl-2 border-l border-foreground/10 space-y-0.5 my-0.5">
                                    {DOCS_CATEGORIES.map((cat, cIdx) => (
                                        <Link
                                            key={cat.id}
                                            href={`/docs/${cat.slug}`}
                                            className="block py-0.5 px-1 text-[11px] text-muted-foreground/70 hover:text-foreground truncate font-sans"
                                        >
                                            {cIdx + 1}. {cat.shortTitle || cat.title}
                                        </Link>
                                    ))}
                                </div>
                                <a
                                    href="#quickstart"
                                    className="block py-1 px-1.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/10 transition-colors font-medium"
                                >
                                    03. For developers
                                </a>
                            </nav>
                        </div>

                        {/* Quick Actions */}
                        <div className="space-y-1.5 pt-2 border-t border-foreground/10">
                            <Button
                                variant="outline"
                                size="sm"
                                className="w-full justify-start gap-2 h-7 text-xs border-foreground/10 text-muted-foreground hover:text-foreground"
                                onClick={copyPageLink}
                            >
                                {copied ? (
                                    <>
                                        <Check className="h-3 w-3 text-emerald-600" />
                                        <span>Link Copied</span>
                                    </>
                                ) : (
                                    <>
                                        <Share2 className="h-3 w-3" />
                                        <span>Share Overview Link</span>
                                    </>
                                )}
                            </Button>

                            <Button
                                variant="ghost"
                                size="sm"
                                className="w-full justify-start gap-2 h-7 text-xs text-muted-foreground hover:text-foreground"
                                onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
                            >
                                <ArrowUp className="h-3 w-3" />
                                <span>Back to Top</span>
                            </Button>
                        </div>
                    </aside>
                </div>
            </div>
        </div>
    )
}
