/**
 * Strip trailing slashes and a trailing `/api` suffix because CLI endpoint paths
 * already start with `/api/...`.
 */
export function normalizeBackendUrl(url) {
    if (typeof url !== 'string') return url;
    const trimmed = url.trim().replace(/\/+$/, '');
    return trimmed.replace(/\/api$/i, '');
}

export const DEFAULT_BACKEND_URL = 'https://sra-backend-six.vercel.app';

/**
 * Extract an environment variable value only when it is actually expanded.
 * Editors that fail to expand `${NAME}` or `${NAME:-default}` pass the literal
 * placeholder through; if a `:-default` is present we resolve that default, and
 * otherwise reject any value still containing `${...}`.
 */
export function usableEnv(value) {
    if (typeof value !== 'string') return undefined;
    let resolved = value.trim();
    const fallback = resolved.match(/^\$\{[A-Za-z_][A-Za-z0-9_]*:-(.*)\}$/);
    if (fallback) {
        resolved = fallback[1].trim();
    }
    if (!resolved || /\$\{[^}]*\}/.test(resolved)) return undefined;
    return resolved;
}

/** The platform a command talks to: explicit flag, then project config, environment, default. */
export function resolveBackendUrl(config = {}, explicit = null) {
    return normalizeBackendUrl(explicit || config?.backendUrl || usableEnv(process.env.SRA_BACKEND_URL) || DEFAULT_BACKEND_URL);
}
