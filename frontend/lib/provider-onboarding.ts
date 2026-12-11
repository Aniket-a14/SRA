import type { AiProviderEnum } from "@/lib/models"

/** Every provider SRA can write with, in the order people are shown them. Gemini first: it has a free tier. */
export const PROVIDER_ORDER: AiProviderEnum[] = ["GEMINI", "OPENAI", "CLAUDE", "GROK", "GROQ"]

export const PROVIDER_LABELS: Record<AiProviderEnum, string> = {
    GEMINI: "Gemini",
    OPENAI: "OpenAI",
    CLAUDE: "Claude",
    GROK: "Grok",
    GROQ: "Groq",
}

/** Each company's own page for creating an API key. */
export const PROVIDER_KEY_URLS: Record<AiProviderEnum, { url: string; site: string }> = {
    GEMINI: { url: "https://aistudio.google.com/app/apikey", site: "Google AI Studio" },
    OPENAI: { url: "https://platform.openai.com/api-keys", site: "the OpenAI platform" },
    CLAUDE: { url: "https://console.anthropic.com/settings/keys", site: "the Anthropic Console" },
    GROK: { url: "https://console.x.ai", site: "the xAI Console" },
    GROQ: { url: "https://console.groq.com/keys", site: "GroqCloud" },
}

export const PROVIDER_KEY_PLACEHOLDER: Record<AiProviderEnum, string> = {
    GEMINI: "AIza...",
    OPENAI: "sk-...",
    CLAUDE: "sk-ant-...",
    GROK: "xai-...",
    GROQ: "gsk_...",
}

/** Google's own page for creating a Gemini API key. */
export const GEMINI_KEY_URL = PROVIDER_KEY_URLS.GEMINI.url
