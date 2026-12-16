import fs from 'fs/promises';
import path from 'path';
import chalk from 'chalk';
import { api, describeError } from '../api/api-client.js';
import { logger } from '../utils/logger.js';
import { configManager } from '../config/config-manager.js';
import { fetchFormats, DEFAULT_FORMAT_ID } from '../lib/formats.js';
import { followAnalysis, describeStage, reportFailure } from '../lib/progress.js';
import { buildGenerationSettings, normalizeCliProvider } from '../lib/providers.js';
import { fetchReconcileResult, printReconcileResult } from '../lib/reconcileOutput.js';
import { sync } from './sync.js';

const MAX_INPUT_CHARS = 50000;
const BINARY_INGEST_EXTS = new Set(['.pdf', '.docx', '.png', '.jpg', '.jpeg', '.webp']);

/** Read the requirement source: text/markdown, binary PDF/DOCX/image via `/api/analyze/ingest`, or stdin. */
async function readInput(source, projectId = null, settings = {}) {
    if (source && source !== '-') {
        const ext = path.extname(source).toLowerCase();
        if (BINARY_INGEST_EXTS.has(ext)) {
            const buf = await fs.readFile(source);
            const res = await api.post('/api/analyze/ingest', {
                filename: path.basename(source),
                base64Data: buf.toString('base64'),
                projectId: projectId || undefined,
                ...(settings.modelProvider ? { modelProvider: settings.modelProvider } : {}),
                ...(settings.modelName ? { modelName: settings.modelName } : {})
            });
            const artifact = res?.data || res;
            return {
                text: artifact?.promptReadyText || artifact?.extractedText || '',
                artifactIds: artifact?.artifactId ? [artifact.artifactId] : [],
                warnings: Array.isArray(artifact?.warnings) ? artifact.warnings : []
            };
        }
        return { text: await fs.readFile(source, 'utf-8'), artifactIds: [], warnings: [] };
    }

    if (process.stdin.isTTY) return { text: null, artifactIds: [], warnings: [] };

    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return { text: Buffer.concat(chunks).toString('utf-8'), artifactIds: [], warnings: [] };
}

/**
 * Start an analysis from local text — the CLI equivalent of the web app's composer.
 *
 * @param {string} [source] - file to read, or `-` for stdin
 * @param {{ format?: string, project?: string, provider?: string, model?: string,
 *           profile?: string, depth?: string, strictness?: string,
 *           wait?: boolean, json?: boolean }} [options]
 */
export async function analyze(source, options = {}) {
    logger.setJsonMode(options.json);

    let text;
    let artifactIds;
    let ingestWarnings;
    try {
        const loaded = await readInput(source, options.project, {
            modelProvider: options.provider ? (normalizeCliProvider(options.provider) || options.provider) : undefined,
            modelName: options.model
        });
        text = loaded.text;
        artifactIds = loaded.artifactIds || [];
        ingestWarnings = loaded.warnings || [];
    } catch (error) {
        logger.error(`Could not read ${source}`, error.message);
        process.exitCode = 1;
        return;
    }

    for (const warning of ingestWarnings) {
        logger.warn(warning);
    }

    if (!text || !text.trim()) {
        logger.error('No input. Pass a file path, or pipe text in: sra analyze requirements.md');
        process.exitCode = 1;
        return;
    }

    if (text.length > MAX_INPUT_CHARS) {
        // Checked here rather than letting the server 400: the message names the actual
        // numbers, which a generic validation error would not.
        logger.error(`Input is ${text.length} characters; the platform accepts at most ${MAX_INPUT_CHARS}.`);
        logger.info('Trim the input, or use `sra reverse` if this is a codebase rather than prose.');
        process.exitCode = 1;
        return;
    }

    const { formats, defaultFormatId } = await fetchFormats();
    let format = options.format || defaultFormatId || DEFAULT_FORMAT_ID;
    if (!formats.some(f => f.id === format)) {
        logger.warn(`Unknown format '${format}'. Available: ${formats.map(f => f.id).join(', ')}.`);
        format = defaultFormatId || DEFAULT_FORMAT_ID;
    }

    let settings;
    try {
        settings = buildGenerationSettings({
            format,
            profile: options.profile,
            provider: options.provider,
            model: options.model,
            depth: options.depth,
            strictness: options.strictness,
            fallback: options.fallback,
            reconcile: options.reconcile,
            quick: options.quick,
            maxTokens: options.maxTokens,
            geminiPlan: options.geminiPlan
        });
    } catch (error) {
        logger.error('Invalid generation options', error.message);
        process.exitCode = 1;
        return;
    }

    logger.startSpinner(`Queueing analysis (${format})...`);

    let job;
    try {
        const response = await api.post('/api/analyze', {
            text: text.trim(),
            projectId: options.project || undefined,
            ...(artifactIds.length > 0 ? { artifactIds } : {}),
            settings
        });
        job = response?.data || response;
    } catch (error) {
        logger.stopSpinner(false, 'Could not start the analysis');
        logger.error('The platform rejected the request', describeError(error));
        if (String(describeError(error)).includes('API key configured')) {
            logger.info('Add your provider key in Settings on the web app, then re-run.');
        }
        process.exitCode = 1;
        return;
    }

    const analysisId = job?.id || job?.jobId;
    if (!analysisId) {
        logger.stopSpinner(false, 'The platform did not return an analysis id.');
        process.exitCode = 1;
        return;
    }
    if (job?.status === 'FAILED') {
        logger.stopSpinner(false, 'Analysis could not be queued by the platform.');
        await reportFailure(analysisId);
        logger.info(`Checkpoints are kept — run ${chalk.bold('sra resume')} to retry queueing (${analysisId}).`);
        process.exitCode = 1;
        return;
    }

    logger.stopSpinner(true, `Analysis queued (${analysisId}).`);
    await configManager.save({ analysisId, projectId: options.project || null });

    if (job?.reuseFound) {
        logger.info(`Reuse candidate found (${job.reuseType}) — the pipeline will build on existing knowledge.`);
    }

    if (options.wait === false) {
        logger.info(`Running in the background. Follow it with ${chalk.bold('sra status --watch')}.`);
        if (options.json) logger.json({ analysisId, queued: true });
        return;
    }

    logger.startSpinner('Waiting for the pipeline...');
    const outcome = await followAnalysis(analysisId, {
        onStage: (event) => logger.updateSpinner(describeStage(event))
    });

    if (outcome.status !== 'COMPLETED') {
        logger.stopSpinner(false, `Analysis ${outcome.status.toLowerCase()}.`);
        if (outcome.status === 'FAILED') {
            await reportFailure(analysisId);
            logger.info(`Checkpoints are kept — run ${chalk.bold('sra resume')} (or ${chalk.bold('sra resume --provider <name> --model <id>')}) to continue.`);
        }
        process.exitCode = 1;
        return;
    }

    logger.stopSpinner(true, 'Specification generated.');
    const spec = await sync({ analysis: analysisId, json: options.json, emitJson: false });
    const reconcile = await fetchReconcileResult(analysisId);
    printReconcileResult(reconcile);

    if (options.json && spec) {
        logger.json({
            analysisId,
            formatId: spec.formatId,
            version: spec.version,
            features: spec.features.length,
            ...(reconcile ? { reconcile } : {})
        });
    }
}
