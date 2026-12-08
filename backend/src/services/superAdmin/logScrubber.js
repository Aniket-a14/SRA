/**
 * Deterministic sanitization utilities for the Super Admin boundary.
 *
 * Guarantees that operational logs, environment diagnostics, and error previews
 * never leak bearer tokens, provider API keys, user emails, or full internal IDs.
 */

const SECRET_PATTERNS = [
    // Authorization headers & common credential tokens
    { regex: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, replacement: '$1 [redacted-token]' },
    { regex: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}/g, replacement: '[redacted-api-key]' },
    { regex: /\bAIza[0-9A-Za-z_-]{20,}/g, replacement: '[redacted-google-key]' },
    { regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}/g, replacement: '[redacted-github-token]' },
    { regex: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, replacement: '[redacted-github-pat]' },
    { regex: /\bgsk_[A-Za-z0-9]{16,}/g, replacement: '[redacted-groq-key]' },
    { regex: /\bxai-[A-Za-z0-9_-]{16,}/g, replacement: '[redacted-xai-key]' },
    { regex: /\bsra_live_[A-Za-z0-9_-]{10,}/g, replacement: '[redacted-sra-key]' },
    { regex: /\bvercel_[A-Za-z0-9_-]{12,}/gi, replacement: '[redacted-vercel-token]' },
    // URL query parameters carrying sensitive tokens/codes/passwords
    {
        regex: /([?&](?:token|access_token|refresh_token|code|key|api_key|apikey|secret|password|sig|signature)=)[^&\s"'`]+/gi,
        replacement: '$1[redacted]'
    },
    // Key=value / JSON pairs mentioning secret fields
    {
        regex: /((?:"?(?:password|secret|token|authorization|cookie|apiKey|encryptedKey|jwt|privateKey)"?\s*[:=]\s*"?))([^"\s,}\]]{6,})/gi,
        replacement: '$1[redacted]'
    },
    // Email addresses (prevents accidental end-user PII leakage in logs)
    {
        regex: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
        replacement: '[redacted-email]'
    }
];

/**
 * Truncates an opaque UUID/string ID for display without exposing the full value.
 * @param {string} prefix - Short prefix like "anl", "usr", "org".
 * @param {string|null|undefined} id
 * @returns {string|null}
 */
export function truncateOpaqueId(prefix, id) {
    if (!id) return null;
    const raw = String(id).trim();
    if (!raw) return null;
    const suffix = raw.length <= 6 ? raw : raw.slice(-6);
    return `${prefix}_...${suffix}`;
}

/**
 * Scrubs secrets, bearer headers, query params, and email addresses from log lines.
 * @param {unknown} input
 * @param {number} [maxLength=500]
 * @returns {string}
 */
export function scrubLogText(input, maxLength = 500) {
    if (input === null || input === undefined) return '';
    let text = typeof input === 'string' ? input : JSON.stringify(input);

    for (const { regex, replacement } of SECRET_PATTERNS) {
        text = text.replace(regex, replacement);
    }

    text = text.replace(/\s+/g, ' ').trim();
    if (text.length > maxLength) {
        return `${text.slice(0, maxLength - 3)}...`;
    }
    return text;
}

/**
 * Normalizes Vercel env var metadata and strips all plaintext values immediately.
 * Computes production coverage drift against required production keys.
 *
 * @param {Array<Record<string, unknown>>} envs
 * @param {string[]} [requiredProdKeys=[]]
 * @returns {{ vars: Array<object>, missingRequiredProdKeys: string[], previewOnlyKeys: string[] }}
 */
export function sanitizeVercelEnvList(envs = [], requiredProdKeys = []) {
    const byKey = new Map();

    for (const item of Array.isArray(envs) ? envs : []) {
        const key = typeof item?.key === 'string' ? item.key.trim() : '';
        if (!key) continue;

        const targets = Array.isArray(item.target)
            ? item.target.map((t) => String(t).toLowerCase())
            : [];

        const existing = byKey.get(key) || {
            key,
            targets: new Set(),
            type: String(item.type || 'encrypted'),
            updatedAt: null
        };

        for (const t of targets) {
            existing.targets.add(t);
        }

        const updatedMs = typeof item.updatedAt === 'number'
            ? item.updatedAt
            : (item.updatedAt ? Date.parse(String(item.updatedAt)) : NaN);
        if (Number.isFinite(updatedMs)) {
            const iso = new Date(updatedMs).toISOString();
            if (!existing.updatedAt || iso > existing.updatedAt) {
                existing.updatedAt = iso;
            }
        }

        byKey.set(key, existing);
    }

    const vars = Array.from(byKey.values())
        .map((entry) => {
            const targetList = Array.from(entry.targets).sort();
            const configuredInProd = targetList.includes('production');
            return {
                key: entry.key,
                targets: targetList,
                type: entry.type,
                updatedAt: entry.updatedAt,
                configuredInProd
            };
        })
        .sort((a, b) => a.key.localeCompare(b.key));

    const prodSet = new Set(vars.filter((v) => v.configuredInProd).map((v) => v.key));
    const missingRequiredProdKeys = requiredProdKeys.filter((reqKey) => !prodSet.has(reqKey));
    const previewOnlyKeys = vars
        .filter((v) => !v.configuredInProd && (v.targets.includes('preview') || v.targets.includes('development')))
        .map((v) => v.key);

    return {
        vars,
        missingRequiredProdKeys,
        previewOnlyKeys
    };
}
