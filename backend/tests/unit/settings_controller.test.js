import { jest, describe, it, expect, beforeEach } from '@jest/globals';

const mockListProviderKeys = jest.fn();
const mockUpsertProviderKey = jest.fn();
const mockDeleteProviderKey = jest.fn();
const mockRefreshProviderModels = jest.fn();
const mockDiscoverModels = jest.fn();
const mockListQuotaStates = jest.fn();
const mockAssertProjectAccess = jest.fn();
const mockGetPlanUsage = jest.fn();
const mockCreateTeamCheckout = jest.fn();
const mockCreateBillingPortal = jest.fn();
const mockPreviewProToTeamUpgrade = jest.fn();
const mockUpgradeProToTeam = jest.fn();
const mockChangeTeamExtraSeats = jest.fn();
const mockPreviewTeamExtraSeats = jest.fn();

jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    assertProjectAccess: mockAssertProjectAccess,
}));

jest.unstable_mockModule('../../src/services/indexingChoiceService.js', () => ({
    getIndexingChoice: jest.fn(),
    setIndexingChoice: jest.fn()
}));

jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    listProviderKeys: mockListProviderKeys,
    upsertProviderKey: mockUpsertProviderKey,
    deleteProviderKey: mockDeleteProviderKey,
    refreshProviderModels: mockRefreshProviderModels,
}));

class ModelDiscoveryError extends Error {
    constructor(message, kind, statusCode) {
        super(message);
        this.kind = kind;
        this.statusCode = statusCode;
    }
}

jest.unstable_mockModule('../../src/services/providers/modelDiscovery.js', () => ({
    discoverModels: mockDiscoverModels,
    ModelDiscoveryError,
}));

jest.unstable_mockModule('../../src/services/planService.js', () => ({
    getPlanUsage: mockGetPlanUsage,
}));

jest.unstable_mockModule('../../src/services/billing/dodoCheckoutService.js', () => ({
    createTeamCheckout: mockCreateTeamCheckout,
    createBillingPortal: mockCreateBillingPortal,
    previewProToTeamUpgrade: mockPreviewProToTeamUpgrade,
    upgradeProToTeam: mockUpgradeProToTeam,
    changeTeamExtraSeats: mockChangeTeamExtraSeats,
    previewTeamExtraSeats: mockPreviewTeamExtraSeats,
}));

jest.unstable_mockModule('../../src/services/providers/modelQuotaService.js', () => ({
    listQuotaStates: mockListQuotaStates,
}));

const {
    getModelQuota, getPlan, startTeamCheckout, startBillingPortal, previewUpgradeToTeam, upgradeToTeam, previewTeamSeats, updateTeamSeats, getProviderKeys, verifyProviderKey, putProviderKey, refreshProviderKeyModels, removeProviderKey,
} = await import('../../src/controllers/settingsController.js');

function makeReq({ body = {}, params = {}, query = {}, userId = 'user-1' } = {}) {
    return { body, params, query, user: { userId } };
}

function makeRes() {
    return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
}

