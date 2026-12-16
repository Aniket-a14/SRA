import chalk from 'chalk';
import { api, describeError } from '../api/api-client.js';
import { logger } from '../utils/logger.js';
import { lastFourOnly } from '../lib/mask.js';

/**
 * List configured BYOK provider keys, their discovered models, and live quota status.
 * Lets CLI users verify keys and pick exact `--provider` / `--model` ids before running
 * `sra analyze`, `sra reverse`, or `sra resume`.
 *
 * @param {{ json?: boolean, org?: string }} [options]
 */
export async function providers(options = {}) {
    logger.setJsonMode(options.json);

    let keysResponse;
    try {
        keysResponse = await api.get('/api/settings/provider-keys', options.org ? { params: { organizationId: options.org } } : undefined);
    } catch (error) {
        logger.error('Could not fetch provider keys', describeError(error));
        process.exitCode = 1;
        return;
    }

    const keys = Array.isArray(keysResponse?.data || keysResponse)
        ? (keysResponse?.data || keysResponse)
        : [];

    let quotaByKey = {};
    try {
        const quotaResponse = await api.get('/api/settings/model-quota');
        const rows = quotaResponse?.data || quotaResponse;
        if (Array.isArray(rows)) {
            for (const row of rows) {
                quotaByKey[`${row.provider}:${row.modelName}`] = row;
            }
        } else if (rows && typeof rows === 'object') {
            quotaByKey = rows;
        }
    } catch {
        // Quota summary is advisory; keep working if only key discovery is available.
    }

    const normalized = keys.map((k) => {
        const models = Array.isArray(k.availableModels) ? k.availableModels : [];
        return {
            provider: k.provider,
            isActive: Boolean(k.isActive),
            maskedKey: lastFourOnly(k.maskedKey),
            label: k.label || null,
            models: models.map((m) => {
                const quota = quotaByKey[`${k.provider}:${m.id}`];
                return {
                    id: m.id,
                    label: m.label || m.id,
                    ...(m.inputTokenLimit ? { inputTokenLimit: m.inputTokenLimit } : {}),
                    ...(m.outputTokenLimit ? { outputTokenLimit: m.outputTokenLimit } : {}),
                    ...(quota ? {
                        isExhausted: Boolean(quota.isExhausted),
                        requestsRemaining: quota.requestsRemaining ?? null,
                        tokensRemaining: quota.tokensRemaining ?? null
                    } : {})
                };
            })
        };
    });

    if (options.json) {
        logger.json({ providers: normalized });
        return;
    }

    if (normalized.length === 0) {
        logger.warn('No AI provider keys configured on your account.');
        logger.info('Add a key in the web app under Settings -> AI Provider Keys (Gemini, OpenAI, Claude, Grok, or Groq).');
        return;
    }

    logger.raw('');
    for (const entry of normalized) {
        const badge = entry.isActive ? chalk.green('active') : chalk.yellow('inactive');
        const label = entry.label ? chalk.gray(` · ${entry.label}`) : '';
        logger.raw(`${chalk.bold(entry.provider)} ${chalk.gray(`(${entry.maskedKey})`)} [${badge}]${label}`);

        if (entry.models.length === 0) {
            logger.raw(`  ${chalk.gray('No discovered models yet — refresh this key in Settings.')}`);
            logger.raw('');
            continue;
        }

        const rows = entry.models.map((m) => {
            const limits = [];
            if (m.inputTokenLimit) limits.push(`ctx ${m.inputTokenLimit.toLocaleString()}`);
            if (m.outputTokenLimit) limits.push(`out ${m.outputTokenLimit.toLocaleString()}`);
            let quotaText = chalk.gray('—');
            if (m.isExhausted) quotaText = chalk.red('exhausted');
            else if (m.tokensRemaining !== null && m.tokensRemaining !== undefined) quotaText = `${m.tokensRemaining.toLocaleString()} tok left`;
            else if (m.requestsRemaining !== null && m.requestsRemaining !== undefined) quotaText = `${m.requestsRemaining} req left`;
            return [`  ${m.id}`, limits.join(', ') || '—', quotaText];
        });
        logger.table(rows);
        logger.raw('');
    }
}
