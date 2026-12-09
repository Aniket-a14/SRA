import logger from '../../config/logger.js';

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

function buildWebhookPayload(webhookUrl, { eventType, summary, fields }) {
    const lower = webhookUrl.toLowerCase();
    const lines = [
        `[SRA Ops] ${summary}`,
        ...Object.entries(fields).map(([k, v]) => `- ${k}: ${v}`),
        `Console: ${FRONTEND_URL()}/admin?tab=orgs`
    ];
    const messageText = lines.join('\n');

    if (lower.includes('discord.com/api/webhooks') || lower.includes('discordapp.com/api/webhooks')) {
        return { content: messageText };
    }
    if (lower.includes('hooks.slack.com')) {
        return { text: messageText };
    }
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
