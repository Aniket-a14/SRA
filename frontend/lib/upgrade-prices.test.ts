import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { PRICING_TIERS } from "@/content/pricing"

// The upgrade page keeps its own copy of the monthly price. It drifted once (showed $19 and $15
// for Pro after the price became $12 and $10), so tie it to the pricing data the public page uses.
describe("upgrade page prices", () => {
    it("shows the same Pro and Team prices as the pricing page", () => {
        const src = readFileSync(join(process.cwd(), "app", "(shell)", "settings", "upgrade", "page.tsx"), "utf8")
        const pro = PRICING_TIERS.find((t) => t.id === "pro")!
        const team = PRICING_TIERS.find((t) => t.id === "team")!
        expect(src).toContain(`plan === "pro" ? (cycle === "annual" ? ${pro.annualPrice} : ${pro.monthlyPrice})`)
        expect(src).toContain(`(cycle === "annual" ? ${team.annualPrice} : ${team.monthlyPrice})`)
    })
})
