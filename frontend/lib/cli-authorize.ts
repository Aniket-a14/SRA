/**
 * The approval page for `sra auth login --browser`. The command line opens it with what it wants
 * in the query; this reads that safely, says it in plain words, and builds the address the browser
 * goes back to on the person's own computer. Backend: services/auth/cliLoginService.js.
 */

export type CliScope = "read" | "write" | "admin"

export interface CliAuthorizeRequest {
    port: number
    state: string
    challenge: string
    name: string
    scopes: CliScope[]
    days: number
}

export type ParsedRequest =
    | { ok: true; request: CliAuthorizeRequest }
    | { ok: false; reason: string }

const SCOPES: CliScope[] = ["read", "write", "admin"]
const MAX_DAYS = 365

export const SCOPE_WORDS: Record<CliScope, { title: string; detail: string }> = {
    read: { title: "Read", detail: "See your projects, documents and analyses." },
    write: { title: "Write", detail: "Run analyses, edit documents and record traceability links." },
    admin: {
        title: "Admin",
        detail: "Delete projects, send invites, and create or revoke API keys and AI provider keys.",
    },
}

const invalid = (reason: string): ParsedRequest => ({ ok: false, reason })

/** Read and check the query. Anything unexpected makes the whole request invalid; nothing is guessed. */
export function parseAuthorizeRequest(params: URLSearchParams): ParsedRequest {
    const portText = params.get("port") ?? ""
    const port = Number(portText)
    // Unprivileged ports only: the CLI always asks the system for a free one in this range.
    if (!/^\d{4,5}$/.test(portText) || port < 1024 || port > 65535) return invalid("The port is missing or not valid.")

    const state = params.get("state") ?? ""
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(state)) return invalid("The sign-in reference is missing or not valid.")

    const challenge = params.get("challenge") ?? ""
    if (!/^[A-Za-z0-9_-]{43}$/.test(challenge)) return invalid("The sign-in challenge is missing or not valid.")

    const name = (params.get("name") ?? "").trim()
    if (name.length < 1 || name.length > 100) return invalid("The key name is missing or too long.")

    const requested = (params.get("scopes") ?? "read,write").split(",").map((s) => s.trim())
    const scopes = [...new Set(requested)]
    if (scopes.length === 0 || scopes.some((s) => !SCOPES.includes(s as CliScope))) {
        return invalid("The requested access is not one SRA offers.")
    }

    const daysText = params.get("days") ?? "90"
    const days = Number(daysText)
    if (!/^\d{1,3}$/.test(daysText) || days < 1 || days > MAX_DAYS) return invalid("The key lifetime is not valid.")

    return { ok: true, request: { port, state, challenge, name, scopes: scopes as CliScope[], days } }
}

/** Where the browser returns to: the CLI's own listener, on this computer only. */
export function callbackUrl(
    request: Pick<CliAuthorizeRequest, "port" | "state">,
    result: { code: string } | { error: "access_denied" },
): string {
    const url = new URL(`http://127.0.0.1:${request.port}/callback`)
    url.searchParams.set("state", request.state)
    if ("code" in result) url.searchParams.set("code", result.code)
    else url.searchParams.set("error", result.error)
    return url.toString()
}

/** The body for POST /auth/cli/authorize. The state never goes to the server; only the CLI and this page use it. */
export function authorizeBody(request: CliAuthorizeRequest) {
    return {
        challenge: request.challenge,
        name: request.name,
        scopes: request.scopes,
        expiresInDays: request.days,
    }
}

export function expiryDate(days: number, now = new Date()): string {
    const date = new Date(now.getTime() + days * 24 * 60 * 60 * 1000)
    return date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })
}
