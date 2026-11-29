/**
 * Canonical BYOK provider normalization, `--fallback` parsing, and settings assembly
 * shared by `sra analyze`, `sra reverse`, and `sra resume`.
 */

const PROVIDER_ALIASES = Object.freeze({
    gemini: 'GEMINI',
    google: 'GEMINI',
    openai: 'OPENAI',
    claude: 'CLAUDE',
    anthropic: 'CLAUDE',
    grok: 'GROK',
    xai: 'GROK',
    groq: 'GROQ'
});

export const SUPPORTED_PROVIDERS = Object.freeze(['GEMINI', 'OPENAI', 'CLAUDE', 'GROK', 'GROQ']);
export const SUPPORTED_PROVIDER_LIST = 'gemini | openai | claude | grok | groq';

/**
 * Normalize a CLI `--provider` string into its canonical `AiProvider` name,
 * or `null` when unrecognized.
 * @param {string} [raw]
 */
export function normalizeCliProvider(raw) {
    if (!raw) return null;
    const key = String(raw).trim().toLowerCase();
    return PROVIDER_ALIASES[key] || null;
}

/**
 * Parse repeatable or comma-separated `--fallback` arguments (`provider:model`) into
 * `{ modelProvider, modelName }[]` matching the backend `clientAiSettingsSchema`.
 *
 * @param {string|string[]} [rawFallbacks]
 */
export function parseFallbackSpecs(rawFallbacks) {
    if (!rawFallbacks) return [];
    const items = (Array.isArray(rawFallbacks) ? rawFallbacks : [rawFallbacks])
        .flatMap(entry => String(entry).split(','))
        .map(entry => entry.trim())
        .filter(Boolean);

    return items.map((entry) => {
        const sep = entry.indexOf(':');
        if (sep <= 0 || sep === entry.length - 1) {
            throw new Error(`Invalid --fallback '${entry}'. Expected '<provider>:<model>' (e.g. 'groq:openai/gpt-oss-120b').`);
        }
        const rawProvider = entry.slice(0, sep).trim();
        const modelName = entry.slice(sep + 1).trim();
        const provider = normalizeCliProvider(rawProvider);
        if (!provider) {
            throw new Error(`Unknown fallback provider '${rawProvider}'. Choose one of: ${SUPPORTED_PROVIDER_LIST}.`);
        }
        return { modelProvider: provider, modelName };
    });
}

/**
 * Build and locally validate the `settings` payload sent to `POST /api/analyze`.
 * Catching typos and missing BYOK `--model` values here avoids a wasted server round-trip.
 */
export function buildGenerationSettings(options = {}, { defaultProfile } = {}) {
    const settings = {};
    if (options.format) settings.format = options.format;
    if (options.profile || defaultProfile) settings.profile = options.profile || defaultProfile;

    if (options.provider) {
        const canonical = normalizeCliProvider(options.provider);
        if (!canonical) {
            throw new Error(`Unknown provider '${options.provider}'. Choose one of: ${SUPPORTED_PROVIDER_LIST}.`);
        }
        if (canonical !== 'GEMINI' && !options.model?.trim()) {
            throw new Error(`--model is required when --provider is '${canonical}'. Run 'sra providers' to see available models.`);
        }
        settings.modelProvider = canonical;
    }

    if (options.model?.trim()) {
        settings.modelName = options.model.trim();
    }

    if (options.depth !== undefined) {
        const depth = Number(options.depth);
        if (!Number.isInteger(depth) || depth < 1 || depth > 5) {
            throw new Error(`Invalid --depth '${options.depth}'. Must be an integer from 1 to 5.`);
        }
        settings.depth = depth;
    }

    if (options.strictness !== undefined) {
        const strictness = Number(options.strictness);
        if (!Number.isInteger(strictness) || strictness < 1 || strictness > 5) {
            throw new Error(`Invalid --strictness '${options.strictness}'. Must be an integer from 1 to 5.`);
        }
        settings.strictness = strictness;
    }

    const fallbacks = parseFallbackSpecs(options.fallback);
    if (fallbacks.length > 0) {
        settings.allowModelFallback = true;
        settings.fallbackModels = fallbacks;
    }

    return settings;
}

/**
 * Build and validate the optional request body for `POST /api/analyze/:id/resume`.
 */
export function buildResumeBody(options = {}) {
    const body = {};
    if (options.provider) {
        const canonical = normalizeCliProvider(options.provider);
        if (!canonical) {
            throw new Error(`Unknown provider '${options.provider}'. Choose one of: ${SUPPORTED_PROVIDER_LIST}.`);
        }
        if (canonical !== 'GEMINI' && !options.model?.trim()) {
            throw new Error(`--model is required when --provider is '${canonical}'. Run 'sra providers' to see available models.`);
        }
        body.modelProvider = canonical;
    }
    if (options.model?.trim()) {
        body.modelName = options.model.trim();
    }
    return body;
}
