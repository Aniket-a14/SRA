import chalk from 'chalk';
import { api, describeError } from '../api/api-client.js';
import { logger } from '../utils/logger.js';
import { configManager } from '../config/config-manager.js';
import { followAnalysis, describeStage, reportFailure, fetchFailureReason } from '../lib/progress.js';
import { printReconcileResult } from '../lib/reconcileOutput.js';
import { readSpec } from '../lib/spec.js';
import { sync } from './sync.js';

const STATUS_COLOR = {
    COMPLETED: chalk.green,
    FAILED: chalk.red,
    IN_PROGRESS: chalk.cyan,
    PENDING: chalk.yellow,
    DRAFT: chalk.gray
};

const paint = (status) => (STATUS_COLOR[status] || chalk.white)(status || 'UNKNOWN');

/**
 * Report the linked analysis's state, and optionally follow it to completion.
 *
 * @param {{ analysis?: string, watch?: boolean, json?: boolean }} [options]
 */
export async function status(options = {}) {
    logger.setJsonMode(options.json);

    const config = await configManager.load();
    const analysisId = options.analysis || config.analysisId;

    if (!analysisId) {
        logger.error("No analysis linked. Run 'sra init' or 'sra analyze' first.");
        process.exitCode = 1;
        return;
    }

    let analysis;
    try {
        const response = await api.get(`/api/analyze/${analysisId}?mode=sync`);
        analysis = response?.data || response;
    } catch (error) {
        logger.error('Could not fetch the analysis', describeError(error));
        process.exitCode = 1;
        return;
    }

    const buildSummary = (record) => {
        const promptSettings = record.metadata?.promptSettings;
        return {
            analysisId: record.id,
            title: record.title,
            status: record.status,
            resultQuality: record.resultQuality,
            version: record.version,
            formatId: record.resultJson?.formatId || null,
            projectId: record.projectId,
            modelProvider: promptSettings?.modelProvider || null,
            modelName: promptSettings?.modelName || null,
            isFinalized: Boolean(record.isFinalized),
            failureReason: record.status === 'FAILED'
                ? (record.metadata?.userFriendlyError || record.metadata?.failureReason || null)
                : null,
            updatedAt: record.updatedAt,
            ...(record.metadata?.reconcile ? { reconcile: record.metadata.reconcile } : {})
        };
    };

    const summary = buildSummary(analysis);

    const modelLabel = [summary.modelProvider, summary.modelName].filter(Boolean).join(':');
    logger.raw('');
    logger.table([
        ['Analysis', summary.analysisId],
        ['Title', summary.title || '—'],
        ['Status', paint(summary.status)],
        ['Result quality', summary.resultQuality || '—'],
        ['Version', `v${summary.version}`],
        ['Format', summary.formatId || '—'],
        ...(modelLabel ? [['Model', modelLabel]] : []),
        ['Finalized', summary.isFinalized ? 'yes' : 'no'],
        ['Last updated', summary.updatedAt ? new Date(summary.updatedAt).toLocaleString() : '—']
    ]);
    logger.raw('');

    await reportLocalDrift(summary);
    printReconcileResult(summary.reconcile);

    if (summary.resultQuality === 'PARTIAL') {
        logger.warn('Finished with a PARTIAL result — some sections were skipped upstream.');
    }
    if (summary.status === 'FAILED') {
        if (!options.json && summary.failureReason) logger.error('Why it stopped', summary.failureReason);
        logger.warn(`The run failed. Checkpoints are kept — run ${chalk.bold('sra resume')} (or ${chalk.bold('sra resume --provider <name> --model <id>')}) to continue.`);
    }

    if (!options.watch) {
        if (options.json) logger.json(summary);
        return;
    }

    if (summary.status === 'COMPLETED' || summary.status === 'FAILED' || summary.status === 'DRAFT') {
        logger.info(
            summary.status === 'DRAFT'
                ? 'Nothing to watch — this draft has not been queued yet.'
                : 'Nothing to watch — the run has already finished.'
        );
        if (options.json) logger.json(summary);
        return;
    }

    logger.startSpinner('Following the pipeline...');
    const outcome = await followAnalysis(analysisId, {
        onStage: (event) => logger.updateSpinner(describeStage(event))
    });

    if (outcome.status === 'COMPLETED') {
        logger.stopSpinner(true, 'Analysis complete.');
        await sync({ analysis: analysisId, json: options.json, emitJson: false });
        if (!options.json) {
            try {
                const refreshed = await api.get(`/api/analyze/${analysisId}?mode=sync`);
                const latest = refreshed?.data || refreshed;
                printReconcileResult(latest?.metadata?.reconcile);
            } catch {
                // Non-fatal: the spec already synced.
            }
        }
    } else {
        logger.stopSpinner(false, `Analysis ${outcome.status.toLowerCase()}.`);
        if (outcome.status === 'FAILED') {
            if (!options.json) {
                await reportFailure(analysisId);
                logger.info(`Checkpoints are kept — run ${chalk.bold('sra resume')} (or ${chalk.bold('sra resume --provider <name> --model <id>')}) to continue.`);
            }
        }
        process.exitCode = 1;
    }

    if (options.json) {
        let finalSummary = { ...summary, status: outcome.status, resultQuality: outcome.resultQuality };
        try {
            const refreshed = await api.get(`/api/analyze/${analysisId}?mode=sync`);
            const latest = refreshed?.data || refreshed;
            if (latest?.id) {
                // The platform's record wins once it shows the run finished. While it still says
                // the run is going, a watch that gave up (TIMEOUT) has to say so: reporting the
                // platform's IN_PROGRESS would tell a script the watch is still useful to wait on.
                const settled = ['COMPLETED', 'FAILED'].includes(latest.status);
                const refreshedSummary = buildSummary(latest);
                finalSummary = {
                    ...refreshedSummary,
                    status: settled ? latest.status : outcome.status,
                    resultQuality: refreshedSummary.resultQuality ?? outcome.resultQuality
                };
            }
        } catch {
            if (outcome.status === 'FAILED') {
                finalSummary.failureReason = await fetchFailureReason(analysisId);
            }
        }
        if (outcome.status === 'FAILED' && !finalSummary.failureReason) {
            finalSummary.failureReason = await fetchFailureReason(analysisId);
        }
        logger.json(finalSummary);
    }
}

/** Warn when the local spec was taken from an older version than the platform now holds. */
async function reportLocalDrift(summary) {
    let spec;
    try {
        spec = await readSpec();
    } catch {
        logger.info("No local spec yet — run 'sra sync' to pull one.");
        return;
    }

    if (spec.analysisId !== summary.analysisId) {
        logger.warn(`Local spec was synced from a different analysis (${spec.analysisId}).`);
        return;
    }

    if (summary.version && spec.version && summary.version !== spec.version) {
        logger.warn(`Local spec is from v${spec.version}; the platform is at v${summary.version}. Run 'sra sync'.`);
    }
}
