import logger from '../../config/logger.js';
import { ORG_INCLUDED_PEOPLE } from '../../config/orgPlan.js';

const REQUEST_TIMEOUT_MS = 5000;
const FRONTEND_URL = () => (process.env.FRONTEND_URL || 'https://sra-xi.vercel.app').replace(/\/$/, '');

const DISALLOWED_FIELD_KEYS = new Set([
    'email',
    'useremail',
    'owneremail',
    'title',
    'document',
    'prompt',
    'content',
    'text',
    'apikey',
    'key',
    'secret',
    'token',
    'password'
]);

function sanitizeOpsFields(fields = {}) {
    const clean = {};
    for (const [rawKey, rawVal] of Object.entries(fields || {})) {
        const key = String(rawKey || '').trim();
        if (!key || DISALLOWED_FIELD_KEYS.has(key.toLowerCase())) continue;
        if (rawVal === undefined || rawVal === null) continue;
        clean[key] = typeof rawVal === 'number' || typeof rawVal === 'boolean'
            ? rawVal
            : String(rawVal).slice(0, 120);
    }
    return clean;
}

/** Classify by the parsed host, so a look-alike URL that merely contains the name gets the generic payload. */
export function webhookKind(webhookUrl) {
    let url;
    try {
        url = new URL(String(webhookUrl));
    } catch {
        return 'generic';
    }
    const host = url.hostname.toLowerCase();
    if ((host === 'discord.com' || host === 'discordapp.com') && url.pathname.startsWith('/api/webhooks')) {
        return 'discord';
    }
    if (host === 'hooks.slack.com') return 'slack';
    return 'generic';
}

function buildWebhookPayload(webhookUrl, { eventType, summary, fields }) {
    const webhook = webhookKind(webhookUrl);
    const lines = [
        `[SRA Ops] ${summary}`,
        ...Object.entries(fields).map(([k, v]) => `- ${k}: ${v}`),
        `Console: ${FRONTEND_URL()}/admin?tab=orgs`
    ];
    const messageText = lines.join('\n');

    if (webhook === 'discord') return { content: messageText };
    if (webhook === 'slack') return { text: messageText };
    return {
        eventType,
        summary,
        fields,
        adminUrl: `${FRONTEND_URL()}/admin?tab=orgs`,
        timestamp: new Date().toISOString()
    };
}

/**
 * Dispatches strictly non-PII, non-content operational notifications (Slack/Discord/JSON webhook
 * and optional Resend email) for org signups, billing activations, and payment failures.
 * Never throws so webhook/signup handlers cannot break if an external notifier is down.
 */
export async function notifyPlatformOps({
    eventType,
    summary,
    fields = {},
    fetchImpl = fetch
} = {}) {
    if (process.env.NODE_ENV === 'test' && !process.env.OPS_NOTIFIER_FORCE_TEST) {
        return { sentWebhook: false, sentEmail: false, skippedTest: true };
    }

    const safeFields = sanitizeOpsFields(fields);
    const webhookUrl = process.env.ADMIN_ALERT_WEBHOOK_URL?.trim() || null;
    const resendKey = process.env.RESEND_API_KEY?.trim() || null;
    const adminEmail = process.env.ADMIN_ALERT_EMAIL?.trim() || null;

    let sentWebhook = false;
    let sentEmail = false;

    if (webhookUrl) {
        try {
            const payload = buildWebhookPayload(webhookUrl, { eventType, summary, fields: safeFields });
            const res = await fetchImpl(webhookUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
            });
            sentWebhook = res.ok;
            if (!res.ok) {
                logger.warn({ msg: 'Platform ops webhook returned non-2xx', eventType, status: res.status });
            }
        } catch (err) {
            logger.warn({ msg: 'Platform ops webhook failed', eventType, error: err.message });
        }
    }

    if (resendKey && adminEmail) {
        try {
            const fromEmail = process.env.ADMIN_ALERT_FROM_EMAIL?.trim() || 'ops@sra.internal';
            const bodyLines = [
                summary,
                '',
                ...Object.entries(safeFields).map(([k, v]) => `${k}: ${v}`),
                '',
                `Open Org Setups: ${FRONTEND_URL()}/admin?tab=orgs`
            ].join('\n');
            const res = await fetchImpl('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${resendKey}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    from: fromEmail,
                    to: [adminEmail],
                    subject: `[SRA Ops] ${summary}`,
                    text: bodyLines
                }),
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
            });
            sentEmail = res.ok;
            if (!res.ok) {
                logger.warn({ msg: 'Platform ops email returned non-2xx', eventType, status: res.status });
            }
        } catch (err) {
            logger.warn({ msg: 'Platform ops email failed', eventType, error: err.message });
        }
    }

    return { sentWebhook, sentEmail };
}

/**
 * Dispatches an activation notice via Resend to an organization's chosen ops contact email
 * once a Super Admin marks their 24-48h setup as ACTIVE. Never throws if unconfigured.
 */
export async function notifyCustomerOrgActivated({
    toEmail,
    orgName,
    orgSlug,
    planTier = 'TRIAL',
    seatLimit = ORG_INCLUDED_PEOPLE,
    dedicatedTeiReady = false,
    fetchImpl = fetch
} = {}) {
    if (process.env.NODE_ENV === 'test' && !process.env.OPS_NOTIFIER_FORCE_TEST) {
        return { sent: false, skippedTest: true };
    }

    const cleanTo = typeof toEmail === 'string' ? toEmail.trim() : '';
    const resendKey = process.env.RESEND_API_KEY?.trim() || null;
    if (!cleanTo || !resendKey) {
        return { sent: false };
    }

    const fromEmail = process.env.ADMIN_ALERT_FROM_EMAIL?.trim() || 'ops@sra.internal';
    const workspaceUrl = `${FRONTEND_URL()}/org/${encodeURIComponent(String(orgSlug || ''))}`;
    const bodyLines = [
        `Your SRA organization workspace (${orgName || orgSlug}) is now active.`,
        '',
        `Plan tier: ${planTier}`,
        `Seat limit: ${seatLimit}`,
        `Semantic indexing: ${dedicatedTeiReady ? 'Dedicated indexing server ready' : 'Configured per organization settings'}`,
        '',
        'Next steps:',
        `1. Open your workspace: ${workspaceUrl}`,
        `2. Add your shared AI provider keys under ${workspaceUrl}/settings/keys`,
        `3. Manage servers, security, and templates under ${workspaceUrl}/settings`,
    ].join('\n');

    try {
        const res = await fetchImpl('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${resendKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                from: fromEmail,
                to: [cleanTo],
                subject: `[SRA] Your ${orgName || orgSlug} organization workspace is ready`,
                text: bodyLines
            }),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        if (!res.ok) {
            logger.warn({ msg: 'Customer activation email returned non-2xx', status: res.status, orgSlug });
            return { sent: false };
        }
        return { sent: true };
    } catch (err) {
        logger.warn({ msg: 'Customer activation email failed', error: err.message, orgSlug });
        return { sent: false };
    }
}
