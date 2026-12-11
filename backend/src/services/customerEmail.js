import logger from '../config/logger.js';
import { SUPPORT_EMAIL } from '../utils/contact.js';

const REQUEST_TIMEOUT_MS = 5000;
const FRONTEND_URL = () => (process.env.FRONTEND_URL || 'https://sra-xi.vercel.app').replace(/\/$/, '');

/**
 * Sends one plain-text email to a customer through Resend. Never throws: it returns what happened so
 * the caller can say so ("sent", or why not) instead of failing the work that triggered it.
 */
export async function sendCustomerEmail({ to, subject, text, fetchImpl = fetch } = {}) {
    if (process.env.NODE_ENV === 'test' && !process.env.OPS_NOTIFIER_FORCE_TEST) {
        return { sent: false, reason: 'test' };
    }
    const cleanTo = typeof to === 'string' ? to.trim() : '';
    if (!cleanTo || !cleanTo.includes('@')) return { sent: false, reason: 'no_recipient' };
    const resendKey = process.env.RESEND_API_KEY?.trim();
    if (!resendKey) return { sent: false, reason: 'not_configured' };

    try {
        const res = await fetchImpl('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                from: process.env.ADMIN_ALERT_FROM_EMAIL?.trim() || 'ops@sra.internal',
                to: [cleanTo],
                subject,
                text,
                reply_to: SUPPORT_EMAIL
            }),
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        if (!res.ok) {
            logger.warn({ msg: 'Customer email returned non-2xx', status: res.status, subject });
            return { sent: false, reason: 'provider_error' };
        }
        return { sent: true };
    } catch (err) {
        logger.warn({ msg: 'Customer email failed', error: err.message, subject });
        return { sent: false, reason: 'provider_error' };
    }
}

const REGION_LABELS = { US: 'US', INDIA: 'India', EU: 'EU', APAC: 'Asia-Pacific' };

const formatDay = (value) => {
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime())
        ? null
        : new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(d);
};

const footer = `Questions? Reply to this email or write to ${SUPPORT_EMAIL}.`;

/** Short confirmation for a plan our team set up by hand. Says only what was set up, never a price. */
export function setUpByHandEmail({ kind, orgSlug = null, people = null, billingCycle = null, serverRegion = null, serverReady = false, paidThrough = null, extraSeats = null } = {}) {
    const lines = [];
    if (kind === 'org') {
        lines.push(`Your SRA Organization workspace${orgSlug ? ` (${orgSlug})` : ''} is set up.`, '');
        if (people) lines.push(`People: ${people}`);
        if (billingCycle) lines.push(`Billing: ${billingCycle}`);
        if (serverRegion) {
            const label = REGION_LABELS[serverRegion] || serverRegion;
            lines.push(`Dedicated indexing server: ${label}, ${serverReady ? 'set up' : 'our team is setting it up and will tell you when it is ready'}`);
        }
        if (orgSlug) lines.push('', `Open your workspace: ${FRONTEND_URL()}/org/${encodeURIComponent(orgSlug)}`);
        lines.push('', footer);
        return { subject: 'Your SRA Organization workspace is set up', text: lines.join('\n') };
    }
    lines.push('Your SRA Team plan is set up.', '');
    lines.push(`People who write and edit: ${5 + (Number(extraSeats) || 0)}`);
    const until = paidThrough ? formatDay(paidThrough) : null;
    lines.push(until ? `Paid through: ${until}` : 'Your plan has no end date.');
    lines.push('', `Sign in: ${FRONTEND_URL()}`, '', footer);
    return { subject: 'Your SRA Team plan is set up', text: lines.join('\n') };
}

/** Day 5 ('TRIAL_2_DAYS') and day 7 ('TRIAL_LAST_DAY') reminders to the owner of an organization on trial. */
export function trialReminderEmail({ kind, orgName = null, orgSlug = null, endsAt = null } = {}) {
    const name = orgName || orgSlug || 'your organization';
    const ends = endsAt ? formatDay(endsAt) : null;
    const billingUrl = orgSlug ? `${FRONTEND_URL()}/org/${encodeURIComponent(orgSlug)}/settings#billing` : FRONTEND_URL();
    const lastDay = kind === 'TRIAL_LAST_DAY';
    const lines = [
        lastDay
            ? `Today is the last day of your SRA trial for ${name}${ends ? ` (it ends on ${ends})` : ''}.`
            : `Your 7-day SRA trial for ${name} ends in 2 days${ends ? `, on ${ends}` : ''}.`,
        '',
        'Your documents stay where they are. After the trial, starting new analyses needs a plan.',
        `Choose a plan under Billing: ${billingUrl}`,
        '',
        'Nothing is charged unless you choose a plan.',
        '',
        footer
    ];
    return {
        subject: lastDay ? 'Last day of your SRA Organization trial' : 'Your SRA Organization trial ends in 2 days',
        text: lines.join('\n')
    };
}
