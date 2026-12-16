import { api, describeError } from '../api/api-client.js';
import { logger } from '../utils/logger.js';

const MAX_DISPLAY_FINDINGS = 12;

/**
 * Read `metadata.reconcile` from the standard analysis detail endpoint used by `sra status`.
 */
export async function fetchReconcileResult(analysisId) {
    if (!analysisId) return null;
    try {
        const response = await api.get(`/api/analyze/${analysisId}?mode=sync`);
        const analysis = response?.data || response;
        return analysis?.metadata?.reconcile || null;
    } catch (error) {
        logger.debug(`Could not fetch consistency check result: ${describeError(error)}`);
        return null;
    }
}

/**
 * Format the show-only consistency check result as plain non-TTY-safe lines.
 *
 * @param {object|null|undefined} reconcile
 * @returns {string[]}
 */
export function formatReconcileLines(reconcile) {
    if (!reconcile || typeof reconcile !== 'object') return [];

    if (reconcile.status === 'SKIPPED') {
        const detail = typeof reconcile.reason === 'string' && reconcile.reason.trim()
            ? `: ${reconcile.reason.trim()}`
            : '.';
        return [`Consistency check skipped${detail}`];
    }

    if (reconcile.status === 'FAILED') {
        const detail = typeof reconcile.reason === 'string' && reconcile.reason.trim()
            ? `: ${reconcile.reason.trim()}`
            : '.';
        return [`Consistency check failed${detail}`];
    }

    if (reconcile.status !== 'DONE') return [];

    const findings = Array.isArray(reconcile.findings)
        ? reconcile.findings.slice(0, MAX_DISPLAY_FINDINGS)
        : [];

    if (findings.length === 0) {
        return ['Consistency check: no contradictions found.'];
    }

    const noun = findings.length === 1 ? 'contradiction' : 'contradictions';
    const lines = [
        `Consistency check: ${findings.length} possible ${noun} to check (not verified errors)`
    ];

    for (let i = 0; i < findings.length; i += 1) {
        const f = findings[i];
        lines.push(`  ${i + 1}. ${f.summary}`);
        if (f.a) {
            lines.push(`     Here (${f.a.location}): "${f.a.quote}"`);
        }
        if (f.b) {
            lines.push(`     But here (${f.b.location}): "${f.b.quote}"`);
        }
    }

    return lines;
}

/** Print formatted consistency check lines via logger.raw (suppressed in --json mode). */
export function printReconcileResult(reconcile) {
    const lines = formatReconcileLines(reconcile);
    if (lines.length === 0) return;
    logger.raw('');
    for (const line of lines) {
        logger.raw(line);
    }
}
