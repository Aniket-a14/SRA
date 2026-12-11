/** The Attention list shows open quote requests with no customer detail, and drops answered ones. */
import { jest, describe, it, expect } from '@jest/globals';

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));

const { buildSignals, listOpenQuoteRequests } = await import('../../src/services/superAdmin/attentionService.js');

const base = { vercel: { targets: [] }, github: { configured: false }, dbOps: { probes: { database: { status: 'UP' }, redis: 'UP' }, stalledJobs: [], inventory: {}, tokenUsage24h: {} } };
const quote = { id: 'q1', cycle: 'annual', people: 40, serverRegion: 'US', totalCents: 872900, organization: { slug: 'acme' } };

describe('quote request signals', () => {
    it('adds a warning that names the organization and the plan but not who to write to', () => {
        const signals = buildSignals({ ...base, quoteRequests: [{ ...quote, contactEmail: 'buyer@example.com', note: 'secret note' }] });
        const sig = signals.find((s) => s.fingerprint === 'billing:org:quote:q1');
        expect(sig).toMatchObject({ category: 'BILLING', severity: 'WARNING', title: 'Quote requested: acme', actionTab: 'orgs' });
        expect(sig.summary).toBe('40 people, annual, US server, about $8,729. Open the organization to see who to reply to.');
        expect(JSON.stringify(sig)).not.toMatch(/buyer@example\.com|secret note/);
    });

    it('has none without requests', () => {
        expect(buildSignals({ ...base }).some((s) => s.fingerprint.startsWith('billing:org:quote:'))).toBe(false);
    });
});

describe('listOpenQuoteRequests', () => {
    const row = (status) => ({ ...quote, organization: { slug: 'acme', billing: status ? { status } : null } });
    const db = (rows) => ({ organizationQuoteRequest: { findMany: jest.fn(async () => rows) } });

    it('keeps requests from organizations with no plan yet, and drops answered ones', async () => {
        const out = await listOpenQuoteRequests(db([row(null), row('TRIALING'), row('CANCELED'), row('PAST_DUE'), row('ACTIVE'), row('MANUAL')]));
        expect(out.map((r) => r.organization.billing?.status ?? null)).toEqual([null, 'TRIALING', 'CANCELED', 'PAST_DUE']);
    });

    it('asks only for open requests from the last 30 days, and never selects the address or note', async () => {
        const d = db([]);
        await listOpenQuoteRequests(d);
        const arg = d.organizationQuoteRequest.findMany.mock.calls[0][0];
        expect(arg.where.status).toBe('OPEN');
        expect(Date.now() - arg.where.createdAt.gt.getTime()).toBeGreaterThan(29.9 * 24 * 3600 * 1000);
        expect(arg.select).not.toHaveProperty('contactEmail');
        expect(arg.select).not.toHaveProperty('note');
    });

    it('returns nothing when the table is not available', async () => {
        expect(await listOpenQuoteRequests({})).toEqual([]);
    });
});

describe('hand-managed plan signals', () => {
    const team = { kind: 'TEAM_ENDING', ref: 'abcd1234', endsAt: new Date('2026-12-13T00:00:00Z'), daysLeft: 2, note: 'Invoice 77' };
    const review = { kind: 'ORG_REVIEW', ref: 'acme', endsAt: new Date('2026-12-20T00:00:00Z'), daysLeft: 9, note: null };

    it('warns inside 3 days and informs before that, linking Team plans to Set up and orgs to Organizations', () => {
        const signals = buildSignals({ ...base, manualPlans: [team, { ...team, ref: 'zzzz9999', daysLeft: 13 }, review] });
        const byRef = Object.fromEntries(signals.filter((s) => s.fingerprint.startsWith('billing:manual:')).map((s) => [s.fingerprint.split(':')[3], s]));
        expect(byRef.abcd1234).toMatchObject({ severity: 'WARNING', actionTab: 'setup', title: 'Hand-managed Team plan ends soon: account abcd1234' });
        expect(byRef.abcd1234.summary).toBe('Team plan ends in 2 days. Note when set up: Invoice 77');
        expect(byRef.zzzz9999.severity).toBe('INFO');
        expect(byRef.acme).toMatchObject({ severity: 'INFO', actionTab: 'orgs', summary: 'Plan review due in 9 days.' });
    });

    it('names the period in the fingerprint with a plain date, so a renewal is a new alert', () => {
        const [sig] = buildSignals({ ...base, manualPlans: [team] });
        expect(sig.fingerprint).toBe('billing:manual:TEAM_ENDING:abcd1234:2026-12-13');
    });

    it('says so when the plan has ended and is in grace', () => {
        const [sig] = buildSignals({ ...base, manualPlans: [{ ...team, daysLeft: -1 }] });
        expect(sig.summary).toContain('has ended and is in its 2 day grace period');
        expect(sig.severity).toBe('WARNING');
    });

    it('carries no customer address', () => {
        const sigs = buildSignals({ ...base, manualPlans: [{ ...team, email: 'owner@acme.test' }] });
        expect(JSON.stringify(sigs)).not.toContain('@');
    });
});
