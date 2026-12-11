import chalk from 'chalk';
import { api, describeError } from '../api/api-client.js';
import { logger } from '../utils/logger.js';
import { configManager } from '../config/config-manager.js';
import { followAnalysis, describeStage, reportFailure } from '../lib/progress.js';
import { buildResumeBody } from '../lib/providers.js';
import { sync } from './sync.js';

/**
 * Resume a failed or paused analysis from its saved pipeline checkpoint, optionally
 * switching to another approved `--provider` / `--model` when quota or limits hit.
 *
 * @param {{ analysis?: string, provider?: string, model?: string, wait?: boolean, json?: boolean }} [options]
 */
export async function resume(options = {}) {
    logger.setJsonMode(options.json);

    const config = await configManager.load();
    const analysisId = options.analysis || config.analysisId;

    if (!analysisId) {
        logger.error("No analysis linked. Run 'sra init' or pass '--analysis <id>'.");
        process.exitCode = 1;
        return;
    }

    let body;
    try {
        body = buildResumeBody(options);
    } catch (error) {
        logger.error('Invalid provider/model options', error.message);
        process.exitCode = 1;
        return;
    }

    const switchNote = body.modelProvider || body.modelName
        ? ` (${[body.modelProvider, body.modelName].filter(Boolean).join(':')})`
        : '';
    logger.startSpinner(`Resuming analysis ${analysisId}${switchNote}...`);

    try {
        await api.post(`/api/analyze/${analysisId}/resume`, Object.keys(body).length > 0 ? body : undefined);
    } catch (error) {
        logger.stopSpinner(false, 'Could not resume analysis');
        logger.error('The platform rejected the resume request', describeError(error));
        process.exitCode = 1;
        return;
    }

    logger.stopSpinner(true, `Resume queued (${analysisId}).`);

    if (options.wait === false) {
        logger.info(`Running in the background. Follow it with ${chalk.bold('sra status --watch')}.`);
        if (options.json) logger.json({ analysisId, resumed: true, ...body });
        return;
    }

    logger.startSpinner('Following pipeline from checkpoint...');
    const outcome = await followAnalysis(analysisId, {
        onStage: (event) => logger.updateSpinner(describeStage(event))
    });

    if (outcome.status !== 'COMPLETED') {
        logger.stopSpinner(false, `Analysis ${outcome.status.toLowerCase()}.`);
        if (outcome.status === 'FAILED') {
            await reportFailure(analysisId);
            logger.info(`Checkpoints remain saved — retry or switch models with ${chalk.bold('sra resume --provider <name> --model <id>')}.`);
        }
        process.exitCode = 1;
        return;
    }

    logger.stopSpinner(true, 'Analysis complete.');
    const spec = await sync({ analysis: analysisId, json: options.json, emitJson: false });
    if (options.json && spec) {
        logger.json({ analysisId, formatId: spec.formatId, version: spec.version, features: spec.features.length });
    }
}