describe('settingsController', () => {
    let next;

    beforeEach(() => {
        mockListProviderKeys.mockReset();
        mockUpsertProviderKey.mockReset();
        mockDeleteProviderKey.mockReset();
        mockRefreshProviderModels.mockReset();
        mockDiscoverModels.mockReset();
        mockListQuotaStates.mockReset();
        mockAssertProjectAccess.mockReset();
        next = jest.fn();
    });

    describe('getModelQuota', () => {
        it('returns the caller\'s quota states', async () => {
            mockListQuotaStates.mockResolvedValue([{ provider: 'GEMINI', modelName: 'gemini-x', remaining: 10 }]);
            const res = makeRes();

            await getModelQuota(makeReq({ userId: 'user-1' }), res, next);

            expect(mockListQuotaStates).toHaveBeenCalledWith('user-1');
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                data: [{ provider: 'GEMINI', modelName: 'gemini-x', remaining: 10 }],
            }));
        });
    });

    describe('getProviderKeys', () => {
        it('returns the caller\'s stored keys', async () => {
            mockListProviderKeys.mockResolvedValue([{ provider: 'GEMINI', label: 'Personal' }]);
            const res = makeRes();

            await getProviderKeys(makeReq({ userId: 'user-7' }), res, next);

            expect(mockListProviderKeys).toHaveBeenCalledWith('user-7');
            expect(res.status).toHaveBeenCalledWith(200);
        });

        it('passes organizationId to listProviderKeys when organizationId query param is supplied', async () => {
            mockListProviderKeys.mockResolvedValue([{ provider: 'OPENAI', label: 'Org Shared' }]);
            const res = makeRes();

            await getProviderKeys(makeReq({ userId: 'user-7', query: { organizationId: 'org-1' } }), res, next);

            expect(mockListProviderKeys).toHaveBeenCalledWith('user-7', { organizationId: 'org-1' });
            expect(res.status).toHaveBeenCalledWith(200);
        });

        it('resolves organizationId from projectId via assertProjectAccess when supplied', async () => {
            mockAssertProjectAccess.mockResolvedValue({ project: { id: 'proj-9', organizationId: 'org-9' } });
            mockListProviderKeys.mockResolvedValue([{ provider: 'GEMINI', label: 'Org Gemini' }]);
            const res = makeRes();

            await getProviderKeys(makeReq({ userId: 'user-7', query: { projectId: 'proj-9' } }), res, next);

            expect(mockAssertProjectAccess).toHaveBeenCalledWith('proj-9', 'user-7', 'VIEWER');
            expect(mockListProviderKeys).toHaveBeenCalledWith('user-7', { organizationId: 'org-9' });
            expect(res.status).toHaveBeenCalledWith(200);
        });
    });

    describe('verifyProviderKey', () => {
        it('verifies without persisting and returns the discovered models', async () => {
            mockDiscoverModels.mockResolvedValue({ models: ['gemini-3-flash', 'gemini-3-pro'] });
            const res = makeRes();

            await verifyProviderKey(makeReq({ body: { provider: 'GEMINI', apiKey: 'test-key' } }), res, next);

            expect(mockDiscoverModels).toHaveBeenCalledWith('GEMINI', 'test-key');
            expect(mockUpsertProviderKey).not.toHaveBeenCalled();
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
                data: { valid: true, models: ['gemini-3-flash', 'gemini-3-pro'] },
            }));
        });

        it('defaults a ModelDiscoveryError to 400 when it carries no statusCode of its own', async () => {
            const err = new ModelDiscoveryError('bad key', 'auth');
            mockDiscoverModels.mockRejectedValue(err);
            const res = makeRes();

            await verifyProviderKey(makeReq({ body: { provider: 'GEMINI', apiKey: 'bad' } }), res, next);

            expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
        });

        it('preserves an explicit statusCode already on the ModelDiscoveryError', async () => {
            const err = new ModelDiscoveryError('rate limited', 'rate_limit', 429);
            mockDiscoverModels.mockRejectedValue(err);
            const res = makeRes();

            await verifyProviderKey(makeReq({ body: { provider: 'GEMINI', apiKey: 'k' } }), res, next);

            expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 429 }));
        });
    });

    describe('putProviderKey', () => {
        it('discovers models then saves the key, returning the saved record', async () => {
            mockDiscoverModels.mockResolvedValue({ models: ['gemini-3-flash'] });
            mockUpsertProviderKey.mockResolvedValue({ provider: 'GEMINI', label: 'Work', modelsAvailable: ['gemini-3-flash'] });
            const res = makeRes();

            await putProviderKey(makeReq({ body: { provider: 'GEMINI', apiKey: 'k', label: 'Work' } }), res, next);

            expect(mockUpsertProviderKey).toHaveBeenCalledWith('user-1', 'GEMINI', 'k', 'Work', ['gemini-3-flash']);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Provider key saved' }));
        });

        it('rejects the save outright on an auth-kind discovery failure — never persists a rejected key', async () => {
            mockDiscoverModels.mockRejectedValue(new ModelDiscoveryError('invalid key', 'auth'));
            const res = makeRes();

            await putProviderKey(makeReq({ body: { provider: 'GEMINI', apiKey: 'wrong' } }), res, next);

            expect(mockUpsertProviderKey).not.toHaveBeenCalled();
            expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
        });

        it('still saves the key on a non-auth discovery failure (network/5xx), with no cached models', async () => {
            mockDiscoverModels.mockRejectedValue(new ModelDiscoveryError('provider unreachable', 'network'));
            mockUpsertProviderKey.mockResolvedValue({ provider: 'GEMINI', label: null, modelsAvailable: null });
            const res = makeRes();

            await putProviderKey(makeReq({ body: { provider: 'GEMINI', apiKey: 'k' } }), res, next);

            expect(mockUpsertProviderKey).toHaveBeenCalledWith('user-1', 'GEMINI', 'k', undefined, null);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Provider key saved' }));
        });

        it('defaults the statusCode to 400 for an unexpected upsert failure', async () => {
            mockDiscoverModels.mockResolvedValue({ models: [] });
            mockUpsertProviderKey.mockRejectedValue(new Error('db write failed'));
            const res = makeRes();

            await putProviderKey(makeReq({ body: { provider: 'GEMINI', apiKey: 'k' } }), res, next);

            expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400, message: 'db write failed' }));
        });
    });

    describe('refreshProviderKeyModels', () => {
        it('re-discovers models for the already-stored key', async () => {
            mockRefreshProviderModels.mockResolvedValue({ provider: 'GEMINI', modelsAvailable: ['gemini-3-flash', 'gemini-3-ultra'] });
            const res = makeRes();

            await refreshProviderKeyModels(makeReq({ params: { provider: 'GEMINI' } }), res, next);

            expect(mockRefreshProviderModels).toHaveBeenCalledWith('user-1', 'GEMINI', mockDiscoverModels);
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Models refreshed' }));
        });
    });

    describe('removeProviderKey', () => {
        it('deletes the caller\'s key for the given provider', async () => {
            mockDeleteProviderKey.mockResolvedValue(undefined);
            const res = makeRes();

            await removeProviderKey(makeReq({ params: { provider: 'OPENAI' } }), res, next);

            expect(mockDeleteProviderKey).toHaveBeenCalledWith('user-1', 'OPENAI');
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Provider key removed' }));
        });
    });
});

