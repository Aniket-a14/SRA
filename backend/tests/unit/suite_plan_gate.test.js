import { jest, describe, it, expect, beforeEach, afterAll } from '@jest/globals';

// Suites (URS + FRS + design documents written together) are a paid feature. This file runs the
// real planService and suiteService with enforcement switched on, and asserts the gate sits in
// front of every way to create or generate a suite, and nowhere in front of reading one.
const ORIGINAL_ENV = { ...process.env };
process.env.ENFORCE_PLAN_LIMITS_IN_TEST = 'true';
process.env.MOCK_AI = 'true';

const DAY = 24 * 3600 * 1000;
let users;
let orgs;
let teams;
let suites;
let writes;
const mockAssertAnalysisAccess = jest.fn();

const mockPrisma = {
    user: { findUnique: jest.fn(async ({ where }) => users[where.id] || null) },
    organization: {
        findUnique: jest.fn(async ({ where }) => orgs[where.id] || null),
        findMany: jest.fn(async () => [])
    },
    teamMember: { findMany: jest.fn(async () => []) },
    team: { findUnique: jest.fn(async ({ where }) => teams[where.id] || null) },
    project: {
        findUnique: jest.fn(async ({ where }) => ({ id: where.id, teamId: null, organizationId: null })),
        create: jest.fn(async ({ data }) => { writes.push('project'); return { id: 'proj-new', ...data }; })
    },
    analysisSuite: {
        findUnique: jest.fn(async ({ where }) => suites[where.id] || null),
        findMany: jest.fn(async () => []),
        create: jest.fn(async ({ data }) => { writes.push('suite'); return { id: 'suite-new', createdAt: new Date(), updatedAt: new Date(), ...data }; }),
        update: jest.fn(async ({ data }) => ({ id: 'suite-new', ...data }))
    },
    analysis: { findUnique: jest.fn(async () => null), findFirst: jest.fn(async () => null), findMany: jest.fn(async () => []) },
    auditLog: { create: jest.fn() },
    $queryRaw: jest.fn(async () => []),
    $transaction: jest.fn(async (cb) => cb(mockPrisma))
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/services/queueService.js', () => ({ addAnalysisJob: jest.fn(async () => ({ id: 'job-1', status: 'PENDING' })) }));
jest.unstable_mockModule('../../src/services/templateService.js', () => ({ resolveEffectiveFormatSpec: jest.fn() }));
jest.unstable_mockModule('../../src/services/collabService.js', () => ({ resetCollabEpochTx: jest.fn(), publishRoomEvent: jest.fn() }));
jest.unstable_mockModule('../../src/middleware/auditLogger.js', () => ({ auditOrgAction: jest.fn() }));
jest.unstable_mockModule('../../src/utils/ownership.js', () => ({
    assertAnalysisAccess: mockAssertAnalysisAccess,
    assertOrgAccess: jest.fn(),
    assertOrgCapability: jest.fn(),
    assertProjectAccess: jest.fn(async () => ({ project: {} })),
    assertTeamAccess: jest.fn(),
    invalidateProjectMembersCaches: jest.fn(),
    projectAccessWhere: jest.fn((userId) => ({ userId }))
}));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderKey: jest.fn(async () => ({ provider: 'openai', apiKey: 'k' }))
}));

const { createSuite, generateSuiteChain, createSuiteFromAnalysis, generateSuiteNode, generateAllRemainingNodes, syncSuspectSuiteNode, getSuite, listSuites, assertSuiteGenerationAllowed } =
    await import('../../src/services/suiteService.js');
const { ErrorCodes } = await import('../../src/utils/errorCodes.js');

const proUser = { plan: 'PRO', planPeriodEnd: new Date(Date.now() + 10 * DAY), teamExtraSeats: 0, deletedAt: null };
const personal = { plan: 'PERSONAL', planPeriodEnd: null, teamExtraSeats: 0, deletedAt: null };
const activeOrg = { id: 'org-1', createdAt: new Date(), billing: { status: 'ACTIVE', onboardingStatus: 'ACTIVE', trialEndsAt: null } };
const endedTrialOrg = { id: 'org-2', createdAt: new Date(Date.now() - 30 * DAY), billing: { status: 'TRIALING', onboardingStatus: 'NEEDS_SETUP', trialEndsAt: new Date(Date.now() - DAY) } };

const suiteRow = (extra = {}) => ({
    id: 'suite-1', name: 'S', createdById: 'u1', projectId: null, teamId: null, organizationId: null,
    blueprintSnapshot: { slots: [{ slotKey: 'urs', label: 'URS', category: 'URS', formatId: 'urs', status: 'PENDING_NODE', analysisId: null, upstreamSlots: [] }] },
    nodesJson: null, analyses: [], traces: [], project: null, ...extra
});

