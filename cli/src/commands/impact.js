import chalk from 'chalk';
import { api, describeError } from '../api/api-client.js';
import { logger } from '../utils/logger.js';
import { configManager } from '../config/config-manager.js';

/**
 * Query Graph-powered change impact for specific requirement IDs before mutating code/spec.
 *
 * @param {string[]} reqIds
 * @param {{ analysis?: string, depth?: string|number, json?: boolean }} [options]
 */
export async function impact(reqIds = [], options = {}) {
    if (options.json !== undefined) logger.setJsonMode(options.json);

    const config = await configManager.load();
    const analysisId = options.analysis || config.analysisId;
    if (!analysisId) {
        logger.error("No analysis linked. Run 'sra init' first, or pass --analysis <id>.");
        process.exitCode = 1;
        return null;
    }

    const maxDepth = Math.max(1, Math.min(5, Number(options.depth) || 3));
    logger.startSpinner('Computing change impact across Knowledge Graph...');

    try {
        const res = await api.post(`/api/analyze/${analysisId}/impact`, {
            reqIds: Array.isArray(reqIds) ? reqIds : [],
            maxDepth
        });
        const report = res?.data || res;
        logger.stopSpinner(true, `Impact analysis complete (${report.impactedRequirements?.length || 0} candidate requirement(s), ${report.impactedFiles?.length || 0} linked file(s)).`);

        if (options.json) {
            logger.json(report);
            return report;
        }

        logger.raw('');
        logger.info(chalk.dim(report.disclaimer || 'Candidate impact paths from Knowledge Graph and traceability links.'));

        if ((report.unmatchedReqIds || []).length > 0) {
            logger.warn(`Unmatched requirement ID(s): ${report.unmatchedReqIds.join(', ')}`);
        }

        if ((report.impactedEntities || []).length > 0) {
            logger.raw('');
            logger.table(
                report.impactedEntities.map((e) => [e.name, e.type || '-', String(e.depth), (e.path || []).join(' -> ')]),
                ['ENTITY', 'TYPE', 'HOP', 'PROVENANCE PATH']
            );
        }

        if ((report.impactedRequirements || []).length > 0) {
            logger.raw('');
            logger.table(
                report.impactedRequirements.map((r) => [r.reqId, r.groupName || '-', String(r.text || '').slice(0, 72)]),
                ['REQ ID', 'GROUP', 'CANDIDATE IMPACT']
            );
        }

        if ((report.impactedFiles || []).length > 0) {
            logger.raw('');
            logger.table(
                report.impactedFiles.map((f) => [f.reqId, f.filePath, f.status, f.source]),
                ['REQ ID', 'LINKED FILE', 'STATUS', 'SOURCE']
            );
        }

        return report;
    } catch (error) {
        logger.stopSpinner(false, 'Impact query failed');
        logger.error('Could not compute change impact', describeError(error));
        process.exitCode = 1;
        return null;
    }
}