describe('getPlan', () => {
    beforeEach(() => jest.clearAllMocks());

    it('returns the caller\'s own plan usage', async () => {
        mockGetPlanUsage.mockResolvedValue({ plan: 'PERSONAL', unlimited: false, limit: 3, used: 1, remaining: 2, resetsAt: null });
        const res = makeRes();
        await getPlan(makeReq({ userId: 'user-9' }), res, jest.fn());
        expect(mockGetPlanUsage).toHaveBeenCalledWith('user-9');
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json.mock.calls[0][0].data).toMatchObject({ limit: 3, used: 1, remaining: 2 });
    });

    it('passes failures to the error handler', async () => {
        const boom = new Error('db down');
        mockGetPlanUsage.mockRejectedValue(boom);
        const next = jest.fn();
        await getPlan(makeReq(), makeRes(), next);
        expect(next).toHaveBeenCalledWith(boom);
    });
});

describe('settingsController.startTeamCheckout', () => {
    beforeEach(() => mockCreateTeamCheckout.mockReset());

    it('starts a checkout for the caller with the requested plan, cycle and extraSeats and returns the URL', async () => {
        mockCreateTeamCheckout.mockResolvedValue({ checkoutUrl: 'https://checkout.example/s/1', sessionId: 's1' });
        const res = makeRes();
        await startTeamCheckout(makeReq({ userId: 'user-7', body: { plan: 'team', cycle: 'annual', extraSeats: 2 } }), res, jest.fn());
        expect(mockCreateTeamCheckout).toHaveBeenCalledWith('user-7', { plan: 'team', cycle: 'annual', extraSeats: 2 });
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json.mock.calls[0][0].data).toEqual({ checkoutUrl: 'https://checkout.example/s/1', sessionId: 's1' });
    });

    it('never takes the user id from the request body', async () => {
        mockCreateTeamCheckout.mockResolvedValue({ checkoutUrl: 'u', sessionId: 's' });
        await startTeamCheckout(makeReq({ userId: 'user-7', body: { cycle: 'monthly', userId: 'victim' } }), makeRes(), jest.fn());
        expect(mockCreateTeamCheckout.mock.calls[0][0]).toBe('user-7');
    });

    it('passes service errors to the error handler', async () => {
        const err = Object.assign(new Error('already on Team'), { statusCode: 409 });
        mockCreateTeamCheckout.mockRejectedValue(err);
        const next = jest.fn();
        await startTeamCheckout(makeReq({ body: { cycle: 'monthly' } }), makeRes(), next);
        expect(next).toHaveBeenCalledWith(err);
    });
});

