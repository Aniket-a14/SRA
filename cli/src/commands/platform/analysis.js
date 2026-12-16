import chalk from 'chalk';
import { logger } from '../../utils/logger.js';
import {
    analysisId, confirm, day, del, done, field, get, patch, post, print, route, SLOW, sub, table, truncate
} from '../../lib/command-kit.js';

const YES = ['-y, --yes', 'skip the confirmation'];
const ANALYSIS = ['-a, --analysis <id>', 'analysis id (default: the linked one)'];

const newVersion = (options, result, verb) =>
    done(options, result, `${verb}: version ${result.version} is ${result.id}. Run \`sra sync -a ${result.id}\` to use it here.`);

function registerDocument(program) {
    const analysis = program.command('analysis').description('Work with one analysis: history, versions, changes, finalise');

    sub(analysis, 'show [id]', 'Show an analysis', 'Could not read the analysis', async (options, id) => {
        const a = await get(route`/api/analyze/${await analysisId(id)}`);
        print(options, a, () => {
            logger.raw(chalk.bold(a.title || a.projectTitle || 'Untitled'));
            field('Id', a.id);
            field('Version', a.version);
            field('Status', a.status);
            field('Format', a.formatName || a.formatId);
            field('Quality', a.qualityAudit?.score !== undefined ? `${a.qualityAudit.score}` : undefined);
            field('Finalised', a.isFinalized ? 'yes' : 'no');
            field('Your role', a.myRole);
        });
    });

    sub(analysis, 'history [id]', 'List every version of a document', 'Could not read the history', async (options, id) => {
        const current = await get(route`/api/analyze/${await analysisId(id)}`);
        const versions = await get(route`/api/analyze/history/${current.rootId || current.id}`);
        print(options, versions, () => table(
            versions.map((v) => [v.id, `v${v.version}`, truncate(v.title || 'Untitled'), v.metadata?.trigger || '—', day(v.createdAt)]),
            ['ID', 'VER', 'TITLE', 'MADE BY', 'CREATED'],
            'No versions.'
        ));
    });

    sub(analysis, 'diff <from> <to>', 'Show what changed between two versions', 'Could not compare the versions', async (options, from, to) => {
        const diff = await get(route`/api/analyze/diff/${from}/${to}`);
        print(options, diff, () => {
            const changed = Object.keys(diff || {}).filter((k) => k !== 'diff');
            if (changed.length === 0) logger.info('The two versions are the same.');
            else changed.forEach((k) => logger.raw(`${chalk.yellow('changed')}  ${k}`));
            if (changed.length) logger.info('Use --json for the full before and after.');
        });
    });

    sub(analysis, 'delete <id>', 'Delete an analysis (needs --admin login)', 'Could not delete the analysis', async (options, id) => {
        await confirm(`Delete analysis ${id}?`, options);
        done(options, await del(route`/api/analyze/${id}`), 'Analysis deleted.');
    }, [YES]);

    sub(analysis, 'finalize [id]', 'Finalise a version and add it to the knowledge base', 'Could not finalise', async (options, id) => {
        const target = await analysisId(id);
        await confirm(`Finalise ${target}? A finalised version cannot be edited.`, options);
        const result = await post(route`/api/analyze/${target}/finalize`, {}, SLOW);
        done(options, result, 'Finalised.');
    }, [YES]);

    sub(analysis, 'regenerate [id]', 'Make a new version from improvement notes', 'Could not regenerate', async (options, id) => {
        if (!options.notes) throw new Error('Say what to improve with --notes.');
        const result = await post(route`/api/analyze/${await analysisId(id)}/regenerate`, { improvementNotes: options.notes }, SLOW);
        newVersion(options, result, 'Regenerated');
    }, [['-n, --notes <text>', 'what to improve']]);

    sub(analysis, 'evolve [id]', 'Apply a change request, keeping unaffected requirements', 'Could not apply the change', async (options, id) => {
        if (!options.change) throw new Error('Describe the change with --change.');
        const result = await post(route`/api/analyze/${await analysisId(id)}/evolve`, { changeRequest: options.change, dryRun: Boolean(options.dryRun) }, SLOW);
        print(options, result, () => {
            const ids = result.idPreservationReport;
            const kept = ids ? ` ${ids.preservedCount} of ${ids.sourceCount} requirement ids kept.` : '';
            if (result.preview) logger.info(`Preview only, nothing was saved.${kept} Use --json to read the result.`);
            else logger.success(`Version ${result.analysis.version} created (${result.analysis.id}).${kept}`);
        });
    }, [['-c, --change <text>', 'the change request'], ['--dry-run', 'preview without saving']]);

    sub(analysis, 'validate [id]', 'Check a draft brief before generating from it', 'Could not validate', async (options, id) => {
        const result = await post(route`/api/analyze/${await analysisId(id)}/validate`, {}, SLOW);
        const verdict = result.metadata?.validationResult;
        print(options, result, () => {
            logger.info(`Result: ${verdict?.validation_status || result.metadata?.status || 'unknown'}`);
            (verdict?.issues || []).forEach((issue) => logger.raw(`  ${issue.id ? `${issue.id}  ` : ''}[${issue.severity || '?'}] ${issue.description || issue.message || issue.title}`));
        });
        if (verdict && verdict.validation_status !== 'PASS') process.exitCode = 1;
    });

    sub(analysis, 'auto-fix <issueId>', 'Let the model fix one validation issue', 'Could not fix the issue', async (options, issueId) => {
        const result = await post(route`/api/analyze/${await analysisId(options.analysis)}/auto-fix`, { issueId }, SLOW);
        done(options, result, 'Issue fixed.');
    }, [ANALYSIS]);

    sub(analysis, 'chat <message>', 'Ask about, or ask to change, the document', 'Chat failed', async (options, message) => {
        const result = await post(route`/api/analyze/${await analysisId(options.analysis)}/chat`, { message }, SLOW);
        print(options, result, () => {
            logger.raw(result.reply);
            if (result.newAnalysisId) logger.info(`The change was saved as a new version: ${result.newAnalysisId}`);
        });
    }, [ANALYSIS]);

    sub(analysis, 'chat-history [id]', 'Show the conversation about a document', 'Could not read the conversation', async (options, id) => {
        const messages = await get(route`/api/analyze/${await analysisId(id)}/chat`);
        print(options, messages, () => {
            if (messages.length === 0) logger.info('No messages yet.');
            messages.forEach((m) => logger.raw(`${chalk.bold(m.role === 'assistant' ? 'SRA' : 'You')}: ${m.content}\n`));
        });
    });
}

