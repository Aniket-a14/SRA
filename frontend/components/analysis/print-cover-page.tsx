"use client"

import React from "react"
import type { AnalysisResult } from "@/types/analysis"
import { resolveFormatId, resolveFormatSpec, type FormatSpec } from "@/lib/formats"

interface PrintCoverPageProps {
    analysis: AnalysisResult
    title?: string
    version?: number | string
    organizationName?: string | null
    confidentialityLabel?: string | null
    suiteName?: string | null
}

export function PrintCoverPage({
    analysis,
    title,
    version,
    organizationName,
    confidentialityLabel,
    suiteName,
}: PrintCoverPageProps) {
    const anyData = analysis as unknown as Record<string, unknown>
    const resolvedId = resolveFormatId(analysis)
    const spec = resolveFormatSpec({ formatId: resolvedId, formatSpecSnapshot: anyData.formatSpecSnapshot as FormatSpec | undefined })
    const displayTitle = (title || analysis.projectTitle || "System Requirements Specification").trim()
    const purpose =
        (typeof analysis.introduction?.purpose === "string" ? analysis.introduction.purpose : "") ||
        (typeof (anyData.overview as Record<string, unknown>)?.vision === "string" ? String((anyData.overview as Record<string, unknown>).vision) : "") ||
        (typeof (anyData.purpose as Record<string, unknown>)?.businessProblem === "string" ? String((anyData.purpose as Record<string, unknown>).businessProblem) : "") ||
        (typeof (anyData.workbookControl as Record<string, unknown>)?.purpose === "string" ? String((anyData.workbookControl as Record<string, unknown>).purpose) : "") ||
        (typeof (anyData.purposeAndScope as Record<string, unknown>)?.purpose === "string" ? String((anyData.purposeAndScope as Record<string, unknown>).purpose) : "") ||
        (typeof (anyData.architectureOverview as Record<string, unknown>)?.purpose === "string" ? String((anyData.architectureOverview as Record<string, unknown>).purpose) : "") ||
        (typeof (anyData.systemContext as Record<string, unknown>)?.purpose === "string" ? String((anyData.systemContext as Record<string, unknown>).purpose) : "") ||
        (typeof anyData.summary === "string" ? anyData.summary : "") ||
        ""

    const versionLabel = version ? `v${version}` : "Baseline"
    const eyebrow = [
        spec.category ? `${spec.category.toUpperCase()} SPECIFICATION` : "ENGINEERING SPECIFICATION",
        spec.name.toUpperCase(),
        confidentialityLabel ? confidentialityLabel.toUpperCase() : null,
    ].filter(Boolean).join("  /  ")

    return (
        <div className="hidden print:flex flex-col justify-between min-h-[960px] p-10 border-b border-[#dcd7cc] mb-8 break-after-page bg-white text-[#141311]">
            <div className="flex items-center justify-between border-b border-[#dcd7cc] pb-4">
                <span className="text-[11px] font-mono tracking-widest uppercase text-[#6a655d]">
                    {eyebrow}
                </span>
                <span className="text-xs font-mono text-[#6a655d]">
                    {versionLabel}
                </span>
            </div>

            <div className="my-auto space-y-6">
                <div className="space-y-2">
                    <div className="text-xs uppercase tracking-widest font-mono text-[#6a655d]">
                        {spec.coverSubtitle}
                    </div>
                    <h1 className="text-4xl font-display font-normal tracking-tight text-[#141311] leading-tight">
                        {displayTitle}
                    </h1>
                </div>

                <div className="h-[1px] w-24 bg-[#2a2723]" />

                {purpose && (
                    <div className="border-l-2 border-[#2a2723] pl-4 py-1 space-y-1.5">
                        <h4 className="text-[11px] font-mono uppercase tracking-wider text-[#6a655d]">
                            Scope &amp; Overview
                        </h4>
                        <p className="text-xs leading-relaxed text-[#2a2723]">
                            {purpose}
                        </p>
                    </div>
                )}

                <div className="grid grid-cols-2 gap-4 pt-5 border-t border-[#dcd7cc] text-xs">
                    <div>
                        <span className="font-mono text-[10px] uppercase text-[#6a655d] block">Specification Standard</span>
                        <span className="font-medium text-[#141311]">{spec.name} ({spec.id.toUpperCase()})</span>
                    </div>
                    <div>
                        <span className="font-mono text-[10px] uppercase text-[#6a655d] block">Issue Date</span>
                        <span className="font-medium text-[#141311]">{new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}</span>
                    </div>
                    {organizationName && (
                        <div>
                            <span className="font-mono text-[10px] uppercase text-[#6a655d] block">Organization</span>
                            <span className="font-medium text-[#141311]">{organizationName}</span>
                        </div>
                    )}
                    {suiteName && (
                        <div>
                            <span className="font-mono text-[10px] uppercase text-[#6a655d] block">Connected Suite</span>
                            <span className="font-medium text-[#141311]">{suiteName}</span>
                        </div>
                    )}
                </div>
            </div>

            <div className="flex items-center justify-between border-t border-[#dcd7cc] pt-4 text-[10px] font-mono text-[#6a655d]">
                <span>{confidentialityLabel || spec.coverSubtitle}</span>
                <span>{versionLabel}</span>
            </div>
        </div>
    )
}
