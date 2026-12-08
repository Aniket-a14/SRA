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

/** The platform a command talks to: explicit flag, then project config, environment, default. */
export function resolveBackendUrl(config = {}, explicit = null) {
    return normalizeBackendUrl(explicit || config?.backendUrl || process.env.SRA_BACKEND_URL || DEFAULT_BACKEND_URL);
}
