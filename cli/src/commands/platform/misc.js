import chalk from 'chalk';
import { logger } from '../../utils/logger.js';
import { configManager } from '../../config/config-manager.js';
import { credentialsPath, resolveAuth } from '../../config/credentials.js';
import { resolveBackendUrl } from '../../lib/url.js';
import { SUPPORTED_PROVIDER_LIST } from '../../lib/providers.js';
import {
    confirm, del, done, field, get, post, print, put, route, secret, SLOW, sub, table, truncate, upper
} from '../../lib/command-kit.js';
import { completionScript } from '../../lib/completion.js';

export function registerProviderKeys(providers) {
    const add = (name, description) => sub(providers, `${name} <provider>`, description, 'Could not save the key', async (options, provider) => {
        const apiKey = await secret(`${upper(provider)} API key:`);
        const saved = await put('/api/settings/provider-keys', { provider: upper(provider), apiKey, label: options.label }, SLOW);
        done(options, saved, `${upper(provider)} key saved.`);
    }, [['--label <text>', `name for the key. Providers: ${SUPPORTED_PROVIDER_LIST}`]]);
    add('add', 'Save your key for a provider, read from a prompt or stdin (needs --admin login)');

    sub(providers, 'verify <provider>', 'Check a key without saving it (needs --admin login)', 'The key did not verify', async (options, provider) => {
        const apiKey = await secret(`${upper(provider)} API key:`);
        const result = await post('/api/settings/provider-keys/verify', { provider: upper(provider), apiKey }, SLOW);
        done(options, result, `The key works. ${result.models?.length ?? 0} models available.`);
    });
    sub(providers, 'refresh <provider>', 'Re-read the models a saved key can use (needs --admin login)', 'Could not refresh', async (options, provider) => {
        done(options, await post(route`/api/settings/provider-keys/${upper(provider)}/refresh`, {}, SLOW), 'Models refreshed.');
    });
    sub(providers, 'remove <provider>', 'Delete a saved key (needs --admin login)', 'Could not remove the key', async (options, provider) => {
        await confirm(`Remove your ${upper(provider)} key?`, options);
        done(options, await del(route`/api/settings/provider-keys/${upper(provider)}`), 'Key removed.');
    }, [['-y, --yes', 'skip the confirmation']]);
}

export function registerMisc(program) {
    sub(program, 'search <query>', 'Search your analyses, projects and knowledge base', 'Search failed', async (options, query) => {
        const { results } = await get('/api/search', { params: { q: query } });
        print(options, results, () => {
            table((results.analyses || []).map((a) => [a.id, `v${a.version}`, truncate(a.title || 'Untitled'), a.projectName || '—']), ['ANALYSIS', 'VER', 'TITLE', 'PROJECT'], 'No matching analyses.');
            if (results.projects?.length) table(results.projects.map((p) => [p.id, truncate(p.name)]), ['PROJECT', 'NAME']);
            if (results.knowledgeChunks?.length) {
                table(results.knowledgeChunks.map((c) => [c.type, truncate((c.tags || []).join(' · '), 70), c.sourceAnalysisId || '—']), ['KIND', 'ABOUT', 'FROM ANALYSIS']);
            }
        });
    });

    sub(program, 'usage', 'Show model calls, tokens and estimated cost', 'Could not read usage', async (options) => {
        const data = await get('/api/telemetry/usage', { params: { days: options.days, projectId: options.project } });
        print(options, data, () => {
            logger.raw(chalk.bold(`Last ${data.days} days`));
            field('Calls', data.totals.calls);
            field('Tokens in', data.totals.inputTokens.toLocaleString('en-US'));
            field('Tokens out', data.totals.outputTokens.toLocaleString('en-US'));
            field('Est. cost', `$${data.totals.estimatedCostUsd.toFixed(4)}`);
            table(
                (data.byModel || []).map((m) => [m.provider, m.modelName, m.calls, `$${m.estimatedCostUsd.toFixed(4)}`]),
                ['PROVIDER', 'MODEL', 'CALLS', 'EST. COST'],
                'No model calls in this period.'
            );
            if (data.costDisclaimer) logger.info(data.costDisclaimer);
        });
    }, [['--days <n>', 'period', '30'], ['-p, --project <id>', 'only this project']]);

    const config = program.command('config').description('Inspect the local setup');
    sub(config, 'show', 'Show the settings in effect, without secrets', 'Could not read the settings', async (options) => {
        const local = await configManager.load();
        const backendUrl = resolveBackendUrl(local);
        const { source } = await resolveAuth(local, backendUrl);
        const data = {
            backendUrl,
            analysisId: local.analysisId || null,
            projectConfig: (await configManager.exists()) ? configManager.configPath : null,
            credentialSource: source || null,
            credentialFile: credentialsPath()
        };
        print(options, data, () => {
            field('Platform', data.backendUrl);
            field('Analysis', data.analysisId || 'not linked');
            field('Config file', data.projectConfig || 'none in this folder');
            field('Signed in', source ? `yes, from ${source === 'env' ? 'the environment' : source === 'project' ? 'sra.config.json' : data.credentialFile}` : 'no');
        });
    });

    program.command('completion <shell>')
        .description('Print a tab-completion script for bash, zsh or fish')
        .action((shell) => {
            try {
                process.stdout.write(completionScript(program, shell));
            } catch (error) {
                logger.error('Could not build completion', error.message);
                process.exitCode = 1;
            }
        });
}
