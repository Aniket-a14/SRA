import { resolveAuth } from '../config/credentials.js';
import { resolveBackendUrl } from '../lib/url.js';
import fs from 'fs/promises';
import path from 'path';
import axios from 'axios';
import { api, describeError } from '../api/api-client.js';
import { configManager } from '../config/config-manager.js';
import { readSpec, specToDocFallback } from '../lib/spec.js';
import { getFallbackFormatSpec } from '../lib/formats.js';
import { extractCanonicalRequirements } from '../lib/contracts/requirements.js';
import { logger } from '../utils/logger.js';

export const SRA_PR_COMMENT_MARKER = '<!-- sra-pr-bot -->';
const VALID_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function sanitizeGitHubError(err, fallback = 'GitHub API request failed') {
    const status = err?.response?.status;
    const rawMsg = err?.response?.data?.message || err?.message || fallback;
    const cleanMsg = String(rawMsg).replace(/(Bearer\s+|token\s+|gh[pousr]_)[A-Za-z0-9._-]+/gi, '[REDACTED]');
    return status ? `GitHub API error (HTTP ${status}): ${cleanMsg}` : cleanMsg;
}

function assertValidRepo(repo) {
    if (!repo || !VALID_REPO_RE.test(repo)) {
        throw new Error('Specify a valid GitHub repository as owner/repo (e.g., --repo octocat/hello-world).');
    }
    return repo;
}

export const SRA_MANAGED_START = '<!-- sra-managed:start -->';
export const SRA_MANAGED_END = '<!-- sra-managed:end -->';

export function formatGitHubIssuePayload(req, { analysisId, version, existingBody = null } = {}) {
    const scopeId = analysisId || 'local';
    const tag = `[SRA:${req.reqId}]`;
    const syncMarker = `<!-- sra-sync:${scopeId}:${req.reqId} -->`;
    const title = `${tag} ${req.groupName}: ${req.text.slice(0, 72)}`;

    const checkedCriteria = new Set();
    let preservedNotes = '';
    if (typeof existingBody === 'string' && existingBody) {
        for (const m of existingBody.matchAll(/^- \[[xX]\]\s+(.+)$/gm)) {
            checkedCriteria.add(m[1].trim());
        }
        const startIdx = existingBody.indexOf(SRA_MANAGED_START);
        const endIdx = existingBody.indexOf(SRA_MANAGED_END);
        if (startIdx !== -1 && endIdx > startIdx) {
            const before = existingBody.slice(0, startIdx).trim();
            const after = existingBody.slice(endIdx + SRA_MANAGED_END.length).trim();
            preservedNotes = [before, after].filter(Boolean).join('\n\n');
        } else {
            preservedNotes = existingBody.trim();
        }
    }

    const managedBlock = [
        SRA_MANAGED_START,
        syncMarker,
        tag,
        '',
        `**Requirement ID**: \`${req.reqId}\``,
        `**Section**: ${req.sectionTitle} | **Priority**: ${req.priority || 'Medium'}`,
        `**Analysis**: \`${scopeId}\` (v${version || 1})`,
        '',
        '### Specification',
        req.text,
        ...(req.acceptanceCriteria?.length
            ? [
                '',
                '### Acceptance Criteria',
                ...req.acceptanceCriteria.map((ac) => `- [${checkedCriteria.has(ac.trim()) ? 'x' : ' '}] ${ac}`)
            ]
            : []),
        '',
        '---',
        '_Synced automatically via `@sra-srs/sra-cli`._',
        SRA_MANAGED_END
    ].join('\n');

    const body = preservedNotes ? `${managedBlock}\n\n${preservedNotes}` : managedBlock;
    return { title, body, labels: ['sra-requirement'] };
}

/**
 * Portable backlog export (`csv` for Jira/Linear Free, `markdown`, or `json`)
 * or direct two-way GitHub Issues + PR Bot sync using free `GITHUB_TOKEN`.
 *
 * @param {'export'|'sync'|'pr-comment'} [action='export']
 * @param {{ analysis?: string, format?: string, out?: string, repo?: string, pr?: string|number, dryRun?: boolean, json?: boolean }} [options]
 */
