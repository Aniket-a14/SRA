import { jest, describe, it, expect } from '@jest/globals';

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));

const { trialReminderDue, sendTrialReminders, listManualPlansEndingSoon, sendManualPlanReminders, nextAnniversary, scrubNote, runBillingReminders } =
    await import('../../src/services/billing/billingReminderService.js');
const { trialReminderEmail } = await import('../../src/services/customerEmail.js');

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-11T06:00:00.000Z');
const inDays = (n) => new Date(NOW.getTime() + n * DAY);

/**
 * Evaluates the Prisma where clauses the service writes (equality, null, in, gt, lte, OR, is), so
 * a wrong filter in the service fails here instead of being hidden by a fake that returns everything.
 */
function matches(row, where = {}) {
    return Object.entries(where).every(([key, cond]) => {
        if (key === 'OR') return cond.some((c) => matches(row, c));
        const value = row[key];
        if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
        if (cond === null) return value === null || value === undefined;
        if (cond && typeof cond === 'object') {
            if ('is' in cond) return value ? matches(value, cond.is) : false;
            if ('in' in cond || 'gt' in cond || 'lte' in cond) {
                const t = value instanceof Date ? value.getTime() : value;
                const num = (x) => (x instanceof Date ? x.getTime() : x);
                if ('in' in cond && !cond.in.includes(value)) return false;
                if ('gt' in cond && !(value != null && t > num(cond.gt))) return false;
                if ('lte' in cond && !(value != null && t <= num(cond.lte))) return false;
                return true;
            }
            return value ? matches(value, cond) : false;
        }
        return value === cond;
    });
}

/** A small in-memory db: just what the reminder service touches. */
function makeDb({ orgs = [], users = [], audits = [], logs = [] } = {}) {
    const log = [...logs];
    const db = {
        log,
        organization: {
            findMany: jest.fn(async ({ where }) => orgs.filter((o) => matches(o, where)))
        },
        user: { findMany: jest.fn(async ({ where }) => users.filter((u) => matches({ planSubscriptionId: null, deletedAt: null, ...u }, where))) },
        auditLog: { findMany: jest.fn(async ({ where }) => audits.map((a) => ({ action: 'USER_PLAN_SET_BY_OPS', ...a })).filter((a) => matches(a, where))) },
        billingReminderLog: {
            create: jest.fn(async ({ data }) => {
                if (log.some((l) => l.kind === data.kind && l.subjectId === data.subjectId && l.marker === data.marker)) {
                    throw Object.assign(new Error('unique'), { code: 'P2002' });
                }
                log.push({ ...data });
                return data;
            }),
            delete: jest.fn(async ({ where }) => {
                const k = where.kind_subjectId_marker;
                const i = log.findIndex((l) => l.kind === k.kind && l.subjectId === k.subjectId && l.marker === k.marker);
                if (i >= 0) log.splice(i, 1);
            })
        }
    };
    return db;
}

const trialOrg = (id, endsInDays, extra = {}) => ({
    id, slug: `org-${id}`, name: `Org ${id}`, createdAt: inDays(endsInDays - 7),
    billing: { status: 'TRIALING', onboardingStatus: 'NEEDS_SETUP', trialEndsAt: inDays(endsInDays), dodoSubscriptionId: null },
    owner: { email: `owner-${id}@acme.test`, deletedAt: null },
    ...extra
});

