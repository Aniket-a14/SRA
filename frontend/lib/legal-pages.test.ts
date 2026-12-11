import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const read = (page: string) => readFileSync(join(process.cwd(), "app", page, "page.tsx"), "utf8").replace(/\s+/g, " ")

describe("public legal pages", () => {
    it.each(["privacy", "terms"])("%s carries no drafting notes", (page) => {
        expect(read(page)).not.toMatch(/reviewed by a lawyer|before (this page is published|publication)|with counsel|address above/i)
    })

    it("names every AI provider the product offers, and the indexing services", () => {
        const privacy = read("privacy")
        for (const name of ["Google", "OpenAI", "Anthropic", "xAI", "Groq", "Cloudflare"]) {
            expect(privacy).toContain(name)
        }
        expect(privacy).not.toMatch(/ip-api|Gemini embeddings/)
    })

    it("states the session and audit retention the backend actually runs (30 days idle, 90 days max; 90 days, 7 for organizations)", () => {
        const privacy = read("privacy")
        expect(privacy).toContain("a session ends after 30 days without use, at most 90 days after you signed in")
        expect(privacy).not.toContain("after 7 days without use")
        expect(privacy).toContain("90 days for your own activity")
        expect(privacy).toContain("If an organization is deleted, its records are kept 90 days")
        expect(privacy).toContain("inside an organization (who joined, invited email addresses, roles, settings, access) is kept 7 years")
    })

    it("tells buyers the online seat ceilings and that each person gets one trial at a time", () => {
        const terms = read("terms")
        expect(terms).toContain("up to 50 extra seats")
        expect(terms).toContain("up to 10,000 people")
        expect(terms).toContain("one organization on a free trial at a time")
        expect(terms).not.toMatch(/activate a plan for the first or delete/)
        expect(terms).toContain("The free trial comes with the first organization you")
    })

    it("documents Dodo Payments as payment processor and Merchant of Record", () => {
        const terms = read("terms")
        expect(terms).toContain("Dodo Payments")
        expect(terms).toContain("Merchant of Record")
        expect(terms).toContain("Settings &gt; Manage billing")

        const privacy = read("privacy")
        expect(privacy).toContain("Dodo Payments processes payment details; SRA never sees or stores card numbers.")
    })

    it("states the refund, seat, trial and setup-fee terms the product enforces", () => {
        const terms = read("terms")
        expect(terms).toContain("within 14 days of your first payment")
        expect(terms).toContain("The seat limit applies to every organization, including a trial")
        expect(terms).toContain("10 people, plus 30 viewers (read-only Auditors) who do not use a seat")
        expect(terms).toContain("free for 7 days")
        expect(terms).toContain("refundable until our team starts work on the server")
        expect(terms).toContain("governed by the laws of India")
        expect(terms).toContain("A full refund ends the paid plan it covered; a partial refund does not.")
        expect(terms).not.toMatch(/pause paid features/)
    })

    it("numbers the terms sections in order with no gaps", () => {
        const raw = readFileSync(join(process.cwd(), "app", "terms", "page.tsx"), "utf8")
        const numbers = [...raw.matchAll(/<h2>(\d+)\. /g)].map((m) => Number(m[1]))
        expect(numbers.length).toBeGreaterThan(10)
        expect(numbers).toEqual(numbers.map((_, i) => i + 1))
    })

    it("names the operator and covers billing data and billing record retention", () => {
        const privacy = read("privacy")
        expect(privacy).toContain("operated by Aniket Saha, India")
        expect(privacy).toContain("Billing details")
        expect(privacy).toContain("Billing records")
        expect(privacy).toContain("7 years")
    })

    it("discloses the shared knowledge pool and its limits", () => {
        const terms = read("terms")
        const privacy = read("privacy")
        expect(terms).toContain("Shared knowledge (Personal and Pro)")
        expect(terms).toContain("Team and Organization documents are never shared")
        expect(terms).toContain("On the free plan this is always on; on Pro you can turn it off")
        expect(terms).toContain("never listed, searched, shown or attributed")
        expect(privacy).toContain("Shared knowledge.")
        expect(privacy).toContain("sent to that other person")
        expect(privacy).toContain("Documents in a team or organization are never")
        // The old blanket promise would now be untrue.
        expect(terms).not.toContain("indexed for reuse only among the people who have access to them")
    })

    it("lists Resend as the email processor, now that production email is configured", () => {
        expect(read("privacy")).toContain("Resend (email)")
    })
})
