import crypto from 'crypto';
import prisma from '../config/prisma.js';
import { resolveFormatSpec } from '../formats/index.js';
import { extractCanonicalRequirements } from '../contracts/requirements.js';
import { assertAnalysisAccess } from '../utils/ownership.js';

export const SRA_PR_COMMENT_MARKER = '<!-- sra-pr-bot -->';

/**
 * Constant-time verification for GitHub `X-Hub-Signature-256`.
 */
export function verifyGitHubWebhookSignature({ rawBody, signatureHeader, secret }) {
    if (!secret || !signatureHeader || typeof signatureHeader !== 'string') return false;
    const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ''), 'utf8');
    const expected = `sha256=${crypto.createHmac('sha256', secret).update(bodyBuf).digest('hex')}`;
    const expectedBuf = Buffer.from(expected, 'utf8');
    const receivedBuf = Buffer.from(signatureHeader.trim(), 'utf8');
    if (expectedBuf.length !== receivedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Idempotent inbound GitHub webhook handler for issues & pull_request events.
 * Deduplicates deliveries via `lastWebhookDeliveryId` and never passes untrusted
 * webhook text to LLMs.
 */
export async function processGitHubWebhookEvent({ eventName, deliveryId, payload, client = prisma }) {
    const repoFullName = payload?.repository?.full_name;
    const action = String(payload?.action || '').toLowerCase();

    if (eventName === 'issues' && payload?.issue?.number) {
        const rawExternalId = `${repoFullName}#${payload.issue.number}`;
        const externalId = `${String(repoFullName || '').trim().toLowerCase()}#${payload.issue.number}`;
        const links = typeof client?.externalWorkItemLink?.findMany === 'function'
            ? await client.externalWorkItemLink.findMany({
                where: {
                    provider: 'GITHUB',
                    ...(externalId !== rawExternalId ? { externalId: { in: [externalId, rawExternalId] } } : { externalId })
                }
            })
            : [];

        const incomingUpdatedAtRaw = payload.issue.updated_at ? new Date(payload.issue.updated_at) : null;
        const incomingUpdatedMs = incomingUpdatedAtRaw && !Number.isNaN(incomingUpdatedAtRaw.getTime())
            ? incomingUpdatedAtRaw.getTime()
            : null;
        const nextState = payload.issue.state === 'closed' ? 'CLOSED' : 'OPEN';

        let updated = 0;
        for (const initialLink of links) {
            let link = initialLink;
            for (let attempt = 0; attempt < 2 && link; attempt += 1) {
                if (deliveryId && link.lastWebhookDeliveryId === deliveryId) break;
                const prevUpdatedMs = link.metadata?.lastExternalUpdatedAt
                    ? new Date(link.metadata.lastExternalUpdatedAt).getTime()
                    : null;
                if (incomingUpdatedMs !== null && prevUpdatedMs !== null && !Number.isNaN(prevUpdatedMs) && incomingUpdatedMs < prevUpdatedMs) {
                    break;
                }
                const nextMeta = {
                    ...(link.metadata || {}),
                    lastAction: action,
                    ...(incomingUpdatedMs !== null ? { lastExternalUpdatedAt: new Date(incomingUpdatedMs).toISOString() } : {})
                };
                if (typeof client.externalWorkItemLink?.updateMany === 'function') {
                    const res = await client.externalWorkItemLink.updateMany({
                        where: {
                            id: link.id,
                            lastWebhookDeliveryId: link.lastWebhookDeliveryId ?? null
                        },
                        data: {
                            state: nextState,
                            lastWebhookDeliveryId: deliveryId || link.lastWebhookDeliveryId,
                            metadata: nextMeta
                        }
                    });
                    if (res?.count) {
                        updated += 1;
                        break;
                    }
                    if (typeof client.externalWorkItemLink?.findUnique === 'function') {
                        link = await client.externalWorkItemLink.findUnique({ where: { id: link.id } });
                        continue;
                    }
                    break;
                }
                await client.externalWorkItemLink.update({
                    where: { id: link.id },
                    data: {
                        state: nextState,
                        lastWebhookDeliveryId: deliveryId || link.lastWebhookDeliveryId,
                        metadata: nextMeta
                    }
                });
                updated += 1;
                break;
            }
        }
        return { handled: true, eventName, externalId, updated };
    }

    if (eventName === 'pull_request' && payload?.pull_request?.number) {
        const externalId = `${repoFullName}#${payload.pull_request.number}`;
        const prState = payload.pull_request.merged
            ? 'MERGED'
            : (payload.pull_request.state === 'closed' ? 'CLOSED' : 'OPEN');

        // Look up any linked work items closing via PR body tags `[SRA:<reqId>]` cleanly
        const bodyText = String(payload.pull_request.body || '');
        const tagMatches = [...bodyText.matchAll(/\[SRA:([A-Za-z0-9._-]+)\]/gi)].map((m) => m[1]);
        return {
            handled: true,
            eventName,
            externalId,
            prState,
            referencedReqIds: [...new Set(tagMatches)]
        };
    }

    return { handled: false, eventName };
}

export const escapeCsv = (val) => {
    const raw = String(val ?? '').replace(/\r?\n/g, ' ');
    // Neutralize CSV formula injection in Excel/Sheets/Calc before quoting
    const safe = /^[=+\-@\t]/.test(raw.trimStart()) ? `'${raw}` : raw;
    return /[",]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/**
 * Portable zero-SaaS export for GitHub Issues, Linear CSV, Jira CSV, or generic webhook payloads.
 */
export async function exportPortableWorkItems({ analysisId, userId, format = 'markdown' }) {
    const { analysis } = await assertAnalysisAccess(analysisId, userId, 'VIEWER');
    const doc = analysis.resultJson || {};
    const spec = resolveFormatSpec(doc);
    const formatId = spec.id;
    const reqs = extractCanonicalRequirements(doc, spec);
    const title = analysis.title || doc.projectTitle || 'Specification';

    const items = reqs.map((req) => ({
        reqId: req.reqId,
        // `[SRA:<id>]` is what the webhook and `sra issues` match on; a bare `[<id>]` is invisible to both.
        title: `[SRA:${req.reqId}] ${req.groupName}: ${req.text.slice(0, 72)}`,
        description: req.text,
        section: req.sectionTitle,
        priority: req.priority || 'Medium',
        acceptanceCriteria: req.acceptanceCriteria,
        labels: ['sra-requirement', req.category, formatId]
    }));

    const fmt = String(format || 'markdown').toLowerCase();
    if (fmt === 'csv') {
        const rows = [
            ['Key', 'Summary', 'Description', 'Section', 'Priority', 'Labels'].join(','),
            ...items.map((it) => [
                escapeCsv(it.reqId),
                escapeCsv(it.title),
                escapeCsv(it.description),
                escapeCsv(it.section),
                escapeCsv(it.priority),
                escapeCsv(it.labels.join(';'))
            ].join(','))
        ];
        return { analysisId, format: 'csv', count: items.length, content: `${rows.join('\n')}\n` };
    }

    if (fmt === 'markdown') {
        const md = [
            `# ${title} — Portable Issue Backlog`,
            '',
            ...items.map((it) => [
                `## ${it.title}`,
                `- **Requirement ID**: \`${it.reqId}\``,
                `- **Section**: ${it.section} | **Priority**: ${it.priority}`,
                `- **Labels**: ${it.labels.join(', ')}`,
                '',
                it.description,
                ''
            ].join('\n'))
        ];
        return { analysisId, format: 'markdown', count: items.length, content: md.join('\n') };
    }

    return { analysisId, format: 'json', count: items.length, items };
}

/**
 * Format deterministic, single-comment-upsert PR summary body for GitHub PR bot.
 */
export function formatPrBotComment({ analysisId, version, baselineState = 'DRAFT', summary = {} }) {
    return [
        SRA_PR_COMMENT_MARKER,
        '### SRA Requirement Traceability Check',
        '',
        `- **Analysis**: \`${analysisId}\` (v${version}) | **Baseline**: \`${baselineState}\``,
        `- **Groups**: ${summary.verified ?? 0} verified, ${summary.partial ?? 0} partial, ${summary.proposed ?? 0} proposed, ${summary.failed ?? 0} missing, ${summary.pending ?? 0} unlinked`,
        ...(summary.testCoverage
            ? [`- **Test Tags**: ${summary.testCoverage.implemented ?? 0} implemented, ${summary.testCoverage.scaffolded ?? 0} scaffolded (todo), ${summary.testCoverage.untested ?? 0} untested`]
            : []),
        '',
        'Generated using zero-cost `GITHUB_TOKEN` + `@sra-srs/sra-cli`.'
    ].join('\n');
}
