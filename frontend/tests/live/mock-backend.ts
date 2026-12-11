import type { Page, Route } from "@playwright/test"

/**
 * Answers every API call the app makes, in the browser, so a check against a deployed site never
 * reaches the real backend. The app's backend is on another origin and its URL is baked into the
 * build, so the rule is by request type, not by host: any fetch or XHR is mocked, whatever it
 * targets. Anything not listed gets a 404, which the app treats like a missing endpoint.
 */
export const MOCK_USER = { id: "usr_live_check", email: "live-check@example.com", name: "Live Check" }

export interface MockState {
    keys: unknown[]
    quota: unknown[]
    puts: Array<{ provider: string; apiKey: string }>
    /** Every API call that was answered, as "METHOD /path", so a spec can assert nothing unexpected was sent. */
    calls: string[]
}

export function modelKey(provider: string, models: Array<{ id: string; label: string }>) {
    return { id: `k-${provider}`, provider, maskedKey: "••••1234", isActive: true, availableModels: models }
}

export function quotaRow(modelName: string, over: Record<string, unknown> = {}) {
    return {
        provider: "GEMINI", modelName, source: "PROVIDER", requestLimit: 20, requestsRemaining: 20,
        tokensRemaining: null, requestsUsed: 0, isExhausted: false, resetsAt: null, lastErrorText: null, ...over,
    }
}

export async function mockBackend(page: Page, initial: Partial<Pick<MockState, "keys" | "quota">> = {}): Promise<MockState> {
    const state: MockState = { keys: initial.keys ?? [], quota: initial.quota ?? [], puts: [], calls: [] }

    await page.route("**/*", async (route: Route) => {
        const req = route.request()
        const type = req.resourceType()
        // Event streams and beacons are API traffic too, and cannot be answered with a JSON body. Refuse
        // them rather than let them through to the real backend.
        if (type === "eventsource" || type === "ping") {
            state.calls.push(`BLOCKED ${type} ${new URL(req.url()).pathname}`)
            return route.abort()
        }
        if (type !== "fetch" && type !== "xhr") return route.fallback()

        const url = new URL(req.url())
        // The app's own Next.js data requests are not API calls.
        if (url.pathname.startsWith("/_next/") || url.searchParams.has("_rsc")) return route.fallback()

        const method = req.method()
        const path = url.pathname.replace(/^\/api(\/v1)?/, "")
        const cors = {
            "access-control-allow-origin": req.headers()["origin"] ?? "*",
            "access-control-allow-credentials": "true",
            "access-control-allow-headers": "*",
            "access-control-allow-methods": "*",
        }
        const send = (body: unknown, status = 200) =>
            route.fulfill({ status, contentType: "application/json", headers: cors, body: JSON.stringify(body) })

        if (method === "OPTIONS") return route.fulfill({ status: 204, headers: cors })
        state.calls.push(`${method} ${path}`)

        // Sign-in goes through the site's own proxy.
        if (path === "/auth/login") return send({ user: MOCK_USER, token: "live-check-token" })
        if (path === "/auth/refresh") return send({ message: "No active session" }, 401)
        if (path === "/auth/logout") return send({ message: "Logged out" })
        if (path === "/auth/me") return send({ message: "Not found" }, 404)
        // These two return bare lists, not { data }.
        if (path === "/auth/sessions" || path === "/auth/keys") return send([])

        if (path === "/settings/provider-keys") {
            if (method === "PUT") {
                const body = req.postDataJSON() as { provider: string; apiKey: string }
                state.puts.push(body)
                const saved = modelKey(body.provider, [{ id: "model-new", label: "New model" }])
                state.keys = [...state.keys, saved]
                return send({ success: true, data: saved })
            }
            return send({ success: true, data: state.keys })
        }
        if (path === "/settings/model-quota") return send({ success: true, data: state.quota })
        if (["/teams", "/projects", "/analyze", "/notifications"].includes(path)) return send({ success: true, data: [] })
        return send({ success: false, message: "not mocked" }, 404)
    })
    return state
}
