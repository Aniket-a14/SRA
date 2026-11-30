export const CANONICAL_PROVIDERS = Object.freeze(['GEMINI', 'OPENAI', 'CLAUDE', 'GROK', 'GROQ']);

export const PROVIDER_ALIASES = Object.freeze({
    gemini: 'GEMINI',
    google: 'GEMINI',
    openai: 'OPENAI',
    claude: 'CLAUDE',
    anthropic: 'CLAUDE',
    grok: 'GROK',
    xai: 'GROK',
    groq: 'GROQ'
});

export function normalizeProvider(provider) {
    if (!provider) return 'GEMINI';
    const key = String(provider).toLowerCase();
    return PROVIDER_ALIASES[key] || 'GEMINI';
}
