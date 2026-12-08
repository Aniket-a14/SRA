import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { plural } from "./utils"

import { PAGE_COLUMN, PAGE_CONTAINER } from "./page-style"

const root = join(__dirname, "..")
const read = (file: string) => readFileSync(join(root, file), "utf8")

/** Every page inside the app starts its title at the same place, in the same face. */
const PAGES = [
    "app/(shell)/analysis/page.tsx",
    "app/(shell)/projects/page.tsx",
    "app/(shell)/projects/[id]/page.tsx",
    "app/(shell)/settings/page.tsx",
    "app/(shell)/teams/page.tsx",
    "app/(shell)/teams/[id]/page.tsx",
    "components/org/org-portal-shell.tsx",
]

describe("page layout", () => {
    it("spans full available width without narrow max-w caps", () => {
        expect(PAGE_CONTAINER).toContain("w-full")
        expect(PAGE_CONTAINER).not.toMatch(/\bmax-w-/)
        expect(PAGE_COLUMN).toContain("w-full")
        expect(PAGE_COLUMN).not.toMatch(/\bmax-w-/)
    })

    it.each(PAGES)("%s uses the shared container and title", (file) => {
        const source = read(file)
        expect(source).toContain("PAGE_CONTAINER")
        expect(source).toContain("PAGE_TITLE")
        // Only the "unavailable" error states keep a small heading of their own.
        expect(source).not.toMatch(/<h1 className="text-(?!xl)/)
    })

    it("lets sidebar rows truncate inside a scroll area", () => {
        // Radix wraps scroll content in a display:table box, which grows to fit long names.
        expect(read("components/ui/scroll-area.tsx")).toContain("[&>div]:!block")
    })
})

describe("plural", () => {
    it("agrees with the count, including irregular nouns", () => {
        expect(plural(1, "member")).toBe("1 member")
        expect(plural(0, "project")).toBe("0 projects")
        expect(plural(undefined, "project")).toBe("0 projects")
        expect(plural(1, "analysis", "analyses")).toBe("1 analysis")
        expect(plural(2, "analysis", "analyses")).toBe("2 analyses")
    })
})
