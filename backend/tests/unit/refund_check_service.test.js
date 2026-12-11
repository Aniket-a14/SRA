import { describe, it, expect, jest } from '@jest/globals';
import { checkRefundEligibility } from '../../src/services/superAdmin/refundCheckService.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-11T12:00:00.000Z');
const ORG = '11111111-1111-4111-8111-111111111111';

const makeDb = ({ user = null, org = null } = {}) => ({
    user: { findUnique: jest.fn().mockResolvedValue(user) },
    organization: { findUnique: jest.fn().mockResolvedValue(org) }
});

describe('refund check for a plan', () => {
    it('reads the first payment date from Dodo for an account and answers inside the window', async () => {
        const db = makeDb({ user: { planSubscriptionId: 'sub_1', deletedAt: null } });
        const fetchSubscription = jest.fn().mockResolvedValue({ created_at: new Date(NOW.getTime() - 3 * DAY).toISOString() });
        const out = await checkRefundEligibility({ kind: 'plan', email: ' Buyer@Acme.test ', now: NOW, db, fetchSubscription });
        expect(db.user.findUnique.mock.calls[0][0].where.email).toBe('buyer@acme.test');
        expect(fetchSubscription).toHaveBeenCalledWith('sub_1');
        expect(out).toMatchObject({ kind: 'plan', target: 'account', eligible: true, daysLeft: 11, windowDays: 14 });
        expect(JSON.stringify(out)).not.toContain('acme');
    });

    it('answers no once the window has passed', async () => {
        const db = makeDb({ user: { planSubscriptionId: 'sub_1', deletedAt: null } });
        const fetchSubscription = jest.fn().mockResolvedValue({ created_at: new Date(NOW.getTime() - 30 * DAY).toISOString() });
        const out = await checkRefundEligibility({ kind: 'plan', email: 'a@b.test', now: NOW, db, fetchSubscription });
        expect(out).toMatchObject({ eligible: false, daysLeft: 0 });
    });

    it('works for an organization and returns its slug', async () => {
        const db = makeDb({ org: { slug: 'acme', billing: { dodoSubscriptionId: 'sub_9' } } });
        const fetchSubscription = jest.fn().mockResolvedValue({ created_at: new Date(NOW.getTime() - 1 * DAY).toISOString() });
        const out = await checkRefundEligibility({ kind: 'plan', orgId: ORG, now: NOW, db, fetchSubscription });
        expect(fetchSubscription).toHaveBeenCalledWith('sub_9');
        expect(out).toMatchObject({ target: 'organization', orgSlug: 'acme', eligible: true });
    });

    it('refuses to guess when Dodo returns no start date', async () => {
        const db = makeDb({ user: { planSubscriptionId: 'sub_1', deletedAt: null } });
        await expect(checkRefundEligibility({ kind: 'plan', email: 'a@b.test', now: NOW, db, fetchSubscription: jest.fn().mockResolvedValue({}) }))
            .rejects.toMatchObject({ statusCode: 502 });
    });

    it('says so when there is no subscription, no such account, or a deleted one', async () => {
        const fetchSubscription = jest.fn();
        await expect(checkRefundEligibility({ kind: 'plan', email: 'a@b.test', now: NOW, db: makeDb({ user: { planSubscriptionId: null, deletedAt: null } }), fetchSubscription }))
            .rejects.toMatchObject({ statusCode: 409 });
        await expect(checkRefundEligibility({ kind: 'plan', email: 'a@b.test', now: NOW, db: makeDb({ user: null }), fetchSubscription }))
            .rejects.toMatchObject({ statusCode: 404 });
        await expect(checkRefundEligibility({ kind: 'plan', email: 'a@b.test', now: NOW, db: makeDb({ user: { planSubscriptionId: 'sub_1', deletedAt: new Date() } }), fetchSubscription }))
            .rejects.toMatchObject({ statusCode: 404 });
        await expect(checkRefundEligibility({ kind: 'plan', orgId: ORG, now: NOW, db: makeDb({ org: { slug: 'x', billing: null } }), fetchSubscription }))
            .rejects.toMatchObject({ statusCode: 409 });
        expect(fetchSubscription).not.toHaveBeenCalled();
    });

    it('needs exactly one of email or organization, and a known kind', async () => {
        const db = makeDb();
        await expect(checkRefundEligibility({ kind: 'plan', db })).rejects.toMatchObject({ statusCode: 400 });
        await expect(checkRefundEligibility({ kind: 'plan', email: 'a@b.test', orgId: ORG, db })).rejects.toMatchObject({ statusCode: 400 });
        await expect(checkRefundEligibility({ kind: 'other', db })).rejects.toMatchObject({ statusCode: 400 });
    });
});

describe('refund check for the setup fee', () => {
    it('needs no Dodo call and answers from the recorded work-started mark', async () => {
        const fetchSubscription = jest.fn();
        const open = makeDb({ org: { id: ORG, slug: 'acme', policies: { embeddings: { mode: 'lexical_only' } }, billing: { dedicatedServerRegion: 'EU' } } });
        expect(await checkRefundEligibility({ kind: 'setup', orgId: ORG, db: open, fetchSubscription }))
            .toMatchObject({ kind: 'setup', orgSlug: 'acme', eligible: true, workStarted: false });

        const started = makeDb({ org: { id: ORG, slug: 'acme', policies: { embeddings: { serverWorkStartedAt: '2026-12-05T00:00:00.000Z' } }, billing: { dedicatedServerRegion: 'EU' } } });
        expect(await checkRefundEligibility({ kind: 'setup', orgId: ORG, db: started, fetchSubscription }))
            .toMatchObject({ eligible: false, workStarted: true });
        expect(fetchSubscription).not.toHaveBeenCalled();
    });

    it('needs an organization that exists', async () => {
        await expect(checkRefundEligibility({ kind: 'setup', db: makeDb() })).rejects.toMatchObject({ statusCode: 400 });
        await expect(checkRefundEligibility({ kind: 'setup', orgId: ORG, db: makeDb({ org: null }) })).rejects.toMatchObject({ statusCode: 404 });
    });
});