function registerBaseline(program) {
    const baseline = program.command('baseline').description('Review and approve a version');

    sub(baseline, 'status [id]', 'Show the approval state', 'Could not read the baseline', async (options, id) => {
        const data = await get(route`/api/analyze/${await analysisId(id)}/baseline`);
        print(options, data, () => {
            field('State', data.state);
            field('Version', data.version);
            field('Approved', data.approvedAt ? day(data.approvedAt) : undefined);
            field('Unchanged', data.contentHash ? (data.hashMatchesCurrent ? 'yes' : 'no, edited since submission') : undefined);
            table((data.events || []).map((e) => [day(e.createdAt), e.action, e.toState, truncate(e.notes || '')]), ['DATE', 'ACTION', 'STATE', 'NOTES'], 'Never submitted.');
        });
    });

    sub(baseline, 'submit [id]', 'Send a version for review', 'Could not submit', async (options, id) => {
        const data = await post(route`/api/analyze/${await analysisId(id)}/baseline/submit`, { notes: options.notes });
        done(options, data, 'Submitted for review.');
    }, [['-n, --notes <text>', 'note for the reviewer']]);

    const review = (name, decision, description, success) => sub(baseline, `${name} [id]`, description, 'Could not record the review', async (options, id) => {
        const data = await post(route`/api/analyze/${await analysisId(id)}/baseline/review`, { decision, notes: options.notes });
        done(options, data, success);
    }, [['-n, --notes <text>', 'reason']]);
    review('approve', 'APPROVE', 'Approve a submitted version', 'Approved.');
    review('request-changes', 'REQUEST_CHANGES', 'Send it back with changes', 'Changes requested.');
    review('reopen', 'REOPEN', 'Reopen an approved version', 'Reopened.');
}

function registerComments(program) {
    const comments = program.command('comments').description('Read and write review comments');
    const target = async (options) => route`/api/collab/${await analysisId(options.analysis)}/comments`;

    sub(comments, 'list', 'List comment threads', 'Could not list comments', async (options) => {
        const data = await get(await target(options));
        print(options, data, () => {
            if (data.comments.length === 0) logger.info('No comments.');
            data.comments.forEach((c) => {
                logger.raw(`${chalk.bold(c.sectionId)}  ${c.status}  ${chalk.gray(c.id)}`);
                [c, ...(c.replies || [])].forEach((entry) => logger.raw(`  ${entry.authorName}: ${entry.body}`));
            });
        });
    }, [ANALYSIS]);

    sub(comments, 'add <text>', 'Comment on a section', 'Could not add the comment', async (options, text) => {
        if (!options.section) throw new Error('Name the section with --section.');
        const data = await post(await target(options), { sectionId: options.section, body: text, parentId: options.replyTo });
        done(options, data, `Comment added (${data.comment.id}).`);
    }, [ANALYSIS, ['-s, --section <id>', 'section id, for example introduction'], ['--reply-to <commentId>', 'reply in a thread']]);

    const setStatus = (name, status, success) => sub(comments, `${name} <commentId>`, `${success.slice(0, -1)} a thread`, 'Could not update the comment', async (options, commentId) => {
        const base = await target(options);
        done(options, await patch(`${base}/${encodeURIComponent(commentId)}`, { status }), success);
    }, [ANALYSIS]);
    setStatus('resolve', 'RESOLVED', 'Resolved.');
    setStatus('reopen', 'OPEN', 'Reopened.');

    sub(comments, 'delete <commentId>', 'Delete a comment', 'Could not delete the comment', async (options, commentId) => {
        await confirm('Delete this comment?', options);
        const base = await target(options);
        done(options, await del(`${base}/${encodeURIComponent(commentId)}`), 'Comment deleted.');
    }, [ANALYSIS, YES]);
}

export function registerAnalysis(program) {
    registerDocument(program);
    registerBaseline(program);
    registerComments(program);
}
