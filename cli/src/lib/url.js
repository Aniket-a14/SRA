/**
 * Strip trailing slashes and a trailing `/api` suffix because CLI endpoint paths
 * already start with `/api/...`.
 */
export function normalizeBackendUrl(url) {
    if (typeof url !== 'string') return url;
    const trimmed = url.trim().replace(/\/+$/, '');
    return trimmed.replace(/\/api$/i, '');
}
