import { describe, it, expect, vi } from "vitest"
import { readSSEStream } from "./sse"
import { extractErrorMessage } from "./api-response"
import { resolveDefaultProviderSettings } from "./default-provider"
import { fetchProjects, createProject } from "./projects-api"

describe("Frontend cross-service contracts", () => {
    it("readSSEStream propagates application errors thrown by onEvent instead of swallowing them", async () => {
        const encoder = new TextEncoder()
        const stream = new ReadableStream({
            start(controller) {
                controller.enqueue(encoder.encode('data: {"type":"error","message":"Provider quota exceeded"}\n\n'))
                controller.close()
            }
        })
        const response = new Response(stream)

        await expect(readSSEStream(response, (event) => {
            const e = event as { type?: string; message?: string }
            if (e.type === "error") throw new Error(e.message || "Stream error")
        })).rejects.toThrow("Provider quota exceeded")
    })

    it("extractErrorMessage formats Zod details issues before falling back to generic text", () => {
        const msg = extractErrorMessage({
            error: "Validation Error",
            details: [{ path: ["body", "password"], message: "Password must be at least 8 characters" }]
        }, "Signup failed")
        expect(msg).toBe("body.password: Password must be at least 8 characters")
    })

    it("resolveDefaultProviderSettings resolves active non-Gemini BYOK provider/model", async () => {
        const prev = process.env.NEXT_PUBLIC_BACKEND_URL
        process.env.NEXT_PUBLIC_BACKEND_URL = "https://api.example.com"
        try {
            const authFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({
                data: [{
                    provider: "GROQ",
                    isActive: true,
                    availableModels: [{ id: "openai/gpt-oss-120b", label: "OSS 120B" }]
                }]
            }), { status: 200 }))

            const resolved = await resolveDefaultProviderSettings(authFetch)
            expect(resolved).toEqual({
                modelProvider: "GROQ",
                modelName: "openai/gpt-oss-120b"
            })
        } finally {
            if (prev === undefined) delete process.env.NEXT_PUBLIC_BACKEND_URL
            else process.env.NEXT_PUBLIC_BACKEND_URL = prev
        }
    })

    it("projects-api delegates calls through custom authFetch with credentials included", async () => {
        const authFetch = vi.fn()
            .mockResolvedValueOnce(new Response(JSON.stringify({ data: [{ id: "p1", name: "Core" }] }), { status: 200 }))
            .mockResolvedValueOnce(new Response(JSON.stringify({ data: { id: "p2", name: "Created" } }), { status: 201 }))

        const list = await fetchProjects("tok-1", authFetch)
        expect(list).toHaveLength(1)
        expect(authFetch).toHaveBeenNthCalledWith(1, expect.stringContaining("/projects"), expect.objectContaining({
            credentials: "include",
        }))

        const created = await createProject("tok-1", { name: "Created" }, authFetch)
        expect(created.id).toBe("p2")
        expect(authFetch).toHaveBeenNthCalledWith(2, expect.stringContaining("/projects"), expect.objectContaining({
            method: "POST",
            credentials: "include",
        }))
    })
})