export async function issues(action = 'export', options = {}) {
    if (options.json !== undefined) logger.setJsonMode(options.json);
    const config = await configManager.load();
    const analysisId = options.analysis || config.analysisId;

    if (action === 'export') {
        const format = String(options.format || 'markdown').toLowerCase();
        let output;

        if (analysisId && !options.offline && (await resolveAuth(config, resolveBackendUrl(config))).token) {
            try {
                const res = await api.get(`/api/integrations/analyses/${analysisId}/work-items/export?format=${encodeURIComponent(format)}`);
                output = res?.data || res;
            } catch (err) {
                logger.debug(`Remote work-item export fell back to local spec: ${describeError(err)}`);
            }
        }

        if (!output) {
            const spec = await readSpec();
            if (analysisId && spec.analysisId !== analysisId && !options.offline) {
                logger.error(
                    `Could not export analysis ${analysisId} from backend, and local sra.spec.json belongs to ${spec.analysisId || 'none'}. Run "sra sync --analysis ${analysisId}" or pass --offline.`
                );
                process.exitCode = 1;
                return null;
            }
            const formatSpec = getFallbackFormatSpec(spec.formatId || 'ieee830');
            const reqs = extractCanonicalRequirements(specToDocFallback(spec, formatSpec), formatSpec);
            if (format === 'csv') {
                const escapeCell = (val) => {
                    const raw = String(val ?? '').replace(/\r?\n/g, ' ');
                    const safe = /^[=+\-@\t]/.test(raw.trimStart()) ? `'${raw}` : raw;
                    return `"${safe.replace(/"/g, '""')}"`;
                };
                const rows = [
                    'Key,Summary,Description,Section,Priority',
                    ...reqs.map((r) => [r.reqId, `[${r.reqId}] ${r.groupName}`, r.text, r.sectionTitle, r.priority || 'Medium']
                        .map(escapeCell).join(','))
                ];
                output = { analysisId: spec.analysisId, format: 'csv', count: reqs.length, content: `${rows.join('\n')}\n` };
            } else if (format === 'json') {
                output = { analysisId: spec.analysisId, format: 'json', count: reqs.length, items: reqs };
            } else {
                const md = [
                    `# ${spec.projectTitle || 'SRA'} Backlog`,
                    '',
                    ...reqs.map((r) => `## [${r.reqId}] ${r.groupName}\n\n${r.text}\n`)
                ];
                output = { analysisId: spec.analysisId, format: 'markdown', count: reqs.length, content: md.join('\n') };
            }
        }

        if (options.out) {
            const target = path.resolve(options.out);
            await fs.mkdir(path.dirname(target), { recursive: true });
            const serialized = typeof output.content === 'string' ? output.content : `${JSON.stringify(output, null, 2)}\n`;
            await fs.writeFile(target, serialized, 'utf8');
            logger.success(`Exported ${output.count} work item(s) (${format}) to ${path.relative(process.cwd(), target)}`);
        } else if (!options.json) {
            if (typeof output.content === 'string') {
                logger.raw(output.content);
            } else {
                logger.raw(`${JSON.stringify(output, null, 2)}\n`);
            }
        }
        if (options.json) logger.json(output);
        return output;
    }

    if (action === 'sync') {
        const repo = assertValidRepo(options.repo || process.env.GITHUB_REPOSITORY);
        const ghToken = process.env.GITHUB_TOKEN;
        const spec = await readSpec();
        if (analysisId && spec.analysisId !== analysisId) {
            logger.error(
                `Local sra.spec.json belongs to analysis ${spec.analysisId || 'none'}, not requested analysis ${analysisId}. Run "sra sync" first.`
            );
            process.exitCode = 1;
            return null;
        }
        const formatSpec = getFallbackFormatSpec(spec.formatId || 'ieee830');
        const reqs = extractCanonicalRequirements(specToDocFallback(spec, formatSpec), formatSpec);
        const syncScopeId = spec.analysisId || analysisId || 'local';

        if (options.dryRun) {
            const preview = reqs.map((r) => ({ reqId: r.reqId, ...formatGitHubIssuePayload(r, { analysisId: syncScopeId, version: spec.version }) }));
            logger.info(`[dry-run] Would sync ${preview.length} requirement issue(s) to ${repo}.`);
            if (options.json) logger.json({ repo, dryRun: true, count: preview.length, preview });
            return { repo, dryRun: true, preview };
        }

        if (!ghToken) {
            logger.error('GITHUB_TOKEN environment variable is required to sync issues (free repo token works).');
            process.exitCode = 1;
            return null;
        }

        const gh = axios.create({
            baseURL: 'https://api.github.com',
            headers: {
                Authorization: `Bearer ${ghToken}`,
                Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28'
            }
        });

        const existingByMarker = new Map();
        const existingByProvenance = new Map();
        const expectedProvenance = `**Analysis**: \`${syncScopeId}\``;
        const canonicalRepo = repo.toLowerCase();
        const syncedLinks = [];
        let page = 1;
        const maxPages = 50;
        let truncatedListing = false;
        try {
            while (page <= maxPages) {
                const { data: pageIssues } = await gh.get(`/repos/${repo}/issues?state=all&per_page=100&page=${page}`);
                const list = Array.isArray(pageIssues) ? pageIssues : [];
                for (const iss of list) {
                    if (iss?.pull_request) continue;
                    const body = String(iss.body || '');
                    const markerMatch = body.match(/<!--\s*sra-sync:([^:]+):([^\s>]+)\s*-->/);
                    if (markerMatch) {
                        existingByMarker.set(`${markerMatch[1]}:${markerMatch[2]}`, iss);
                        continue;
                    }
                    const titleMatch = String(iss.title || '').match(/\[SRA:([^\]]+)\]/);
                    if (titleMatch && body.includes(expectedProvenance) && !existingByProvenance.has(titleMatch[1])) {
                        existingByProvenance.set(titleMatch[1], iss);
                    }
                }
                if (list.length < 100) break;
                if (page === maxPages) {
                    truncatedListing = true;
                    break;
                }
                page += 1;
            }
            if (truncatedListing) {
                logger.error(`Aborted sync on ${repo}: existing GitHub issues exceed ${maxPages * 100} items; refusing partial discovery to avoid duplicate issues.`);
                process.exitCode = 1;
                return null;
            }

            for (const req of reqs) {
                const existing = existingByMarker.get(`${syncScopeId}:${req.reqId}`) || existingByProvenance.get(req.reqId);
                const payload = formatGitHubIssuePayload(req, {
                    analysisId: syncScopeId,
                    version: spec.version,
                    existingBody: existing?.body || null
                });
                let issueRes;
                if (existing) {
                    const { data } = await gh.patch(`/repos/${repo}/issues/${existing.number}`, {
                        title: payload.title,
                        body: payload.body
                    });
                    issueRes = data;
                } else {
                    const { data } = await gh.post(`/repos/${repo}/issues`, payload);
                    issueRes = data;
                }
                syncedLinks.push({
                    reqId: req.reqId,
                    provider: 'GITHUB',
                    externalId: `${canonicalRepo}#${issueRes.number}`,
                    externalUrl: issueRes.html_url,
                    state: String(issueRes.state || 'open').toUpperCase()
                });
            }
        } catch (ghErr) {
            logger.error(`Failed syncing GitHub issues for ${repo}`, sanitizeGitHubError(ghErr));
            process.exitCode = 1;
            return null;
        }

        const linkAnalysisId = spec.analysisId || analysisId;
        if (linkAnalysisId && (await resolveAuth(config, resolveBackendUrl(config))).token) {
            try {
                await api.post(`/api/integrations/analyses/${linkAnalysisId}/work-items/links`, { links: syncedLinks });
            } catch (linkErr) {
                logger.error(`Synced ${syncedLinks.length} GitHub issue(s), but failed registering work-item links on backend`, describeError(linkErr));
                process.exitCode = 1;
                return { repo, links: syncedLinks, partialFailure: true };
            }
        }

        logger.success(`Synced ${syncedLinks.length} requirement issue(s) with ${repo}.`);
        if (options.json) logger.json({ repo, count: syncedLinks.length, links: syncedLinks });
        return { repo, links: syncedLinks };
    }

    if (action === 'pr-comment') {
        const repo = assertValidRepo(options.repo || process.env.GITHUB_REPOSITORY);
        const prNumber = Number(options.pr);
        const ghToken = process.env.GITHUB_TOKEN;
        if (!Number.isInteger(prNumber) || prNumber <= 0) {
            throw new Error('Specify a valid pull request number with --pr <number>.');
        }
        const spec = await readSpec();
        const groups = spec.features || [];
        const countBy = (s) => groups.filter((g) => g.status === s).length;
        const body = [
            SRA_PR_COMMENT_MARKER,
            '### SRA Requirement Traceability Check',
            '',
            `- **Specification**: ${spec.projectTitle || spec.analysisId} (v${spec.version || 1})`,
            `- **Groups**: ${countBy('verified')} verified, ${countBy('partial')} partial, ${countBy('proposed')} proposed, ${countBy('failed')} missing, ${countBy('pending')} unlinked`,
            ...(spec.testCoverage
                ? [`- **Tests**: ${spec.testCoverage.implemented} implemented, ${spec.testCoverage.scaffolded} scaffolded (todo), ${spec.testCoverage.untested} untested`]
                : []),
            ''
        ].join('\n');

        if (options.dryRun) {
            if (options.json) logger.json({ repo, prNumber, body });
            else logger.raw(body);
            return { repo, prNumber, body };
        }

        if (!ghToken) {
            logger.error('GITHUB_TOKEN environment variable is required to comment on a PR.');
            process.exitCode = 1;
            return null;
        }

        const gh = axios.create({
            baseURL: 'https://api.github.com',
            headers: {
                Authorization: `Bearer ${ghToken}`,
                Accept: 'application/vnd.github+json',
                'X-GitHub-Api-Version': '2022-11-28'
            }
        });

        let prior = null;
        let commentPage = 1;
        try {
            while (commentPage <= 20) {
                const { data: comments } = await gh.get(`/repos/${repo}/issues/${prNumber}/comments?per_page=100&page=${commentPage}`);
                const list = Array.isArray(comments) ? comments : [];
                prior = list.find((c) => String(c.body || '').includes(SRA_PR_COMMENT_MARKER)) || null;
                if (prior || list.length < 100) break;
                commentPage += 1;
            }
            if (prior) {
                await gh.patch(`/repos/${repo}/issues/comments/${prior.id}`, { body });
            } else {
                await gh.post(`/repos/${repo}/issues/${prNumber}/comments`, { body });
            }
        } catch (ghErr) {
            logger.error(`Failed updating PR #${prNumber} comment in ${repo}`, sanitizeGitHubError(ghErr));
            process.exitCode = 1;
            return null;
        }
        logger.success(`Updated PR #${prNumber} traceability summary in ${repo}.`);
        return { repo, prNumber, updated: Boolean(prior) };
    }

    logger.error(`Unknown issues action "${action}". Use: export, sync, or pr-comment.`);
    process.exitCode = 1;
    return null;
}