const refused = async (fn) => {
    const err = await fn().catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    return err;
};

describe('suite plan gate', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        users = { u1: personal, owner: proUser };
        orgs = { 'org-1': activeOrg, 'org-2': endedTrialOrg };
        teams = {};
        suites = { 'suite-1': suiteRow() };
        writes = [];
    });

    afterAll(() => {
        process.env = ORIGINAL_ENV;
    });

    it('refuses a Personal account at every way in, with PLAN_003, before anything is written', async () => {
        const gates = [
            () => createSuite('u1', { name: 'S' }),
            () => generateSuiteChain('u1', { name: 'S' }),
            () => generateSuiteNode('u1', 'suite-1', 'urs', {}),
            () => generateAllRemainingNodes('u1', 'suite-1', {}),
            () => syncSuspectSuiteNode('u1', 'suite-1', 'urs', {}),
        ];
        for (const gate of gates) {
            const err = await refused(gate);
            expect(err.statusCode).toBe(403);
            expect(err.code).toBe(ErrorCodes.PLAN_REQUIRED);
        }
        expect(writes).toEqual([]);
    });

    it('refuses creating a suite from a single document for a Personal account', async () => {
        mockAssertAnalysisAccess.mockResolvedValue({
            analysis: { id: 'an-1', userId: 'u1', projectId: null, title: 'T', inputText: 'x', status: 'COMPLETED', resultJson: { formatId: 'urs' } }
        });
        const err = await refused(() => createSuiteFromAnalysis('u1', 'an-1', {}));
        expect(err.statusCode).toBe(403);
        expect(err.code).toBe(ErrorCodes.PLAN_REQUIRED);
        expect(writes).toEqual([]);
    });

    it('applies the same rule to writing into a suite through POST /analyze', async () => {
        const err = await refused(() => assertSuiteGenerationAllowed('u1', { organizationId: null, projectId: null, teamId: null }));
        expect(err.statusCode).toBe(403);
        expect(err.code).toBe(ErrorCodes.PLAN_REQUIRED);
        users.u1 = proUser;
        await expect(assertSuiteGenerationAllowed('u1', { organizationId: null, projectId: null, teamId: null })).resolves.toBeUndefined();
        await expect(assertSuiteGenerationAllowed('u1', { organizationId: 'org-1' })).resolves.toBeUndefined();
        const ended = await refused(() => assertSuiteGenerationAllowed('u1', { organizationId: 'org-2' }));
        expect(ended.statusCode).toBe(402);
    });

    it('lets Pro create a suite, and reading or listing suites is never gated', async () => {
        users.u1 = proUser;
        const suite = await createSuite('u1', { name: 'Telemetry' });
        expect(suite.id).toBe('suite-new');
        expect(writes).toEqual(['project', 'suite']);

        users.u1 = personal;
        suites['suite-1'] = suiteRow();
        await expect(getSuite('u1', 'suite-1')).resolves.toBeTruthy();
        await expect(listSuites('u1', {})).resolves.toBeDefined();
    });

    it('decides by the organization inside one: paid passes, an ended trial gets the 402 an analysis gets', async () => {
        const suite = await createSuite('u1', { name: 'Org suite', organizationId: 'org-1' });
        expect(suite.id).toBe('suite-new');
        const err = await refused(() => createSuite('u1', { name: 'Org suite', organizationId: 'org-2' }));
        expect(err.statusCode).toBe(402);
        expect(err.code).toBe(ErrorCodes.PLAN_TRIAL_ENDED);
    });

    it('decides a team workspace by its owner: a Pro owner is not a Team workspace, so it refuses', async () => {
        teams = { 't1': { ownerId: 'owner', organizationId: null } };
        const err = await refused(() => createSuite('u1', { name: 'S', teamId: 't1' }));
        expect(err.statusCode).toBe(402);
    });

    it('resolves an organization from the project when none is passed', async () => {
        mockPrisma.project.findUnique.mockResolvedValueOnce({ teamId: null, organizationId: 'org-1' });
        const suite = await createSuite('u1', { name: 'S', projectId: 'p-org' });
        expect(suite.id).toBe('suite-new');
    });

    it('gates generation on an existing suite by the suite\'s own organization', async () => {
        suites['suite-1'] = suiteRow({ organizationId: 'org-2' });
        const err = await refused(() => generateSuiteNode('u1', 'suite-1', 'urs', {}));
        expect(err.statusCode).toBe(402);
    });
});
