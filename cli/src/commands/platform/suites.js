import chalk from 'chalk';
import { logger } from '../../utils/logger.js';
import { requireCliProvider, SUPPORTED_PROVIDER_LIST } from '../../lib/providers.js';
import { done, field, get, post, print, route, SLOW, sub, table, truncate } from '../../lib/command-kit.js';

export function registerSuites(program) {
    const suites = program.command('suites').description('Validation document suites (URS to RTM)');

    sub(suites, 'list', 'List document suites', 'Could not list suites', async (options) => {
        const data = await get('/api/suites', { params: { organizationId: options.org, projectId: options.project } });
        print(options, data.suites, () => table(
            data.suites.map((s) => [s.id, truncate(s.name, 40), s.status]),
            ['ID', 'NAME', 'STATUS'],
            'No suites.'
        ));
    }, [['--org <id>', 'only this organization'], ['-p, --project <id>', 'only this project']]).alias('ls');

    sub(suites, 'create <name>', 'Create a suite', 'Could not create the suite', async (options, name) => {
        const { suite } = await post('/api/suites', {
            name,
            blueprintId: options.blueprint,
            organizationId: options.org,
            projectId: options.project,
            systemBrief: options.brief
        });
        done(options, suite, `Created suite ${suite.name} (${suite.id})`);
    }, [['--org <id>', 'owning organization'], ['-p, --project <id>', 'project to put documents in'], ['--brief <text>', 'what the system is'], ['--blueprint <id>', 'blueprint', 'gamp5-validation']]);

    sub(suites, 'show <id>', 'Show each document slot and its state', 'Could not read the suite', async (options, id) => {
        const { suite } = await get(route`/api/suites/${id}`);
        print(options, suite, () => {
            logger.raw(chalk.bold(suite.name));
            field('Id', suite.id);
            field('Suspect links', suite.suspectCount);
            table(
                (suite.slots || []).map((s) => [s.slotKey, truncate(s.label, 40), s.status, s.version ? `v${s.version}` : '—', s.analysisId || '—']),
                ['SLOT', 'DOCUMENT', 'STATUS', 'VER', 'ANALYSIS'],
                'No slots.'
            );
        });
    });

    sub(suites, 'generate <id> <slot>', 'Create the draft for one slot', 'Could not generate the document', async (options, id, slot) => {
        const result = await post(route`/api/suites/${id}/nodes/${slot}/generate`, {
            templateId: options.template, systemBriefOverride: options.brief,
            // AI generation runs on your own provider key, so it needs a provider and model.
            ...(options.model ? { mode: 'ai', modelProvider: requireCliProvider(options.provider || ''), modelName: options.model } : {})
        }, SLOW);
        done(options, result, `Created the ${slot} draft${result.analysis?.id ? ` (${result.analysis.id})` : ''}.`);
    }, [['-t, --template <id>', 'template to follow'], ['--brief <text>', 'replace the suite brief for this document'],
        ['--provider <name>', `provider for AI generation (with --model). Providers: ${SUPPORTED_PROVIDER_LIST}`], ['--model <id>', 'draft with AI on this model instead of a blank scaffold']]);

    sub(suites, 'traces <id>', 'List trace links between documents', 'Could not list trace links', async (options, id) => {
        const { traces } = await get(route`/api/suites/${id}/traces`);
        const shown = options.suspect ? traces.filter((t) => t.isSuspect) : traces;
        print(options, shown, () => table(
            shown.map((t) => [t.id, t.upstreamReqId, t.relationType, t.downstreamReqId, t.isSuspect ? chalk.yellow('suspect') : 'ok']),
            ['ID', 'FROM', 'RELATION', 'TO', 'STATE'],
            options.suspect ? 'No suspect links.' : 'No trace links.'
        ));
    }, [['--suspect', 'only links that need review']]);

    sub(suites, 'resolve <id> <traceId>', 'Mark a suspect link as reviewed', 'Could not update the link', async (options, id, traceId) => {
        const data = await post(route`/api/suites/${id}/traces/${traceId}/resolve`, { isSuspect: Boolean(options.suspect) });
        done(options, data, options.suspect ? 'Marked suspect.' : 'Marked reviewed.');
    }, [['--suspect', 'flag it again instead']]);
}
