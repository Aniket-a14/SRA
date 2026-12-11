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
