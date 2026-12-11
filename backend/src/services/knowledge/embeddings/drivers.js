import dns from 'node:dns/promises';
import net from 'node:net';

export const CANONICAL_EMBEDDING_DIMENSIONS = 768;

const METADATA_HOSTS = new Set([
    'metadata.google.internal',
    'metadata',
    '169.254.169.254'
]);

const PRIVATE_BLOCKLIST = new net.BlockList();
// IPv4 reserved, loopback, private, link-local, CGNAT, benchmarking, documentation, multicast
PRIVATE_BLOCKLIST.addSubnet('0.0.0.0', 8, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('10.0.0.0', 8, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('100.64.0.0', 10, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('127.0.0.0', 8, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('169.254.0.0', 16, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('172.16.0.0', 12, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('192.0.0.0', 24, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('192.0.2.0', 24, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('192.88.99.0', 24, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('192.168.0.0', 16, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('198.18.0.0', 15, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('198.51.100.0', 24, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('203.0.113.0', 24, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('224.0.0.0', 4, 'ipv4');
PRIVATE_BLOCKLIST.addSubnet('240.0.0.0', 4, 'ipv4');
// IPv6 unspecified, loopback, unique-local, link-local, multicast, discard, Teredo, 6to4
PRIVATE_BLOCKLIST.addSubnet('::', 128, 'ipv6');
PRIVATE_BLOCKLIST.addSubnet('::1', 128, 'ipv6');
PRIVATE_BLOCKLIST.addSubnet('fc00::', 7, 'ipv6');
PRIVATE_BLOCKLIST.addSubnet('fe80::', 10, 'ipv6');
PRIVATE_BLOCKLIST.addSubnet('ff00::', 8, 'ipv6');
PRIVATE_BLOCKLIST.addSubnet('100::', 64, 'ipv6');
PRIVATE_BLOCKLIST.addSubnet('2001::', 32, 'ipv6');
PRIVATE_BLOCKLIST.addSubnet('2001:db8::', 32, 'ipv6');
PRIVATE_BLOCKLIST.addSubnet('2002::', 16, 'ipv6');

function expandIpv6Words(ip) {
    let work = String(ip || '').toLowerCase().split('%')[0];
    // Convert dotted IPv4 tail in IPv6 (e.g. `0:0:0:0:0:ffff:127.0.0.1`) to two 16-bit hex groups
    const lastColon = work.lastIndexOf(':');
    const tail = work.slice(lastColon + 1);
    if (net.isIPv4(tail)) {
        const octets = tail.split('.').map(Number);
        const hi = ((octets[0] << 8) | octets[1]).toString(16);
        const lo = ((octets[2] << 8) | octets[3]).toString(16);
        work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
    }
    const halves = work.split('::');
    if (halves.length > 2) return null;
    const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
    const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
    const full = [...left, ...Array(missing).fill('0'), ...right];
    if (full.length !== 8) return null;
    return full.map((g) => Number.parseInt(g, 16));
}

export function isPrivateOrReservedIp(ip) {
    if (!ip) return true;
    const bare = String(ip).trim().replace(/^\[|\]$/g, '').split('%')[0];
    if (net.isIPv4(bare)) {
        return PRIVATE_BLOCKLIST.check(bare, 'ipv4');
    }
    if (net.isIPv6(bare)) {
        if (PRIVATE_BLOCKLIST.check(bare, 'ipv6')) return true;
        const words = expandIpv6Words(bare);
        if (!words || words.some((w) => !Number.isInteger(w))) return true;
        const isV4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff;
        const isV4Compat = words.slice(0, 6).every((w) => w === 0);
        const isNat64 = words[0] === 0x0064 && words[1] === 0xff9b && words[2] === 0 && words[3] === 0 && words[4] === 0 && words[5] === 0;
        if (isV4Mapped || isV4Compat || isNat64) {
            const v4 = `${words[6] >> 8}.${words[6] & 0xff}.${words[7] >> 8}.${words[7] & 0xff}`;
            return PRIVATE_BLOCKLIST.check(v4, 'ipv4');
        }
        return false;
    }
    return true;
}

/**
 * Validate and SSRF-check a TEI / OpenAI-compatible embedding URL.
 * Self-entered Org URLs require HTTPS and must not resolve to loopback, link-local,
 * cloud metadata, or RFC1918 private networks. Platform/Docker internal URLs set
 * `allowInternal = true`.
 */
export async function validateTeiUrl(rawUrl, { allowInternal = false } = {}) {
    let parsed;
    try {
        parsed = new URL(String(rawUrl || '').trim());
    } catch {
        const err = new Error('Invalid embedding endpoint URL');
        err.statusCode = 400;
        throw err;
    }

    const protocolOk = allowInternal
        ? (parsed.protocol === 'https:' || parsed.protocol === 'http:')
        : parsed.protocol === 'https:';
    if (!protocolOk) {
        const err = new Error(allowInternal
            ? 'Embedding endpoint URL must use http: or https:'
            : 'Organization TEI endpoint URL must use https:');
        err.statusCode = 400;
        throw err;
    }

    if (parsed.username || parsed.password) {
        const err = new Error('Embedding URL must not embed credentials; supply a bearer token separately');
        err.statusCode = 400;
        throw err;
    }

    const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!allowInternal) {
        if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || METADATA_HOSTS.has(host)) {
            const err = new Error('Blocked internal or metadata hostname in Organization TEI URL');
            err.statusCode = 400;
            throw err;
        }
        if (net.isIP(host) && isPrivateOrReservedIp(host)) {
            const err = new Error('Blocked private or loopback IP address in Organization TEI URL');
            err.statusCode = 400;
            throw err;
        }
        try {
            const resolved = await dns.lookup(host, { all: true });
            if (!Array.isArray(resolved) || resolved.length === 0 || resolved.some((r) => isPrivateOrReservedIp(r.address))) {
                const err = new Error('Organization TEI hostname resolves to a blocked private/internal IP');
                err.statusCode = 400;
                throw err;
            }
        } catch (dnsErr) {
            if (dnsErr.statusCode === 400) throw dnsErr;
            const err = new Error(`Could not resolve Organization TEI hostname: ${dnsErr.message}`);
            err.statusCode = 400;
            throw err;
        }
    }

    return parsed.toString();
}

export function assertVectorWidth(vec, label = 'embedding') {
    if (!Array.isArray(vec) || vec.length !== CANONICAL_EMBEDDING_DIMENSIONS) {
        const actual = Array.isArray(vec) ? vec.length : typeof vec;
        const err = new Error(`[Embedding Driver] ${label} returned dimension ${actual}; expected ${CANONICAL_EMBEDDING_DIMENSIONS}`);
        err.statusCode = 502;
        throw err;
    }
    return vec;
}

function buildEmbeddingsEndpointUrl(baseUrl) {
    const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (/\/embeddings$/i.test(clean)) return clean;
    if (/\/v1$/i.test(clean)) return `${clean}/embeddings`;
    return `${clean}/v1/embeddings`;
}

function makeProviderHttpError(driverName, status, bodyText) {
    const err = new Error(`[${driverName}] HTTP ${status}: ${String(bodyText || '').slice(0, 300)}`);
    err.statusCode = status;
    err.retryable = status === 429 || status === 402 || status >= 500;
    return err;
}

/**
 * Cloudflare Workers AI (`@cf/baai/bge-base-en-v1.5`, native 768d).
 * Free tier: 10,000 Neurons/day (~1.6M tokens/day) at $0.
 */
export async function callCloudflareDriver({
    texts,
    accountId,
    apiToken,
    model = '@cf/baai/bge-base-en-v1.5',
    timeoutMs = 15000
}) {
    if (!accountId || !apiToken) {
        throw Object.assign(new Error('Cloudflare Workers AI credentials missing'), { statusCode: 500 });
    }
    const cleanModel = String(model).replace(/^\/+/, '');
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${cleanModel}`;

    const res = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
            'Authorization': `Bearer ${apiToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ text: texts })
    });

    if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw makeProviderHttpError('Cloudflare Workers AI', res.status, errBody);
    }

    const payload = await res.json();
    const rawVectors = payload?.result?.data;
    if (!Array.isArray(rawVectors) || rawVectors.length !== texts.length) {
        throw new Error(`[Cloudflare Workers AI] Unexpected embedding count ${rawVectors?.length ?? 0} for ${texts.length} inputs`);
    }

    return rawVectors.map((vec) => assertVectorWidth(vec, 'Cloudflare Workers AI'));
}

/**
 * Hugging Face Serverless Inference Router (`BAAI/bge-base-en-v1.5`, native 768d).
 * Zero self-hosted infrastructure — shares the exact same BGE coordinate space as Cloudflare.
 */
export async function callHuggingFaceFeatureDriver({
    texts,
    apiToken,
    model = 'BAAI/bge-base-en-v1.5',
    timeoutMs = 15000
}) {
    if (!apiToken) {
        throw Object.assign(new Error('Hugging Face API token missing'), { statusCode: 500 });
    }
    const cleanModel = String(model).replace(/^\/+/, '');
    const url = `https://router.huggingface.co/hf-inference/models/${cleanModel}/pipeline/feature-extraction`;

    const res = await fetch(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
            'Authorization': `Bearer ${apiToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            inputs: texts,
            options: { wait_for_model: true }
        })
    });

    if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw makeProviderHttpError('Hugging Face Embeddings', res.status, errBody);
    }

    const payload = await res.json();
    // HF returns `number[]` for single string input or `number[][]` for array inputs; we always send array `inputs`.
    const rawVectors = Array.isArray(payload) && Array.isArray(payload[0]) ? payload : null;
    if (!rawVectors || rawVectors.length !== texts.length) {
        throw new Error(`[Hugging Face Embeddings] Unexpected embedding count ${rawVectors?.length ?? 0} for ${texts.length} inputs`);
    }

    return rawVectors.map((vec) => assertVectorWidth(vec, 'Hugging Face Embeddings'));
}

/**
 * OpenAI-compatible `/v1/embeddings` driver used across:
 * - Self-Hosted / Enterprise Private Hugging Face TEI (`BAAI/bge-base-en-v1.5`, `nomic-embed-text-v1.5`)
 * - Local Docker Ollama / TEI (`BAAI/bge-base-en-v1.5`)
 * - an organization's own OpenAI key (`text-embedding-3-small` with `dimensions: 768`)
 * - Voyage AI (`voyage-4-lite` / `voyage-4` with `output_dimension: 768`)
 */
export async function callOpenAiCompatDriver({
    texts,
    baseUrl,
    apiKey = null,
    model,
    driverLabel = 'OpenAI-Compatible Embeddings',
    extraBody = {},
    allowInternal = false,
    timeoutMs = 15000
}) {
    const endpoint = buildEmbeddingsEndpointUrl(baseUrl);
    await validateTeiUrl(endpoint, { allowInternal });

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers,
        body: JSON.stringify({
            input: texts,
            model,
            ...extraBody
        })
    });

    if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        // OpenAI echoes a rejected key ('Incorrect API key provided: sk-...'). Never let it reach logs or the audit trail.
        throw makeProviderHttpError(driverLabel, res.status, apiKey ? errBody.split(apiKey).join('[key]') : errBody);
    }

    const payload = await res.json();
    const items = Array.isArray(payload?.data)
        ? [...payload.data].sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0))
        : null;

    if (!items || items.length !== texts.length) {
        throw new Error(`[${driverLabel}] Unexpected embedding count ${items?.length ?? 0} for ${texts.length} inputs`);
    }

    return items.map((item) => assertVectorWidth(item?.embedding, driverLabel));
}

/** Gemini's batch embedding endpoint (v1beta). The key travels only in the x-goog-api-key header. */
const GEMINI_EMBED_BASE = 'https://generativelanguage.googleapis.com/v1beta';
/** Texts per batchEmbedContents call. Google does not publish a cap; 100 keeps requests small. */
const GEMINI_BATCH_SIZE = 100;

function l2Normalize(vec) {
    const norm = Math.sqrt(vec.reduce((sum, x) => sum + x * x, 0));
    return norm > 0 ? vec.map((x) => x / norm) : vec;
}

/**
 * Gemini embeddings on an organization's own Gemini key (`gemini-embedding-001` by default).
 * Asks for 768 dimensions and normalizes the result, which Google requires callers to do for
 * gemini-embedding-001 below its native 3072. gemini-embedding-001 takes `taskType`
 * (RETRIEVAL_DOCUMENT when indexing, RETRIEVAL_QUERY when searching). gemini-embedding-2 rejects
 * `taskType` and instead reads the task from a prefix on the text, so it gets Google's documented
 * prefixes: "task: search result | query: ..." and "title: none | text: ...".
 */
export async function callGeminiEmbeddingDriver({
    texts,
    apiKey,
    model = 'gemini-embedding-001',
    taskType = 'RETRIEVAL_DOCUMENT',
    timeoutMs = 15000
}) {
    if (!apiKey) throw new Error('[Gemini Embeddings] No API key');
    const cleanModel = String(model).replace(/^models\//, '');
    if (!/^[a-z0-9][a-z0-9.-]*$/i.test(cleanModel)) throw new Error('[Gemini Embeddings] Invalid model id');
    const endpoint = `${GEMINI_EMBED_BASE}/models/${cleanModel}:batchEmbedContents`;
    const usesPrefixes = /^gemini-embedding-2/.test(cleanModel);
    const isQuery = taskType === 'RETRIEVAL_QUERY';
    const prepare = (text) => {
        const t = String(text ?? '');
        if (!usesPrefixes) return t;
        return isQuery ? `task: search result | query: ${t}` : `title: none | text: ${t}`;
    };

    const out = [];
    for (let i = 0; i < texts.length; i += GEMINI_BATCH_SIZE) {
        const batch = texts.slice(i, i + GEMINI_BATCH_SIZE);
        const res = await fetch(endpoint, {
            method: 'POST',
            redirect: 'error',
            signal: AbortSignal.timeout(timeoutMs),
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({
                requests: batch.map((text) => ({
                    model: `models/${cleanModel}`,
                    content: { parts: [{ text: prepare(text) }] },
                    // Top level, not inside embedContentConfig: gemini-embedding-001 ignores that wrapper on
                    // this endpoint and answers 3072 wide (checked against the live API, 11 Dec 2026).
                    // gemini-embedding-2 takes no taskType; its prefixes above do that job.
                    ...(usesPrefixes ? {} : { taskType }),
                    outputDimensionality: CANONICAL_EMBEDDING_DIMENSIONS
                }))
            })
        });
        if (!res.ok) {
            const errBody = await res.text().catch(() => '');
            throw makeProviderHttpError('Gemini Embeddings', res.status, errBody.split(apiKey).join('[key]'));
        }
        const payload = await res.json();
        const items = Array.isArray(payload?.embeddings) ? payload.embeddings : null;
        if (!items || items.length !== batch.length) {
            throw new Error(`[Gemini Embeddings] Unexpected embedding count ${items?.length ?? 0} for ${batch.length} inputs`);
        }
        for (const item of items) out.push(l2Normalize(assertVectorWidth(item?.values, 'Gemini Embeddings')));
    }
    return out;
}
