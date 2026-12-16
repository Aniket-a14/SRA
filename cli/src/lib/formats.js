import { api, describeError } from '../api/api-client.js';
import { logger } from '../utils/logger.js';

import { DEFAULT_FORMAT_ID, FALLBACK_FORMATS, FALLBACK_FORMAT_SPECS } from './fallbackFormats.js';

export { DEFAULT_FORMAT_ID, FALLBACK_FORMATS, FALLBACK_FORMAT_SPECS };

export function getFallbackFormatSpec(formatId) {
    if (!formatId || typeof formatId !== 'string') return null;
    if (!Object.prototype.hasOwnProperty.call(FALLBACK_FORMAT_SPECS, formatId)) return null;
    return FALLBACK_FORMAT_SPECS[formatId];
}

const unwrap = (response) => response?.data ?? response;

/** Format ids and names the platform can generate. Falls back to the built-in list. */
export async function fetchFormats() {
    try {
        const payload = unwrap(await api.get('/api/formats'));
        const formats = payload?.formats;
        if (Array.isArray(formats) && formats.length > 0) {
            return { formats, defaultFormatId: payload.defaultFormatId || DEFAULT_FORMAT_ID, live: true };
        }
    } catch (error) {
        logger.debug(`Format registry unavailable (${describeError(error)}); using the built-in list.`);
    }
    return { formats: [...FALLBACK_FORMATS], defaultFormatId: DEFAULT_FORMAT_ID, live: false };
}

/**
 * Full descriptor for one format — sections, their kinds, and the requirement model.
 *
 * This is what lets `sync`/`push` round-trip a spec without hardcoding IEEE's section
 * names. Returns null when unavailable so callers can fall back to shape heuristics
 * rather than failing outright.
 */
export async function fetchFormatSpec(formatId) {
    if (!formatId) return null;
    try {
        return unwrap(await api.get(`/api/formats/${encodeURIComponent(formatId)}`));
    } catch (error) {
        logger.debug(`Descriptor for '${formatId}' unavailable (${describeError(error)}); falling back to shape detection.`);
        return null;
    }
}
