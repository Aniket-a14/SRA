import { describe, expect, it } from "vitest"
import { NextRequest } from "next/server"
import { proxy, config } from "@/proxy"

describe("Next.js proxy CSP", () => {
    it("creates a per-request nonce and forwards the same policy", () => {
        const first = proxy(new NextRequest("http://localhost/analysis"))
        const second = proxy(new NextRequest("http://localhost/analysis"))

        const firstPolicy = first.headers.get("Content-Security-Policy") || ""
        const secondPolicy = second.headers.get("Content-Security-Policy") || ""

        expect(firstPolicy).toContain("script-src 'self' 'nonce-")
        expect(firstPolicy).toContain("'strict-dynamic'")
        expect(firstPolicy).toContain("form-action 'self' https://www.overleaf.com")
        expect(first.headers.get("x-middleware-next")).toBe("1")
        expect(first.headers.get("Content-Security-Policy")).toBe(firstPolicy)
        expect(secondPolicy).not.toBe(firstPolicy)
        expect(config.matcher).toHaveLength(1)
    })

    it("derives connect-src from NEXT_PUBLIC_BACKEND_URL instead of a fixed host", () => {
        const prev = process.env.NEXT_PUBLIC_BACKEND_URL
        process.env.NEXT_PUBLIC_BACKEND_URL = "https://custom-api.example.com/api"
        try {
            const res = proxy(new NextRequest("https://app.example.com/analysis"))
            const policy = res.headers.get("Content-Security-Policy") || ""
            expect(policy).toContain("https://custom-api.example.com")
        } finally {
            if (prev === undefined) delete process.env.NEXT_PUBLIC_BACKEND_URL
            else process.env.NEXT_PUBLIC_BACKEND_URL = prev
        }
    })

    it("omits per-request nonces on static public routes so prerendered pages stay cacheable", () => {
        for (const publicPath of ["/docs/getting-started", "/pricing"]) {
            const res = proxy(new NextRequest(`http://localhost${publicPath}`))
            const policy = res.headers.get("Content-Security-Policy") || ""
            expect(policy).not.toContain("'nonce-")
            expect(policy).toContain("script-src 'self' 'unsafe-inline'")
        }
    })
})
