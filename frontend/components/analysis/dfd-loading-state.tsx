"use client"

import { useEffect, useState } from "react"
import { motion, AnimatePresence } from "framer-motion"
import { cn } from "@/lib/utils"

interface DfdLoadingStateProps {
    maxLevel?: number
    className?: string
}

export function DfdLoadingState({ maxLevel = 2, className }: DfdLoadingStateProps) {
    const [phaseIndex, setPhaseIndex] = useState(0)

    const phases = [
        {
            label: "Scope",
            title: "Reading the specification",
            detail: "Identifying external actors, trust boundaries, and primary inputs.",
        },
        {
            label: "Entities & Stores",
            title: "Mapping data stores",
            detail: "Separating persistent repositories from system processes.",
        },
        {
            label: "Hierarchy",
            title: `Structuring Level 0–${maxLevel} flows`,
            detail: "Balancing context signals across sub-process decompositions.",
        },
        {
            label: "Mermaid Compiler",
            title: "Setting Gane-Sarson diagrams",
            detail: "Formatting deterministic Mermaid flowchart geometry.",
        },
    ]

    useEffect(() => {
        const timer = setInterval(() => {
            setPhaseIndex((prev) => (prev < phases.length - 1 ? prev + 1 : prev))
        }, 2200)
        return () => clearInterval(timer)
    }, [phases.length])

    const current = phases[phaseIndex]

    return (
        <div
            data-testid="dfd-loading-state"
            className={cn(
                "w-full rounded-lg border border-foreground/10 bg-background px-6 py-10 sm:py-12",
                className
            )}
        >
            <div className="mx-auto w-full max-w-xl">
                <div className="flex items-baseline justify-between gap-4">
                    <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                        {current.label}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground/60">
                        {phaseIndex + 1} / {phases.length}
                    </span>
                </div>

                {/* Editorial ink rule */}
                <div className="mt-2.5 h-px w-full overflow-hidden bg-foreground/15">
                    <motion.div
                        className="h-full w-full origin-left bg-foreground"
                        initial={{ scaleX: 0 }}
                        animate={{ scaleX: (phaseIndex + 1) / phases.length }}
                        transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
                    />
                </div>

                <div className="mt-6">
                    <AnimatePresence mode="wait">
                        <motion.h3
                            key={current.title}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -6 }}
                            transition={{ duration: 0.35, ease: "easeOut" }}
                            className="font-display text-xl sm:text-2xl leading-tight tracking-tight text-foreground"
                        >
                            {current.title}
                        </motion.h3>
                    </AnimatePresence>
                </div>

                <div className="mt-2 min-h-[1.25rem]">
                    <AnimatePresence mode="wait">
                        <motion.p
                            key={current.detail}
                            initial={{ opacity: 0, y: 3 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -3 }}
                            transition={{ duration: 0.3 }}
                            className="text-sm text-muted-foreground"
                        >
                            {current.detail}
                        </motion.p>
                    </AnimatePresence>
                </div>

                {/* Architectural sketch lines */}
                <div className="mt-8 space-y-3" aria-hidden="true">
                    {[90, 100, 78, 86, 54].map((width, i) => (
                        <motion.div
                            key={i}
                            className="h-2 bg-foreground/[0.06]"
                            style={{ width: `${width}%` }}
                            animate={{ opacity: [0.45, 0.9, 0.45] }}
                            transition={{
                                duration: 2.1,
                                repeat: Infinity,
                                delay: i * 0.16,
                                ease: "easeInOut",
                            }}
                        />
                    ))}
                </div>
            </div>
        </div>
    )
}
