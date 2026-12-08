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
    let code = String(rawCode || "").replace(/\r\n?/g, "\n").trim()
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

    // Normalize the first logical header line even after multi-line %%{init:...}%% directives
    const rawLines = code.split(/\r?\n/)
    let inDirective = false
    let headerIdx = -1
    for (let i = 0; i < rawLines.length; i++) {
        const t = rawLines[i].trim()
        if (!t) continue
        if (inDirective) {
            if (t.includes("}%%")) inDirective = false
            continue
        }
        if (t.startsWith("%%{") && !t.includes("}%%")) {
            inDirective = true
            continue
        }
        if (t.startsWith("%%")) continue
        headerIdx = i
        if (/^\s*graph(?:\s|;|$)/i.test(rawLines[i])) {
            rawLines[i] = rawLines[i].replace(/^(\s*)graph\b/i, "$1flowchart")
        } else if (/^\s*stateDiagram\s*(?:;|$)/i.test(rawLines[i]) && !/^\s*stateDiagram-v2\b/i.test(rawLines[i])) {
            rawLines[i] = rawLines[i].replace(/^(\s*)stateDiagram\b(?!-v2)/i, "$1stateDiagram-v2")
        }
        break
    }
    code = rawLines.join("\n")

    const firstLine = headerIdx >= 0 ? rawLines[headerIdx].trim() : ""
    if (/^sequenceDiagram\b/i.test(firstLine)) {
        code = code
            .split(/\r?\n/)
            .filter((line) => !/^\s*(?:activate|deactivate)\s+/i.test(line))
            .map((line) =>
                line
                    .replace(/(->>|-->>|->|-->)[+-]/g, "$1")
                    .replace(/^(\s*(?:participant|actor)\s+[A-Za-z0-9_]+\s+as\s+)"([^"]+)"(\s*(?:%%.*)?)$/i, "$1$2$3")
            )
            .join("\n")
            .trim()
    } else if (/^erDiagram\b/i.test(firstLine)) {
        code = code
            .split(/\r?\n/)
            .map((line) => {
                if (!line.includes("--") && !line.includes("..")) {
                    return line
                        .replace(/"[^"]*"|\b(?:NOT\s+NULL|NN)\b/gi, (m) => (m.startsWith("\"") ? m : ""))
                        .replace(/\s*,\s*(?=,|$)/g, "")
                        .replace(/,\s*(".*")$/, " $1")
                        .replace(/\s{2,}/g, " ")
                        .trimEnd()
                }
                return line
            })
            .join("\n")
            .trim()
    } else if (/^requirementDiagram\b/i.test(firstLine)) {
        code = code
            .split(/\r?\n/)
            .map((line) => line.replace(/^(\s*id\s*:\s*)([A-Za-z0-9_.-]*-[A-Za-z0-9_.-]+)(\s*(?:%%.*)?)$/i, "$1\"$2\"$3"))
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
    if (record.analysisModels && typeof record.analysisModels === "object") {
        return record.analysisModels as Record<string, unknown>
    }
    for (const val of Object.values(record)) {
        if (val && typeof val === "object" && !Array.isArray(val)) {
            const nested = (val as Record<string, unknown>).analysisModels
            if (nested && typeof nested === "object") {
                return nested as Record<string, unknown>
            }
        }
    }
    return undefined
}
