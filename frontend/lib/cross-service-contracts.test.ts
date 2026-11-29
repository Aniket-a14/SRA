import { describe, it, expect, vi } from "vitest"
import { readSSEStream } from "./sse"
import { extractErrorMessage } from "./api-response"
import { resolveDefaultProviderSettings } from "./default-provider"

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
})
