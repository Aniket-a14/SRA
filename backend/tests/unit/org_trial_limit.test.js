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

const { assertNoOpenTrial } = await import('../../src/services/orgService.js');

const NOW = new Date('2026-12-11T10:00:00Z');
const day = 24 * 60 * 60 * 1000;
const org = (billing, ageDays = 1, name = 'Acme') => ({
    id: 'o1', name, createdAt: new Date(NOW.getTime() - ageDays * day), billing
});

const txWith = (orgs) => ({
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'u1' }]),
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
