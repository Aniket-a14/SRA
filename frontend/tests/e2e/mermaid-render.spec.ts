import { test, expect } from "@playwright/test"
import path from "node:path"
import { MERMAID_BASE_CONFIG } from "../../lib/mermaid-config"

/**
 * Real-browser check of the shipped mermaid build with the app's shared config:
 * - every diagram kind the pipeline generates renders cleanly on mermaid 12.4 with the pinned
 *   dagre layout and classic look (a jsdom unit test cannot lay out SVG);
 * - UTF-8 characters inside node labels survive without mangling;
 * - `securityLevel: "strict"` neutralises HTML and click callbacks in LLM-written diagram source.
 */
const MERMAID_BUNDLE = path.resolve(__dirname, "../../node_modules/mermaid/dist/mermaid.min.js")

const DIAGRAMS: Record<string, string> = {
    flowchart: 'flowchart TD\n  A["Submit Request — Latency ≤ 50ms"] --> B{"Valid?"}\n  B -- yes --> C["Queue Analysis"]\n  B -- no --> D["Show Errors"]',
    sequence: "sequenceDiagram\n  participant U as User\n  participant S as SRA\n  U->>S: Upload vision\n  S-->>U: SRS draft",
    er: 'erDiagram\n  USER ||--o{ PROJECT : "owns"\n  PROJECT ||--|{ ANALYSIS : "contains"',
    class: "classDiagram\n  class Analysis {\n    +String id\n    +status()\n  }\n  Project <|-- Analysis",
    state: "stateDiagram-v2\n  [*] --> PENDING\n  PENDING --> IN_PROGRESS\n  IN_PROGRESS --> COMPLETED\n  COMPLETED --> [*]",
    journey: "journey\n  title Specification Authoring\n  section Intake\n    Submit brief: 5: User\n    Validate gate: 4: User",
    gantt: "gantt\n  dateFormat YYYY-MM-DD\n  title Release Roadmap\n  section Backend\n    Deploy worker :done, a1, 2026-12-01, 2d",
    mindmap: "mindmap\n  root((SRA))\n    Formats\n      IEEE 830\n      Volere\n    RAG",
    timeline: "timeline\n  title Pipeline Phases\n  Phase 1 : Validation\n  Phase 2 : Generation\n  Phase 3 : Reflection",
    quadrantChart: "quadrantChart\n  title Quality vs Speed\n  x-axis Fast --> Thorough\n  y-axis Low --> High\n  Volere: [0.8, 0.85]",
    requirementDiagram: "requirementDiagram\n  requirement req_auth {\n    id: 1\n    text: Verify JWT signature\n    risk: medium\n    verifymethod: test\n  }",
}

const HOSTILE = [
    "flowchart TD",
    '  A["<img src=x onerror=window.__pwned=\'label\'>"] --> B',
    "  click B call window.__pwnedByClick()",
].join("\n")

test.describe("mermaid 12.4 with MERMAID_BASE_CONFIG", () => {
    test.beforeEach(async ({ page }) => {
        await page.setContent("<!doctype html><html><body><div id=out></div></body></html>")
        await page.addScriptTag({ path: MERMAID_BUNDLE })
        await page.evaluate((config) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const w = window as any
            w.__pwnedByClick = () => { w.__pwned = "click" }
            w.mermaid.initialize({ ...config, theme: "base" })
        }, MERMAID_BASE_CONFIG)
    })

    for (const [kind, code] of Object.entries(DIAGRAMS)) {
        test(`renders a ${kind} diagram`, async ({ page }) => {
            const result = await page.evaluate(async ({ code, kind }) => {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                const m = (window as any).mermaid
                if (typeof m.parse === "function") await m.parse(code)
                const { svg } = await m.render(`d-${kind}`, code)
                document.getElementById("out")!.innerHTML = svg
                const el = document.querySelector("#out svg") as SVGSVGElement
                const box = el.getBBox()
                return {
                    svg: svg.length,
                    width: box.width,
                    height: box.height,
                    error: svg.includes("Syntax error"),
                    text: document.getElementById("out")!.textContent || "",
                }
            }, { code, kind })
            expect(result.error).toBe(false)
            expect(result.svg).toBeGreaterThan(400)
            expect(result.width).toBeGreaterThan(10)
            expect(result.height).toBeGreaterThan(10)
            if (kind === "flowchart") {
                expect(result.text).toContain("≤ 50ms")
            }
        })
    }

    test("strict mode neutralises HTML labels and click callbacks", async ({ page }) => {
        const outcome = await page.evaluate(async (code) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const w = window as any
            const { svg, bindFunctions } = await w.mermaid.render("hostile", code)
            const out = document.getElementById("out")!
            out.innerHTML = svg
            bindFunctions?.(out)
            out.querySelectorAll("g.node, .node, a").forEach((n) => (n as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true })))
            await new Promise((r) => setTimeout(r, 300))
            return {
                pwned: w.__pwned ?? null,
                liveImg: !!out.querySelector("img[onerror]"),
                rendered: svg.includes("<svg"),
            }
        }, HOSTILE)
        expect(outcome.rendered).toBe(true)
        expect(outcome.liveImg).toBe(false)
        expect(outcome.pwned).toBeNull()
    })
})