describe('trialReminderDue', () => {
    it('is the day 5 reminder inside the last 2 days, and the day 7 reminder inside the last day', () => {
        expect(trialReminderDue(trialOrg('a', 5), NOW)).toBeNull();
        expect(trialReminderDue(trialOrg('a', 2), NOW)).toMatchObject({ kind: 'TRIAL_2_DAYS' });
        expect(trialReminderDue(trialOrg('a', 1.5), NOW)).toMatchObject({ kind: 'TRIAL_2_DAYS' });
        expect(trialReminderDue(trialOrg('a', 1), NOW)).toMatchObject({ kind: 'TRIAL_LAST_DAY' });
        expect(trialReminderDue(trialOrg('a', 0.2), NOW)).toMatchObject({ kind: 'TRIAL_LAST_DAY' });
    });

    it('is nothing once the trial has ended, or for a paid, cancelled or suspended organization', () => {
        expect(trialReminderDue(trialOrg('a', -0.1), NOW)).toBeNull();
        for (const billing of [
            { status: 'ACTIVE', trialEndsAt: inDays(1), dodoSubscriptionId: 'sub_1' },
            { status: 'MANUAL', trialEndsAt: inDays(1), dodoSubscriptionId: null },
            { status: 'CANCELED', trialEndsAt: inDays(1), dodoSubscriptionId: null },
            { status: 'TRIALING', onboardingStatus: 'SUSPENDED', trialEndsAt: inDays(1), dodoSubscriptionId: null }
        ]) {
            expect(trialReminderDue({ ...trialOrg('a', 1), billing }, NOW)).toBeNull();
        }
    });

    it('counts the trial from creation for an organization with no billing row', () => {
        const noRow = { id: 'n', slug: 'n', name: 'N', createdAt: inDays(-5), billing: null, owner: { email: 'o@x.test', deletedAt: null } };
        expect(trialReminderDue(noRow, NOW)).toMatchObject({ kind: 'TRIAL_2_DAYS' });
    });
});

describe('sendTrialReminders: which organizations the query picks up', () => {
    const send = () => jest.fn(async () => ({ sent: true }));
    const noRow = (id, createdDaysAgo) => ({ id, slug: id, name: id, createdAt: inDays(-createdDaysAgo), billing: null, owner: { email: `${id}@x.test`, deletedAt: null } });

    it('picks an organization with no billing row only inside its 7 days, and reminds in the last 2', async () => {
        const db = makeDb({ orgs: [noRow('fresh', 1), noRow('late', 5.5), noRow('old', 9)] });
        const s = send();
        const out = await sendTrialReminders({ db, now: NOW, send: s });
        expect(out).toMatchObject({ checked: 2, sent: 1, skipped: 1 });
        expect(s.mock.calls.map(([m]) => m.to)).toEqual(['late@x.test']);
    });

    it('ignores a trial that has already ended, one far off, and an organization that is not TRIALING', async () => {
        const ended = trialOrg('ended', -0.5);
        const far = trialOrg('far', 4);
        const paid = { ...trialOrg('paid', 1), billing: { status: 'ACTIVE', trialEndsAt: inDays(1), dodoSubscriptionId: 'sub_1' } };
        const db = makeDb({ orgs: [ended, far, paid] });
        const out = await sendTrialReminders({ db, now: NOW, send: send() });
        expect(out.checked).toBe(0);
    });
});

