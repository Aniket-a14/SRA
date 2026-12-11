import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { NextRequest } from "next/server"
import { proxy } from "@/proxy"

/**
 * proxy.ts puts a per-request nonce in the Content-Security-Policy of every route except a short
 * list of static public pages. A page that prerenders statically but is not on that list gets a
 * nonce its HTML does not carry, so the browser blocks all of its scripts: the server HTML shows,
 * nothing hydrates, and an interactive page is blank or dead. /developers and /cli/authorize both
 * shipped that way. This reads the app directory and fails for any page that would.
 */
const APP = path.resolve(__dirname, "../app")
const DYNAMIC = /\b(?:await\s+)?(?:headers|cookies|connection)\(\)|force-dynamic/

const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name)
        return entry.isDirectory() ? walk(full) : [full]
    })

const routeOf = (file: string) => {
    const segments = path.relative(APP, path.dirname(file)).split(path.sep)
        .filter((s) => s && !(s.startsWith("(") && s.endsWith(")")))
        .map((s) => (s.startsWith("[") ? "sample" : s))
    return `/${segments.join("/")}`
}

/** Files from the root layout down to the page that Next renders together for this page. */
const chainOf = (file: string) => {
    const dirs: string[] = []
    let dir = path.dirname(file)
    while (dir.startsWith(APP)) {
        dirs.unshift(dir)
        dir = path.dirname(dir)
    }
    return [
        ...dirs.map((d) => path.join(d, "layout.tsx")).filter((f) => fs.existsSync(f)),
        file,
    ]
}

const pages = walk(APP).filter((f) => path.basename(f) === "page.tsx")

describe("pages and the CSP nonce", () => {
    it("finds the pages it is meant to check", () => {
        expect(pages.length).toBeGreaterThan(40)
    })

    it.each(pages.map((file) => [routeOf(file), file]))("%s either skips the nonce or renders per request", (route, file) => {
        const policy = proxy(new NextRequest(`https://app.example.com${route}`)).headers.get("Content-Security-Policy") || ""
        const needsNonce = policy.includes("'nonce-")
        if (!needsNonce) return

        const rendersPerRequest = chainOf(file).some((f) => DYNAMIC.test(fs.readFileSync(f, "utf8")))
        expect(
            rendersPerRequest,
            `${route} gets a CSP nonce but nothing in its layout chain reads headers(): it would prerender without the nonce and the browser would block its scripts. ` +
                "Add it to isStaticPublicPath in proxy.ts if it is a static public page, otherwise add `await headers()` to a layout (see app/auth/layout.tsx).",
        ).toBe(true)
    })

    it("keeps the pages that were broken in production covered", () => {
        const noNonce = (route: string) =>
            !(proxy(new NextRequest(`https://app.example.com${route}`)).headers.get("Content-Security-Policy") || "").includes("'nonce-")
        expect(noNonce("/developers")).toBe(true)
        expect(noNonce("/cli/authorize")).toBe(false)
        expect(DYNAMIC.test(fs.readFileSync(path.join(APP, "cli/layout.tsx"), "utf8"))).toBe(true)
    })
})
