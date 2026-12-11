import { jest, describe, it, expect, beforeEach } from '@jest/globals';

// One free organization trial at a time per owner. Pure checks against a fake transaction.
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/middleware/auditLogger.js', () => ({ auditOrgAction: jest.fn() }));
jest.unstable_mockModule('../../src/services/projectMemberService.js', () => ({
    publishProjectRoomSignal: jest.fn()
}));
jest.unstable_mockModule('../../src/services/superAdmin/opsNotifier.js', () => ({
    notifyPlatformOps: jest.fn()
}));

const { assertNoOpenTrial, assertTransferKeepsOneTrial, createOrganizationInTx } = await import('../../src/services/orgService.js');

const NOW = new Date('2026-12-11T10:00:00Z');
const day = 24 * 60 * 60 * 1000;
const org = (billing, ageDays = 1, name = 'Acme') => ({
    id: 'o1', name, createdAt: new Date(NOW.getTime() - ageDays * day), billing
});

const txWith = (orgs, trialUsedAt = null) => ({
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'u1', orgTrialUsedAt: trialUsedAt }]),
    organization: { findMany: jest.fn().mockResolvedValue(orgs) }
});

describe('assertNoOpenTrial', () => {
    let tx;
    beforeEach(() => { tx = null; });

    it('allows the first organization', async () => {
        tx = txWith([]);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).resolves.toBeUndefined();
    });

    it('refuses while another organization is still in its trial, naming it', async () => {
        tx = txWith([org(null, 2, 'Acme Labs')]);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).rejects.toMatchObject({
            statusCode: 409,
            code: 'ORG_TRIAL_IN_USE',
            message: expect.stringContaining('Acme Labs')
        });
    });

    it('refuses when the trial ended and nothing was ever paid (no fresh trial every 7 days)', async () => {
        tx = txWith([org(null, 30)]);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).rejects.toMatchObject({ code: 'ORG_TRIAL_IN_USE' });
    });

    it('refuses an explicit TRIALING billing row', async () => {
        tx = txWith([org({ status: 'TRIALING', onboardingStatus: 'NEEDS_SETUP', trialEndsAt: new Date(NOW.getTime() + day) })]);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).rejects.toMatchObject({ code: 'ORG_TRIAL_IN_USE' });
    });

    it.each(['ACTIVE', 'MANUAL', 'PAST_DUE'])('allows another organization when the first is paid (%s)', async (status) => {
        tx = txWith([org({ status, onboardingStatus: 'ACTIVE', trialEndsAt: null }, 60)]);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).resolves.toBeUndefined();
    });

    it('allows another organization when the first was paid and then canceled', async () => {
        tx = txWith([org({ status: 'CANCELED', onboardingStatus: 'ACTIVE', trialEndsAt: null }, 90)]);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).resolves.toBeUndefined();
    });

    it('still refuses when one organization is paid and a second sits in trial', async () => {
        tx = txWith([org({ status: 'ACTIVE', onboardingStatus: 'ACTIVE', trialEndsAt: null }, 60), org(null, 1, 'Second')]);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).rejects.toMatchObject({ code: 'ORG_TRIAL_IN_USE' });
    });

    it('only looks at organizations this person owns, and locks their row first', async () => {
        tx = txWith([]);
        await assertNoOpenTrial(tx, 'u1', NOW);
        expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
        expect(tx.organization.findMany.mock.calls[0][0].where).toEqual({ ownerId: 'u1' });
        expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.organization.findMany.mock.invocationCallOrder[0]);
    });
});

describe('the trial is used once, and the mark survives deleting the organization', () => {
    const USED = new Date('2026-11-01T00:00:00Z');
    const paid = () => org({ status: 'ACTIVE', onboardingStatus: 'ACTIVE', trialEndsAt: null }, 60);

    it('refuses a new organization after the first was deleted (mark set, nothing owned)', async () => {
        const tx = txWith([], USED);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).rejects.toMatchObject({
            statusCode: 409,
            code: 'ORG_TRIAL_USED'
        });
    });

    it('refuses when the only organization left is canceled', async () => {
        const tx = txWith([org({ status: 'CANCELED', onboardingStatus: 'ACTIVE', trialEndsAt: null }, 90)], USED);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).rejects.toMatchObject({ code: 'ORG_TRIAL_USED' });
    });

    it('allows another organization while the owner holds a paid one', async () => {
        const tx = txWith([paid()], USED);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).resolves.toBeUndefined();
    });

    it('allows a person who never started a trial', async () => {
        const tx = txWith([], null);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).resolves.toBeUndefined();
    });

    it('reports the open trial before the used trial when both apply', async () => {
        const tx = txWith([org(null, 2)], USED);
        await expect(assertNoOpenTrial(tx, 'u1', NOW)).rejects.toMatchObject({ code: 'ORG_TRIAL_IN_USE' });
    });

    it('tells them where to write, and never suggests deleting anything', async () => {
        const tx = txWith([], USED);
        const err = await assertNoOpenTrial(tx, 'u1', NOW).catch((e) => e);
        expect(err.message).toContain('already used your free organization trial');
        expect(err.message).toMatch(/@/);
        expect(err.message.toLowerCase()).not.toContain('delete');
    });
});

describe('createOrganizationInTx stamps the trial mark', () => {
    it('writes the mark only when it is empty, in the same transaction', async () => {
        const tx = { $executeRaw: jest.fn().mockResolvedValue(1), organization: { create: jest.fn().mockResolvedValue({ id: 'o9' }) } };
        await createOrganizationInTx(tx, 'u1', { name: 'Acme', slug: 'acme', initialPolicies: {} });
        expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
        const sql = tx.$executeRaw.mock.calls[0][0].join('?');
        expect(sql).toContain('"orgTrialUsedAt"');
        expect(sql).toContain('"orgTrialUsedAt" IS NULL');
        expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.organization.create.mock.invocationCallOrder[0]);
    });
});

describe('transferring an organization in its trial', () => {
    const open = org(null, 2, 'Handed over');
    const paidOrg = org({ status: 'ACTIVE', onboardingStatus: 'ACTIVE', trialEndsAt: null }, 60, 'Paid');

    it('refuses when the new owner already holds an open trial', async () => {
        const tx = txWith([org(null, 1, 'Theirs')]);
        await expect(assertTransferKeepsOneTrial(tx, 'u2', open, NOW)).rejects.toMatchObject({ code: 'ORG_TRIAL_IN_USE' });
    });

    it('allows it when the new owner holds none', async () => {
        const tx = txWith([]);
        await expect(assertTransferKeepsOneTrial(tx, 'u2', open, NOW)).resolves.toBeUndefined();
    });

    it('locks the new owner\'s row before looking, like the creating path', async () => {
        const tx = txWith([]);
        await assertTransferKeepsOneTrial(tx, 'u2', open, NOW);
        expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
        expect(tx.$queryRaw.mock.calls[0].slice(1)).toContain('u2');
        expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(tx.organization.findMany.mock.invocationCallOrder[0]);
    });

    it('ignores the new owner\'s trial when the organization being handed over is paid', async () => {
        const tx = txWith([org(null, 1, 'Theirs')]);
        await expect(assertTransferKeepsOneTrial(tx, 'u2', paidOrg, NOW)).resolves.toBeUndefined();
        expect(tx.organization.findMany).not.toHaveBeenCalled();
    });
});