describe('settingsController.startBillingPortal', () => {
    beforeEach(() => mockCreateBillingPortal.mockReset());

    it('creates a portal session for the authenticated user and returns the URL', async () => {
        mockCreateBillingPortal.mockResolvedValue({ url: 'https://portal.dodopayments.com/s/1' });
        const res = makeRes();
        await startBillingPortal(makeReq({ userId: 'user-7' }), res, jest.fn());
        expect(mockCreateBillingPortal).toHaveBeenCalledWith('user-7');
        expect(res.status).toHaveBeenCalledWith(200);
        expect(res.json.mock.calls[0][0].data).toEqual({ url: 'https://portal.dodopayments.com/s/1' });
    });

    it('never takes the user id from the request body', async () => {
        mockCreateBillingPortal.mockResolvedValue({ url: 'https://portal.dodopayments.com/s/1' });
        await startBillingPortal(makeReq({ userId: 'user-7', body: { userId: 'victim' } }), makeRes(), jest.fn());
        expect(mockCreateBillingPortal).toHaveBeenCalledWith('user-7');
    });

    it('passes service errors to the error handler', async () => {
        const err = Object.assign(new Error('no subscription'), { statusCode: 409, code: 'BILL_004' });
        mockCreateBillingPortal.mockRejectedValue(err);
        const next = jest.fn();
        await startBillingPortal(makeReq(), makeRes(), next);
        expect(next).toHaveBeenCalledWith(err);
    });
});

describe('settingsController.previewUpgradeToTeam, upgradeToTeam, and updateTeamSeats', () => {
    beforeEach(() => {
        mockPreviewProToTeamUpgrade.mockReset();
        mockUpgradeProToTeam.mockReset();
        mockChangeTeamExtraSeats.mockReset();
        mockPreviewTeamExtraSeats.mockReset();
    });

    it('previews a seat change for the authenticated user only and never changes the subscription', async () => {
        mockPreviewTeamExtraSeats.mockResolvedValue({ cycle: 'monthly', extraSeats: 2, seatLimit: 7, immediateCharge: { amount: 1290, currency: 'USD' } });
        const res = makeRes();
        await previewTeamSeats(makeReq({ userId: 'user-7', body: { extraSeats: 2, userId: 'victim' } }), res, jest.fn());
        expect(mockPreviewTeamExtraSeats).toHaveBeenCalledWith('user-7', { extraSeats: 2 });
        expect(mockChangeTeamExtraSeats).not.toHaveBeenCalled();
        expect(res.json.mock.calls[0][0].data).toMatchObject({ extraSeats: 2, seatLimit: 7, immediateCharge: { amount: 1290 } });
    });

    it('calls previewProToTeamUpgrade with the authenticated user id and extraSeats', async () => {
        mockPreviewProToTeamUpgrade.mockResolvedValue({ cycle: 'annual', extraSeats: 2, seatLimit: 7, immediateCharge: { amount: 2400, currency: 'USD' } });
        const res = makeRes();
        await previewUpgradeToTeam(makeReq({ userId: 'user-7', body: { extraSeats: 2, userId: 'victim' } }), res, jest.fn());
        expect(mockPreviewProToTeamUpgrade).toHaveBeenCalledWith('user-7', { extraSeats: 2 });
        expect(res.json.mock.calls[0][0].data).toMatchObject({ cycle: 'annual', extraSeats: 2, seatLimit: 7 });
    });

    it('calls upgradeProToTeam with the authenticated user id and extraSeats (ignoring client cycle)', async () => {
        mockUpgradeProToTeam.mockResolvedValue({ upgraded: true, cycle: 'annual', extraSeats: 1, paymentLink: null });
        const res = makeRes();
        await upgradeToTeam(makeReq({ userId: 'user-7', body: { cycle: 'monthly', extraSeats: 1, userId: 'victim' } }), res, jest.fn());
        expect(mockUpgradeProToTeam).toHaveBeenCalledWith('user-7', { extraSeats: 1 });
        expect(res.json.mock.calls[0][0].data).toEqual({ upgraded: true, cycle: 'annual', extraSeats: 1, paymentLink: null });
    });

    it('calls changeTeamExtraSeats with the authenticated user id and extraSeats', async () => {
        mockChangeTeamExtraSeats.mockResolvedValue({ extraSeats: 3, seatLimit: 8, paymentLink: null });
        const res = makeRes();
        await updateTeamSeats(makeReq({ userId: 'user-7', body: { extraSeats: 3, userId: 'victim' } }), res, jest.fn());
        expect(mockChangeTeamExtraSeats).toHaveBeenCalledWith('user-7', { extraSeats: 3 });
        expect(res.json.mock.calls[0][0].data).toEqual({ extraSeats: 3, seatLimit: 8, paymentLink: null });
    });
});
