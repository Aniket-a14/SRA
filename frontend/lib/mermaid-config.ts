/**
 * The one mermaid configuration every render path starts from.
 *
 * - `securityLevel: "strict"`: diagram source is LLM output that user input can steer. The two
 *   export paths used `"loose"`, which allows HTML in labels and click callbacks into the page,
 *   and because `mermaid.initialize()` is global, running an export also left the on-screen
 *   renderer on `"loose"` until it remounted. The on-screen renderer has always used `"strict"`
 *   and renders these diagrams fine, so nothing needs `"loose"`.
 * - `layout: "dagre"` and `look: "classic"`: mermaid 12 switched the default layout to ELK and
 *   the default look to `neo`, which re-lays out and recolours every existing flowchart, state,
 *   class and ER diagram. These keep generated SRS diagrams looking as they did.
 *
 * Callers add their own `theme` (and any theme variables) on top.
 */
export const MERMAID_BASE_CONFIG = {
    startOnLoad: false,
    securityLevel: "strict",
    layout: "dagre",
    look: "classic",
} as const

/**
 * Deterministic pre-render sanitization for Mermaid 12.x source:
 * unwraps markdown code fences, normalizes escaped newlines, strips unsafe ASCII control
 * characters while keeping valid Unicode labels intact, normalizes legacy `graph`/`stateDiagram`
 * headers, removes unsafe sequence activations, and cleans invalid `NN`/`NOT NULL` ERD tokens.
 */
export function sanitizeMermaidCode(rawCode: string): string {
    let code = String(rawCode || "").trim()
    if (!code) return ""

    const fenceMatch = code.match(/^```(?:mermaid)?\s*\r?\n([\s\S]*?)\r?\n?```$/i)
    if (fenceMatch) {
        code = fenceMatch[1].trim()
    } else {
        code = code.replace(/^```(?:mermaid)?\s*/i, "").replace(/```\s*$/g, "").trim()
    }

    if (!code.includes("\n") && code.includes("\\n")) {
        code = code.replace(/\\n/g, "\n")
    }

    // Preserve UTF-8 punctuation/characters; strip only non-printable control bytes.
    code = code.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "").trim()
    if (!code) return ""

    if (/^\s*graph(?:\s|;|$)/i.test(code)) {
        code = code.replace(/^(\s*)graph\b/i, "$1flowchart")
    }
    if (/^\s*stateDiagram\s*$/im.test(code) && !/^\s*stateDiagram-v2\b/im.test(code)) {
        code = code.replace(/^(\s*)stateDiagram\b(?!-v2)/im, "$1stateDiagram-v2")
    }

    const firstLine = code.split(/\r?\n/).map((l) => l.trim()).find((l) => l && !l.startsWith("%%")) || ""
    if (/^sequenceDiagram\b/i.test(firstLine)) {
        code = code
            .split(/\r?\n/)
            .filter((line) => !/^\s*(?:activate|deactivate)\s+/i.test(line))
            .map((line) =>
                line
                    .replace(/(->>|-->>|->|-->)[+-]/g, "$1")
                    .replace(/^(\s*participant\s+[A-Za-z0-9_]+\s+as\s+)"([^"]+)"\s*$/i, "$1$2")
            )
            .join("\n")
            .trim()
    } else if (/^erDiagram\b/i.test(firstLine)) {
        code = code
            .split(/\r?\n/)
            .map((line) => {
                if (!line.includes("--") && !line.includes("..")) {
                    return line.replace(/\b(?:NOT\s+NULL|NN)\b/g, "").replace(/\s{2,}/g, " ").trimEnd()
                }
                return line
            })
            .join("\n")
            .trim()
    }

    return code
}

let renderQueue: Promise<unknown> = Promise.resolve()

/**
 * Serialize Mermaid `initialize()` + `parse()` + `render()` calls within a browser tab so
 * concurrent screen renders and export runs cannot overwrite global Mermaid config mid-flight.
 */
export function enqueueMermaidRender<T>(task: () => Promise<T>): Promise<T> {
    const next = renderQueue.then(task, task)
    renderQueue = next.then(() => undefined, () => undefined)
    return next
}

/**
 * Resolve `analysisModels` across both IEEE 830 (`appendices.analysisModels`) and
 * non-legacy format shapes (`diagrams.analysisModels`).
 */
export function resolveAnalysisModels(data: unknown): Record<string, unknown> | undefined {
    if (!data || typeof data !== "object") return undefined
    const record = data as Record<string, unknown>
    const appendices = record.appendices as Record<string, unknown> | undefined
    if (appendices?.analysisModels && typeof appendices.analysisModels === "object") {
        return appendices.analysisModels as Record<string, unknown>
    }
    const diagrams = record.diagrams as Record<string, unknown> | undefined
    if (diagrams?.analysisModels && typeof diagrams.analysisModels === "object") {
        return diagrams.analysisModels as Record<string, unknown>
    }
    return undefined
}