describe('sendTrialReminders', () => {
    const sender = (result = { sent: true }) => jest.fn(async () => result);

    it('emails each owner once per reminder, and never again on a second run', async () => {
        const db = makeDb({ orgs: [trialOrg('a', 2), trialOrg('b', 0.5), trialOrg('c', 6)] });
        const send = sender();
        const first = await sendTrialReminders({ db, now: NOW, send });
        expect(first).toMatchObject({ checked: 2, sent: 2, skipped: 0, failed: 0 });
        expect(send.mock.calls.map(([m]) => [m.to, m.subject])).toEqual([
            ['owner-a@acme.test', 'Your SRA Organization trial ends in 2 days'],
            ['owner-b@acme.test', 'Last day of your SRA Organization trial']
        ]);
        const second = await sendTrialReminders({ db, now: NOW, send });
        expect(second).toMatchObject({ sent: 0, skipped: 2 });
        expect(send).toHaveBeenCalledTimes(2);
    });

    it('sends the day 7 email after the day 5 one, and each only once', async () => {
        const db = makeDb({ orgs: [trialOrg('a', 2)] });
        const send = sender();
        await sendTrialReminders({ db, now: NOW, send });
        const later = new Date(NOW.getTime() + 1.5 * DAY);
        await sendTrialReminders({ db, now: later, send });
        await sendTrialReminders({ db, now: later, send });
        expect(send.mock.calls.map(([m]) => m.subject)).toEqual(['Your SRA Organization trial ends in 2 days', 'Last day of your SRA Organization trial']);
    });

    it('sends again when ops extend the trial, because the reminder is named by the end day', async () => {
        const db = makeDb({ orgs: [trialOrg('a', 2)] });
        const send = sender();
        await sendTrialReminders({ db, now: NOW, send });
        // ops push the end date out to 12 days from NOW, so 10 days later it is 2 days away again
        db.organization.findMany.mockImplementation(async () => [trialOrg('a', 12)]);
        await sendTrialReminders({ db, now: new Date(NOW.getTime() + 10 * DAY), send });
        expect(send).toHaveBeenCalledTimes(2);
    });

    it('gives the claim back when sending fails, so the next run tries again, and counts it', async () => {
        const db = makeDb({ orgs: [trialOrg('a', 2)] });
        const failing = sender({ sent: false, reason: 'provider_error' });
        expect(await sendTrialReminders({ db, now: NOW, send: failing })).toMatchObject({ sent: 0, failed: 1 });
        expect(db.log).toHaveLength(0);
        const ok = sender();
        expect(await sendTrialReminders({ db, now: NOW, send: ok })).toMatchObject({ sent: 1 });
    });

    it('does not burn the reminder when email is not set up at all', async () => {
        const db = makeDb({ orgs: [trialOrg('a', 2)] });
        const out = await sendTrialReminders({ db, now: NOW, send: sender({ sent: false, reason: 'not_configured' }) });
        expect(out).toMatchObject({ sent: 0, failed: 0, skipped: 1 });
        expect(db.log).toHaveLength(0);
    });

    it('skips an owner who has deleted their account or has no address', async () => {
        const db = makeDb({ orgs: [trialOrg('a', 2, { owner: { email: 'a@x.test', deletedAt: new Date() } }), trialOrg('b', 2, { owner: { email: null, deletedAt: null } })] });
        const send = sender();
        expect(await sendTrialReminders({ db, now: NOW, send })).toMatchObject({ sent: 0, skipped: 2 });
        expect(send).not.toHaveBeenCalled();
    });

    it('a send that throws gives the claim back and counts a failure, and the run carries on', async () => {
        const db = makeDb({ orgs: [trialOrg('a', 2), trialOrg('b', 2)] });
        const send = jest.fn()
            .mockRejectedValueOnce(new Error('network down'))
            .mockResolvedValueOnce({ sent: true });
        expect(await sendTrialReminders({ db, now: NOW, send })).toMatchObject({ sent: 1, failed: 1 });
        expect(db.log).toHaveLength(1);
    });

    it('two overlapping runs send one email: the second finds the claim taken', async () => {
        const db = makeDb({ orgs: [trialOrg('a', 2)] });
        const send = sender();
        await Promise.all([sendTrialReminders({ db, now: NOW, send }), sendTrialReminders({ db, now: NOW, send })]);
        expect(send).toHaveBeenCalledTimes(1);
    });
});

describe('trialReminderEmail', () => {
    it('names the end date, links to Billing, and promises nothing is charged', () => {
        const mail = trialReminderEmail({ kind: 'TRIAL_2_DAYS', orgName: 'Acme Bio', orgSlug: 'acme-bio', endsAt: new Date('2026-12-13T05:00:00Z') });
        expect(mail.text).toContain('ends in 2 days, on 13 December 2026');
        expect(mail.text).toContain('/org/acme-bio/settings#billing');
        expect(mail.text).toContain('Nothing is charged unless you choose a plan.');
        expect(mail.text).toContain('starting new analyses needs a plan');
        expect(mail.text).not.toMatch(/\$\d/);
    });
});

