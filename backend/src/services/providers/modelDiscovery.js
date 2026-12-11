import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { normalizeProvider } from './index.js';
import { XAI_BASE_URL } from './GrokAdapter.js';
import { GROQ_BASE_URL } from './GroqAdapter.js';
import logger from '../../config/logger.js';
import { inferModelOutputCeiling } from '../../utils/llmGenerationConfig.js';

/**
 * A verification error the caller can map to an HTTP status. `kind: 'auth'` means the
 * key itself is bad (reject the save); `kind: 'unavailable'` means the provider's
 * list endpoint failed for another reason (network/5xx) — the key may still be valid.
 */
export class ModelDiscoveryError extends Error {
    constructor(message, kind = 'unavailable') {
        super(message);
        this.name = 'ModelDiscoveryError';
        this.kind = kind;
        this.statusCode = kind === 'auth' ? 400 : 502;
    }
}

/**
 * Compute a deterministic quality/recency rank tuple so discovered models are listed
 * best-first (`[tier, major, minor, patch, stable, isLatest, dateScore]`).
 * Tiers: 4 = pro/opus/ultra, 3 = flagship/flash/sonnet, 2 = mini/haiku/lite/fast, 1 = nano/micro.
 */
export function getModelRankTuple(id) {
    const raw = String(id || '').replace(/^models\//, '').toLowerCase();
    let tier = 3;
    if (/(?:^|-)(?:nano|micro)(?:-|$)/.test(raw)) tier = 1;
    else if (/(?:^|-)(?:mini|haiku|lite|fast)(?:-|$)/.test(raw)) tier = 2;
    else if (/(?:^|-)(?:pro|opus|ultra)(?:-|$)/.test(raw)) tier = 4;

    const stable = /(?:^|-)(?:preview|exp|experimental|beta|alpha)(?:-|$)/.test(raw) ? 0 : 1;
    const isLatest = /(?:^|-)latest(?:-|$)/.test(raw) ? 1 : 0;

    let dateScore = 0;
    let base = raw;
    const ymdTight = base.match(/-(\d{8})$/);
    const ymdDash = base.match(/-(\d{4})-(\d{2})-(\d{2})$/);
    const mdDash = base.match(/-(\d{2})-(\d{4})$/) || base.match(/-(\d{2})-(\d{2})$/);
    if (ymdTight) {
        dateScore = Number(ymdTight[1]);
        base = base.slice(0, -ymdTight[0].length);
    } else if (ymdDash) {
        dateScore = Number(`${ymdDash[1]}${ymdDash[2]}${ymdDash[3]}`);
        base = base.slice(0, -ymdDash[0].length);
    } else if (mdDash) {
        dateScore = Number(mdDash[2].length === 4 ? `${mdDash[2]}${mdDash[1]}` : `${mdDash[1]}${mdDash[2]}`);
        base = base.slice(0, -mdDash[0].length);
    }

    const verMatch = base.match(/(?:^|[-/])(?:gpt-|o(?=\d)|gemini-|claude-(?:opus-|sonnet-|haiku-)?|grok-)?(\d+)(?:[.-](\d+))?(?:[.-](\d+))?/);
    const major = verMatch ? Number(verMatch[1]) : 0;
    const minor = verMatch?.[2] ? Number(verMatch[2]) : 0;
    const patch = verMatch?.[3] ? Number(verMatch[3]) : 0;

    return [tier, major, minor, patch, stable, isLatest, dateScore];
}

/** Comparator for descending best-first ordering of model objects (`{ id }`) or ids. */
export function compareModelsBestFirst(a, b) {
    const aId = typeof a === 'string' ? a : a?.id;
    const bId = typeof b === 'string' ? b : b?.id;
    const ta = getModelRankTuple(aId);
    const tb = getModelRankTuple(bId);
    for (let i = 0; i < ta.length; i++) {
        if (tb[i] !== ta[i]) return tb[i] - ta[i];
    }
    return String(aId).localeCompare(String(bId));
}

/** Derive a short, human-friendly label from a raw model id. */
export function formatModelLabel(id) {
    return String(id)
        .replace(/^models\//, '')
        .replace(/^gpt-/, 'GPT-')
        .replace(/^o([0-9])/, 'O$1')
        .replace(/^chatgpt-/, 'ChatGPT-')
        .replace(/^gemini-/, 'Gemini ')
        .replace(/^claude-/, 'Claude ')
        .replace(/^grok-/, 'Grok ')
        .replace(/[-_]/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim();
}

// OpenAI's /models returns every model incl. embeddings/audio/image/moderation.
// Keep only text-generation chat models so the UI never offers a model that 404s
// (or 400s "not a chat model") when the analysis pipeline actually calls it.
const OPENAI_INCLUDE = /^(gpt-|o[1-9]|chatgpt-)/i;
const OPENAI_EXCLUDE = /(embedding|whisper|tts|audio|realtime|dall-e|image|moderation|transcribe|search|codex|instruct|davinci|babbage|-o1-mini-2)/i;
// Groq's /models includes Whisper audio, Orpheus TTS, and Llama Guard / Safeguard classifiers
// alongside text generation models (gpt-oss, qwen, llama). Drop non-chat / safety classifiers.
const GROQ_EXCLUDE = /(whisper|tts|orpheus|guard|safeguard|embed|moderation|audio|transcribe)/i;

function isAuthError(error) {
    const status = error?.status ?? error?.statusCode;
    return status === 401 || status === 403 || /invalid.*api.*key|incorrect api key|unauthor/i.test(error?.message || '');
}

async function listOpenAICompatible(apiKey, { provider, baseURL, includeRe, excludeRe }) {
    const client = new OpenAI(baseURL ? { apiKey, baseURL } : { apiKey });
    const res = await client.models.list();
    const byId = new Map();
    for (const m of (res?.data || [])) {
        const id = m?.id;
        if (!id || byId.has(id)) continue;
        if ((includeRe && !includeRe.test(id)) || (excludeRe && excludeRe.test(id))) continue;
        const inputTokenLimit = Number.isInteger(m.context_window) && m.context_window > 0 ? m.context_window : undefined;
        const rawOut = Number.isInteger(m.max_completion_tokens) && m.max_completion_tokens > 0 ? m.max_completion_tokens : undefined;
        const outputTokenLimit = rawOut ?? inferModelOutputCeiling(provider, id);
        byId.set(id, {
            id,
            label: formatModelLabel(id),
            ...(inputTokenLimit && { inputTokenLimit }),
            ...(outputTokenLimit && { outputTokenLimit })
        });
    }
    // Sort newest/most-capable first, de-duped.
    return [...byId.values()].sort(compareModelsBestFirst);
}

async function discoverOpenAI(apiKey) {
    return listOpenAICompatible(apiKey, { provider: 'OPENAI', includeRe: OPENAI_INCLUDE, excludeRe: OPENAI_EXCLUDE });
}

async function discoverGrok(apiKey) {
    // xAI is OpenAI-compatible; its /models only returns grok* models already.
    return listOpenAICompatible(apiKey, { provider: 'GROK', baseURL: XAI_BASE_URL, excludeRe: /(embedding|image|vision-beta)/i });
}

async function discoverGroq(apiKey) {
    return listOpenAICompatible(apiKey, { provider: 'GROQ', baseURL: GROQ_BASE_URL, excludeRe: GROQ_EXCLUDE });
}

async function discoverClaude(apiKey) {
    // Without a key the SDK falls back to ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN from the
    // environment, which would list (and later bill) the platform's account, not the user's.
    if (!apiKey) throw new ModelDiscoveryError('A Claude API key is required.', 'auth');
    const client = new Anthropic({ apiKey });
    // Iterate the page object so the SDK fetches every page: `list()` alone returns only the
    // first page, which hid any model past it from the picker.
    const models = [];
    for await (const m of client.models.list()) {
        const rawMax = Number.isInteger(m.max_tokens) && m.max_tokens > 0 ? m.max_tokens : undefined;
        const outputTokenLimit = rawMax ?? inferModelOutputCeiling('CLAUDE', m.id);
        models.push({
            id: m.id,
            label: m.display_name || formatModelLabel(m.id),
            ...(outputTokenLimit && { outputTokenLimit })
        });
    }
    return models;
}

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

// `supportedGenerationMethods: ['generateContent']` is necessary but nowhere near
// sufficient — image, speech, music, robotics, computer-use and deep-research models all
// advertise it while being useless (or outright erroring) for structured SRS text. Probed
// live 2026-07-25: deep-research/antigravity return 400 "only supports Interactions API".
// Gemma is excluded too: open models on this endpoint don't reliably honour system
// instructions or JSON response mime types, which the whole pipeline depends on.
const GEMINI_EXCLUDE = /(embedding|aqa|-tts|tts-|transcribe|image|nano-banana|lyria|robotics|computer-use|deep-research|antigravity|^gemma|veo|imagen|audio|-live)/i;

/**
 * Ask the model to emit one token. This is the only reliable availability signal: the
 * list endpoint advertises models the key's tier cannot actually call — on a free-tier key
 * every *-pro model returns 429 "exceeded your current quota" and gemini-2.5-flash-lite
 * returns 404 "no longer available to new users", yet all of them appear in the list.
 *
 * @returns {Promise<boolean>} true when the model answers, or fails only server-side, within timeoutMs
 */
async function isGeminiModelCallable(apiKey, id, timeoutMs = 4500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(`${GEMINI_BASE}/models/${id}:generateContent?key=${encodeURIComponent(apiKey)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                contents: [{ parts: [{ text: 'hi' }] }],
                generationConfig: { maxOutputTokens: 1, temperature: 0 }
            }),
            signal: controller.signal
        });
        // 5xx is the service being busy, not this key lacking the model: the list endpoint
        // has already advertised it. 404 (retired) and 429 (no quota on this tier) still drop.
        return res.ok || res.status >= 500;
    } catch {
        // Timeout/abort or network drop: do not falsely mark a slow/hanging model as callable.
        // If every probe fails, discoverGemini still fails open to `candidates` below.
        return false;
    } finally {
        clearTimeout(timer);
    }
}

async function discoverGemini(apiKey) {
    // Plain REST, kept as is through the move to @google/genai: it already returns the raw
    // supportedGenerationMethods and token limits this filter reads, and the probe below
    // needs per-model status codes.
    const res = await fetch(`${GEMINI_BASE}/models?pageSize=1000&key=${encodeURIComponent(apiKey)}`);
    if (!res.ok) {
        const err = new Error(`Gemini models list failed (${res.status})`);
        err.status = res.status;
        throw err;
    }
    const json = await res.json();

    // inputTokenLimit/outputTokenLimit come free with the list response and vary widely
    // across models (8k to 65k output). Capturing them here is what lets the pipeline size
    // each generation against the model actually selected instead of a fixed guess.
    const candidates = (json?.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => ({
            id: String(m.name).replace(/^models\//, ''),
            displayName: m.displayName,
            inputTokenLimit: m.inputTokenLimit,
            outputTokenLimit: m.outputTokenLimit
        }))
        .filter((m) => !GEMINI_EXCLUDE.test(m.id));

    // Verify what this specific key can actually run. Bounded concurrency keeps the
    // one-time key-verification latency reasonable; per-model quota means parallel probes
    // of *different* models don't contend with each other.
    const usable = [];
    const CONCURRENCY = 10;
    for (let i = 0; i < candidates.length; i += CONCURRENCY) {
        const batch = candidates.slice(i, i + CONCURRENCY);
        const results = await Promise.all(batch.map((m) => isGeminiModelCallable(apiKey, m.id)));
        batch.forEach((m, idx) => { if (results[idx]) usable.push(m); });
    }

    const rejected = candidates.length - usable.length;
    if (rejected > 0) {
        logger.info({ msg: '[modelDiscovery] Gemini models rejected by live probe (tier/availability)', rejected, kept: usable.length });
    }

    // Fail open: if every probe rejected (e.g. the whole key is throttled right now),
    // fall back to the capability-filtered list rather than showing an empty picker.
    const chosen = usable.length > 0 ? usable : candidates;
    return chosen.map((m) => ({
        id: m.id,
        label: m.displayName || formatModelLabel(m.id),
        ...(m.inputTokenLimit && { inputTokenLimit: m.inputTokenLimit }),
        ...(m.outputTokenLimit && { outputTokenLimit: m.outputTokenLimit })
    }));
}

const DISCOVERERS = {
    OPENAI: discoverOpenAI,
    GROK: discoverGrok,
    GROQ: discoverGroq,
    CLAUDE: discoverClaude,
    GEMINI: discoverGemini
};

/**
 * Verifies an API key by making a real list-models call to the provider and returns
 * the generation-capable models available to that key. Throws {@link ModelDiscoveryError}
 * (`kind: 'auth'`) if the key is rejected, or (`kind: 'unavailable'`) on other failures.
 *
 * @returns {Promise<{ provider: string, models: Array<{id: string, label: string}> }>}
 */
export async function discoverModels(provider, apiKey) {
    const normalized = normalizeProvider(provider);
    const discover = DISCOVERERS[normalized];
    if (!discover) throw new ModelDiscoveryError(`Unknown provider: ${provider}`, 'auth');
    if (!apiKey || !apiKey.trim()) throw new ModelDiscoveryError('API key is required', 'auth');

    try {
        const models = await discover(apiKey.trim());
        if (!models.length) {
            throw new ModelDiscoveryError('Key verified but no generation models are available for it.', 'unavailable');
        }
        return { provider: normalized, models: [...models].sort(compareModelsBestFirst) };
    } catch (error) {
        if (error instanceof ModelDiscoveryError) throw error;
        logger.warn({
            msg: '[modelDiscovery] verification failed',
            provider: normalized,
            status: error?.status ?? error?.response?.status ?? null,
            code: error?.code ?? null
        });
        if (isAuthError(error)) {
            throw new ModelDiscoveryError('Invalid API key — the provider rejected it. Double-check the key and try again.', 'auth');
        }
        throw new ModelDiscoveryError(`Could not reach ${normalized} to verify the key. Try again in a moment.`, 'unavailable');
    }
}