describe('manual plans ending soon', () => {
    const team = (id, endsInDays) => ({ id: `${id}-aaaa-bbbb-cccc-dddddddddddd`, plan: 'TEAM', planPeriodEnd: inDays(endsInDays) });
    const manualOrg = (id, activated, notes = null) => ({ id, slug: `slug-${id}`, createdAt: new Date('2025-01-01T00:00:00Z'), billing: { status: 'MANUAL', activatedAt: activated, opsNotes: notes } });

    it('lists a Team plan by account ref and the note ops wrote, never by address', async () => {
        const users = [team('u1', 13), team('u2', 2), team('u3', -1)];
        const audits = [
            { userId: users[0].id, metadata: { note: 'Invoice 77, $3,348 a year' } }, { userId: users[0].id, metadata: { note: 'older note' } },
            { userId: users[1].id, metadata: {} }, { userId: users[2].id, metadata: {} }
        ];
        const items = await listManualPlansEndingSoon({ db: makeDb({ users, audits }), now: NOW });
        expect(items.map((i) => [i.ref, i.daysLeft, i.reminder])).toEqual([
            ['u3-aaaa-', -1, 'MANUAL_TEAM_3D'], ['u2-aaaa-', 2, 'MANUAL_TEAM_3D'], ['u1-aaaa-', 13, 'MANUAL_TEAM_14D']
        ]);
        expect(items.find((i) => i.ref === 'u1-aaaa-').note).toBe('Invoice 77, $3,348 a year');
        expect(JSON.stringify(items)).not.toContain('@');
    });

    it('lists a hand-set Organization when its yearly review is due within 14 days', async () => {
        const due = manualOrg('o1', new Date('2025-12-20T00:00:00Z'), 'Invoice 114');
        const later = manualOrg('o2', new Date('2025-06-01T00:00:00Z'));
        const items = await listManualPlansEndingSoon({ db: makeDb({ orgs: [due, later] }), now: NOW });
        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({ kind: 'ORG_REVIEW', ref: 'slug-o1', daysLeft: 9, reminder: 'MANUAL_ORG_REVIEW', note: 'Invoice 114' });
    });

    it('pins the filters: deleted users, other plans, the window edges, other audit actions and non-MANUAL orgs are all left out', async () => {
        const ok = team('ok', 5);
        const deleted = { ...team('del', 5), deletedAt: new Date() };
        const personal = { ...team('per', 5), plan: 'PERSONAL' };
        const tooFar = team('far', 15);
        const longGone = team('gone', -3);
        const users = [ok, deleted, personal, tooFar, longGone];
        const audits = users.map((u) => ({ userId: u.id, metadata: {} }));
        const wrongAction = team('act', 5);
        audits.push({ userId: wrongAction.id, action: 'SOMETHING_ELSE', metadata: {} });
        const orgs = [
            manualOrg('man', new Date('2025-12-20T00:00:00Z')),
            { ...manualOrg('trial', new Date('2025-12-20T00:00:00Z')), billing: { status: 'TRIALING', activatedAt: new Date('2025-12-20T00:00:00Z'), opsNotes: null } }
        ];
        const items = await listManualPlansEndingSoon({ db: makeDb({ users: [...users, wrongAction], audits, orgs }), now: NOW });
        expect(items.map((i) => i.ref).sort()).toEqual(['ok-aaaa-', 'slug-man']);
    });

    it('does not count the day a plan was set up as its anniversary', async () => {
        const today = manualOrg('o1', new Date('2026-12-11T10:00:00Z'));
        expect(await listManualPlansEndingSoon({ db: makeDb({ orgs: [today] }), now: NOW })).toHaveLength(0);
        const lastYear = manualOrg('o2', new Date('2025-12-11T10:00:00Z'));
        expect((await listManualPlansEndingSoon({ db: makeDb({ orgs: [lastYear] }), now: NOW })).map((i) => i.daysLeft)).toEqual([0]);
        expect(nextAnniversary(new Date('2026-12-11T10:00:00Z'), NOW).toISOString().slice(0, 10)).toBe('2027-12-11');
        expect(nextAnniversary(new Date('2026-12-10T10:00:00Z'), NOW).toISOString().slice(0, 10)).toBe('2027-12-10');
        expect(nextAnniversary(new Date('2028-02-29T10:00:00Z'), NOW).toISOString().slice(0, 10)).toBe('2029-03-01');
        expect(nextAnniversary(new Date('2024-02-29T10:00:00Z'), NOW).toISOString().slice(0, 10)).toBe('2027-03-01');
    });

    it('leaves out a lapsed Dodo subscriber: no subscription id and a dated end, but never set by ops', async () => {
        const lapsed = team('lapsed', 2);
        const byOps = team('byops', 2);
        const db = makeDb({ users: [lapsed, byOps], audits: [{ userId: byOps.id, metadata: {} }] });
        expect((await listManualPlansEndingSoon({ db, now: NOW })).map((i) => i.ref)).toEqual(['byops-aa']);
        const subscribed = { ...team('subbed', 2), planSubscriptionId: 'sub_1' };
        const db2 = makeDb({ users: [subscribed], audits: [{ userId: subscribed.id, metadata: {} }] });
        expect(await listManualPlansEndingSoon({ db: db2, now: NOW })).toHaveLength(0);
    });

    it('takes email addresses out of notes before they reach mail or the Attention list', async () => {
        expect(scrubNote('refund for bob@x.com, Invoice 9')).toBe('refund for [email removed] Invoice 9');
        expect(scrubNote('a@b.co and c.d+e@f-g.org')).toBe('[email removed] and [email removed]');
        for (const tricky of ['bob﹫x.com', 'bob&#64;x.com', 'bob&commat;x.com', 'bob&#x40;x.com', 'josé@example.com', "o'brien@x.com", 'bob＠x.com', 'x@münchen.de', 'BOB@X.COM', 'a+tag@sub.example.co.uk']) {
            expect(scrubNote(`pay ${tricky} soon`)).toBe('pay [email removed] soon');
        }
        expect(scrubNote('   ')).toBeNull();
        expect(scrubNote(undefined)).toBeNull();
        const u = team('u1', 2);
        const org = manualOrg('o1', new Date('2025-12-20T00:00:00Z'), 'Owner is jo@acme.test');
        const db = makeDb({ users: [u], audits: [{ userId: u.id, metadata: { note: 'paid by pat@acme.test' } }], orgs: [org] });
        const items = await listManualPlansEndingSoon({ db, now: NOW });
        expect(JSON.stringify(items)).not.toContain('@');
        const send = jest.fn(async () => ({ sent: true }));
        await sendManualPlanReminders({ db, now: NOW, send, opsEmail: 'ops@sra.test' });
        expect(send.mock.calls[0][0].text).not.toMatch(/pat@|jo@/);
    });

    it('works out the next anniversary, today included, across the year end', () => {
        const anchor = new Date('2024-12-11T10:00:00Z');
        expect(nextAnniversary(anchor, new Date('2026-12-11T06:00:00Z')).toISOString().slice(0, 10)).toBe('2026-12-11');
        expect(nextAnniversary(anchor, new Date('2026-12-12T06:00:00Z')).toISOString().slice(0, 10)).toBe('2027-12-11');
        expect(nextAnniversary(new Date('2024-01-05T00:00:00Z'), new Date('2026-12-30T00:00:00Z')).toISOString().slice(0, 10)).toBe('2027-01-05');
    });

    it('emails ops once for the plans coming up, without a customer address, and not again', async () => {
        const users = [team('u1', 13), team('u2', 2)];
        const db = makeDb({ users, audits: users.map((u) => ({ userId: u.id, metadata: {} })), orgs: [manualOrg('o1', new Date('2025-12-20T00:00:00Z'))] });
        const send = jest.fn(async () => ({ sent: true }));
        const first = await sendManualPlanReminders({ db, now: NOW, send, opsEmail: 'ops@sra.test' });
        expect(first).toMatchObject({ due: 3, sent: 3 });
        expect(send).toHaveBeenCalledTimes(1);
        const mail = send.mock.calls[0][0];
        expect(mail.to).toBe('ops@sra.test');
        expect(mail.subject).toBe('[SRA Ops] 3 hand-managed plans need a look');
        expect(mail.text).toContain('ends in 2 days');
        expect(mail.text).toContain('Organization slug-o1');
        expect(mail.text).not.toMatch(/@acme|user@|owner@/);

        const second = await sendManualPlanReminders({ db, now: NOW, send, opsEmail: 'ops@sra.test' });
        expect(second).toMatchObject({ due: 3, sent: 0, skipped: 3 });
        expect(send).toHaveBeenCalledTimes(1);
    });

    it('sends the 3 day reminder separately from the 14 day one for the same plan', async () => {
        const user = team('u1', 13);
        const db = makeDb({ users: [user], audits: [{ userId: user.id, metadata: {} }] });
        const send = jest.fn(async () => ({ sent: true }));
        await sendManualPlanReminders({ db, now: NOW, send, opsEmail: 'ops@sra.test' });
        const near = new Date(user.planPeriodEnd.getTime() - 2 * DAY);
        db.user.findMany.mockImplementation(async () => [user]);
        await sendManualPlanReminders({ db, now: near, send, opsEmail: 'ops@sra.test' });
        expect(send).toHaveBeenCalledTimes(2);
    });

    it('an ops mail that throws gives the claims back', async () => {
        const u1 = team('u1', 2);
        const db = makeDb({ users: [u1], audits: [{ userId: u1.id, metadata: {} }] });
        const send = jest.fn(async () => { throw new Error('boom'); });
        expect(await sendManualPlanReminders({ db, now: NOW, send, opsEmail: 'ops@sra.test' })).toMatchObject({ failed: 1 });
        expect(db.log).toHaveLength(0);
    });

    it('does nothing without an ops address, and gives claims back when the send fails', async () => {
        const u1 = team('u1', 2);
        const db = makeDb({ users: [u1], audits: [{ userId: u1.id, metadata: {} }] });
        const send = jest.fn(async () => ({ sent: false, reason: 'provider_error' }));
        expect(await sendManualPlanReminders({ db, now: NOW, send, opsEmail: '' })).toMatchObject({ reason: 'no_ops_email', skipped: 1 });
        expect(send).not.toHaveBeenCalled();
        expect(await sendManualPlanReminders({ db, now: NOW, send, opsEmail: 'ops@sra.test' })).toMatchObject({ failed: 1 });
        expect(db.log).toHaveLength(0);
    });
});

describe('runBillingReminders', () => {
    it('runs both and reports each', async () => {
        const db = makeDb({ orgs: [trialOrg('a', 2)] });
        const send = jest.fn(async () => ({ sent: true }));
        const out = await runBillingReminders({ db, now: NOW, send, opsEmail: 'ops@sra.test' });
        expect(out.trial).toMatchObject({ sent: 1 });
        expect(out.manual).toMatchObject({ due: 0 });
    });
});

describe('billing reminders worker', () => {
    it('the route is signed and rate limited like reconcile, and the controller reports the sweep', async () => {
        const fs = await import('node:fs');
        const routes = fs.readFileSync(new URL('../../src/routes/workerRoutes.js', import.meta.url), 'utf8');
        expect(routes).toMatch(/router\.post\(['"]\/billing-reminders['"],\s*verifyQStash,\s*apiLimiter,\s*billingRemindersJob\)/);
        const controller = fs.readFileSync(new URL('../../src/controllers/workerController.js', import.meta.url), 'utf8');
        expect(controller).toContain('runBillingReminders');
    });
});
