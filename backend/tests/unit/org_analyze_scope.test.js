import { jest, describe, it, expect, beforeEach, afterEach } from '@jest/globals';

/**
 * POST /analyze in an organization: where the project lands, which format applies, who may
 * write into a suite, and which key the analysis-bound endpoints spend. ownership.js is the
 * real module, driven by a small in-memory world.
 */

const world = {};

const members = (map, userId) => (map[userId] ? [{ id: `m-${userId}`, userId, role: map[userId] }] : []);

const orgRow = (id, userId) => {
    const org = world.orgs[id];
    return org ? { id, ownerId: org.ownerId, policies: org.policies, members: members(org.members, userId) } : null;
};

const projectRow = (id, userId) => {
    const p = world.projects[id];
    if (!p) return null;
    return {
        id,
        userId: p.userId,
        teamId: p.teamId || null,
        organizationId: p.organizationId || null,
        members: members(p.members || {}, userId),
        team: p.teamId ? { ...world.teams[p.teamId], id: p.teamId, members: members(world.teams[p.teamId].members, userId) } : null,
        organization: p.organizationId ? orgRow(p.organizationId, userId) : null
    };
};

const createProject = jest.fn(async ({ data }) => ({ id: 'p-created', ...data }));
const findProject = jest.fn(async () => null);

const mockPrisma = {
    organization: {
        findFirst: jest.fn(async ({ where, include }) => orgRow(where.OR[0].id, include.members.where.userId)),
        findUnique: jest.fn(async ({ where }) => (world.orgs[where.id] ? { id: where.id, policies: world.orgs[where.id].policies } : null))
    },
    team: {
        findUnique: jest.fn(async ({ where, include }) => {
            const team = world.teams[where.id];
            if (!team) return null;
            const userId = include?.members?.where?.userId;
            return { id: where.id, ...team, members: userId ? members(team.members, userId) : [] };
        })
    },
    project: {
        findUnique: jest.fn(async ({ where, include }) => projectRow(where.id, include?.members?.where?.userId)),
        findFirst: findProject,
        create: createProject
    },
    analysisSuite: { findUnique: jest.fn(async ({ where }) => world.suites[where.id] || null) },
    analysis: {
        findUnique: jest.fn(async ({ include }) => ({
            id: 'a-1',
            userId: 'owner',
            projectId: 'p-org',
            metadata: { promptSettings: { modelName: 'm' } },
            project: projectRow('p-org', include.project.select.members.where.userId)
        }))
    },
    analysisSourceArtifact: { updateMany: jest.fn(async () => ({})) }
};

const createDraftAnalysis = jest.fn();
const addAnalysisJob = jest.fn();
const ensureProjectExists = jest.fn();
const getAnalysisById = jest.fn();
const resolveProviderForUser = jest.fn(async () => ({}));

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: mockPrisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: jest.fn(() => null) }));
jest.unstable_mockModule('../../src/services/projectService.js', () => ({ ensureProjectExists }));
jest.unstable_mockModule('../../src/services/analysisService.js', () => ({
    getUserAnalyses: jest.fn(),
    getAnalysisById,
    getAnalysisHistory: jest.fn(),
    deleteAnalysis: jest.fn(),
    createDraftAnalysis
}));
jest.unstable_mockModule('../../src/services/queueService.js', () => ({
    addAnalysisJob,
    getJobStatus: jest.fn(),
    resumeAnalysisJob: jest.fn(),
    enqueueGraphExtraction: jest.fn()
}));
jest.unstable_mockModule('../../src/services/chatService.js', () => ({ processChat: jest.fn(), processChatStream: jest.fn() }));
jest.unstable_mockModule('../../src/services/providers/providerKeyService.js', () => ({
    resolveProviderForUser,
    resolveProviderKey: jest.fn(),
    listProviderKeys: jest.fn(async () => []),
    asAiSettings: jest.fn(() => ({}))
}));
jest.unstable_mockModule('../../src/services/validationService.js', () => ({
    validateRequirements: jest.fn(),
    autoFixRequirements: jest.fn(async () => 'fixed')
}));
jest.unstable_mockModule('../../src/services/quotaService.js', () => ({ assertWithinQuota: jest.fn(async () => {}) }));
jest.unstable_mockModule('../../src/services/knowledge/reuseService.js', () => ({
    findReuseCandidate: jest.fn(async () => ({ found: false }))
}));

// The real suite service, with only the plan rule replaceable, so a refusal can be asserted.
const assertSuiteGenerationAllowed = jest.fn(async () => {});
const realSuiteService = await import('../../src/services/suiteService.js');
jest.unstable_mockModule('../../src/services/suiteService.js', () => ({ ...realSuiteService, assertSuiteGenerationAllowed }));

const { analyze, autoFixValidationIssue } = await import('../../src/controllers/analysisController.js');
const { createOrgSchema, updateOrgSchema } = await import('../../src/utils/validationSchemas.js');

const call = async (body, userId = 'member') => {
    const res = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    const next = jest.fn();
    await analyze({ body, user: { userId } }, res, next);
    return { res, error: next.mock.calls[0]?.[0] };
};

const srsData = { details: { projectName: { content: 'Ledger' }, fullDescription: { content: 'A ledger.' } } };
const draft = (extra) => ({ text: 'A ledger.', srsData, draft: true, ...extra });
const queued = (extra) => ({ text: 'A ledger.', ...extra });

const prevMockAi = process.env.MOCK_AI;

beforeEach(() => {
    jest.clearAllMocks();
    process.env.MOCK_AI = 'true';
    world.orgs = {
        'org-1': { ownerId: 'owner', policies: { defaultFormatId: 'volere' }, members: { member: 'MEMBER', auditor: 'AUDITOR' } },
        'org-2': { ownerId: 'other', policies: {}, members: { member: 'MEMBER' } }
    };
    world.teams = { 'team-1': { ownerId: 'member', organizationId: 'org-1', members: {} } };
    world.projects = {
        'p-org': { userId: 'owner', organizationId: 'org-1' },
        'p-org-b': { userId: 'owner', organizationId: 'org-1' },
        'p-org2': { userId: 'other', organizationId: 'org-2' },
        'p-mine': { userId: 'member' },
        'p-secret': { userId: 'owner', teamId: 'team-2', organizationId: 'org-1' }
    };
    world.teams['team-2'] = { ownerId: 'owner', organizationId: 'org-1', members: {} };
    world.suites = {
        's-org': { id: 's-org', organizationId: 'org-1', projectId: 'p-org', teamId: null, createdById: 'owner' },
        's-team': { id: 's-team', organizationId: 'org-1', projectId: 'p-secret', teamId: 'team-2', createdById: 'owner' },
        's-loose': { id: 's-loose', organizationId: 'org-1', projectId: null, teamId: null, createdById: 'owner' },
        's-orphan': { id: 's-orphan', organizationId: null, projectId: null, teamId: null, createdById: 'owner' }
    };
    createDraftAnalysis.mockImplementation(async (_u, _s, projectId) => ({ id: 'draft-1', projectId }));
    addAnalysisJob.mockResolvedValue({ id: 'job-1', status: 'PENDING' });
    ensureProjectExists.mockImplementation(async (_u, projectId) => projectId || 'p-personal');
    findProject.mockResolvedValue(null);
});

afterEach(() => {
    process.env.MOCK_AI = prevMockAi;
});

describe('an organization analysis without a project', () => {
    it('gets an organization project on the draft path', async () => {
        const { error } = await call(draft({ organizationId: 'org-1' }));

        expect(error).toBeUndefined();
        expect(createProject.mock.calls[0][0].data).toMatchObject({ organizationId: 'org-1', userId: 'member', name: 'Ledger' });
        expect(createDraftAnalysis.mock.calls[0][2]).toBe('p-created');
        expect(ensureProjectExists).not.toHaveBeenCalled();
    });

    it('gets an organization project on the queued path', async () => {
        await call(queued({ organizationId: 'org-1' }));

        expect(createProject.mock.calls[0][0].data).toMatchObject({ organizationId: 'org-1' });
        expect(addAnalysisJob.mock.calls[0][2]).toBe('p-created');
    });

    it('reuses a same-named organization project rather than a personal one', async () => {
        findProject.mockResolvedValue({ id: 'p-existing' });

        await call(queued({ organizationId: 'org-1' }));

        expect(findProject.mock.calls[0][0].where).toEqual({ organizationId: 'org-1', teamId: null, name: 'A ledger.' });
        expect(createProject).not.toHaveBeenCalled();
        expect(addAnalysisJob.mock.calls[0][2]).toBe('p-existing');
    });

    it('carries the organization of a team workspace into the settings', async () => {
        await call(queued({ teamId: 'team-1' }));

        expect(addAnalysisJob.mock.calls[0][3]).toMatchObject({ organizationId: 'org-1' });
    });
});

describe('policies.defaultFormatId', () => {
    it('applies when the request names no format', async () => {
        await call(queued({ organizationId: 'org-1', settings: { depth: 3 } }));

        expect(addAnalysisJob.mock.calls[0][3]).toMatchObject({ format: 'volere', depth: 3 });
    });

    it('applies when the organization is implied by the project', async () => {
        await call(draft({ projectId: 'p-org' }));

        expect(createDraftAnalysis.mock.calls[0][3]).toMatchObject({ format: 'volere' });
    });

    it('never overrides an explicit format', async () => {
        await call(queued({ organizationId: 'org-1', settings: { format: 'ieee830' } }));

        expect(addAnalysisJob.mock.calls[0][3]).toMatchObject({ format: 'ieee830' });
    });

    it('ignores a stored value that is not a known format', async () => {
        world.orgs['org-1'].policies = { defaultFormatId: 'nonsense' };

        await call(queued({ organizationId: 'org-1' }));

        expect(addAnalysisJob.mock.calls[0][3]).not.toHaveProperty('format');
    });

    it('is validated when saved, so a typo cannot be stored', () => {
        const body = (policies) => ({ params: { id: 'org-1' }, body: { policies } });
        expect(updateOrgSchema.safeParse(body({ defaultFormatId: 'nonsense' })).success).toBe(false);
        expect(updateOrgSchema.safeParse(body({ requireOrgProviderKeys: 'false' })).success).toBe(false);
        const good = updateOrgSchema.safeParse(body({ defaultFormatId: 'urs', defaultTemplateId: 'tpl-123', requireOrgProviderKeys: true, baselineRulesByCategory: {} }));
        expect(good.data.body.policies).toEqual({ defaultFormatId: 'urs', defaultTemplateId: 'tpl-123', requireOrgProviderKeys: true, baselineRulesByCategory: {} });
        const cleared = updateOrgSchema.safeParse(body({ defaultFormatId: 'ieee830', defaultTemplateId: null }));
        expect(cleared.success).toBe(true);
        expect(createOrgSchema.safeParse({ body: { name: 'Acme', policies: { requireOrgProviderKeys: 1 } } }).success).toBe(false);
    });
});

describe('writing into a suite', () => {
    it('refuses a project other than the suite\'s own', async () => {
        const { error } = await call(queued({ suiteId: 's-org', suiteSlotKey: 'urs', projectId: 'p-org-b' }));

        expect(error).toMatchObject({ statusCode: 403 });
        expect(addAnalysisJob).not.toHaveBeenCalled();
    });

    it('refuses a personal project against an organization suite', async () => {
        const { error } = await call(queued({ suiteId: 's-loose', projectId: 'p-mine' }));

        expect(error).toMatchObject({ statusCode: 403 });
    });

    it('refuses a project from another organization', async () => {
        const { error } = await call(queued({ suiteId: 's-loose', projectId: 'p-org2' }));

        expect(error).toMatchObject({ statusCode: 403 });
    });

    it('applies the paid-plan rule for suites before anything is queued, and passes the suite\'s own scope', async () => {
        assertSuiteGenerationAllowed.mockRejectedValueOnce(Object.assign(new Error('Document suites are on Pro, Team and Organization.'), { statusCode: 403, code: 'PLAN_003' }));
        const { error } = await call(queued({ suiteId: 's-org', suiteSlotKey: 'urs' }));

        expect(error).toMatchObject({ statusCode: 403, code: 'PLAN_003' });
        expect(addAnalysisJob).not.toHaveBeenCalled();
        expect(assertSuiteGenerationAllowed).toHaveBeenCalledWith('member', expect.objectContaining({ id: 's-org', organizationId: 'org-1' }));

        await call(queued({ suiteId: 's-org', suiteSlotKey: 'urs' }));
        expect(addAnalysisJob).toHaveBeenCalledTimes(1);
    });

    it('does not run the suite plan rule for an ordinary single document', async () => {
        await call(queued({}));
        expect(assertSuiteGenerationAllowed).not.toHaveBeenCalled();
    });

    it('requires access to the suite\'s project, not only organization membership', async () => {
        const { error } = await call(queued({ suiteId: 's-team', suiteSlotKey: 'urs' }));

        expect(error).toMatchObject({ statusCode: 404 });
        expect(addAnalysisJob).not.toHaveBeenCalled();
    });

    it('lands in the suite\'s project when none is named', async () => {
        await call(queued({ suiteId: 's-org', suiteSlotKey: 'urs' }));

        expect(addAnalysisJob.mock.calls[0][2]).toBe('p-org');
        expect(addAnalysisJob.mock.calls[0][3]).toMatchObject({ organizationId: 'org-1', suiteId: 's-org' });
        expect(createProject).not.toHaveBeenCalled();
    });

    it('hides a detached personal suite from everyone but its creator', async () => {
        const { error } = await call(queued({ suiteId: 's-orphan' }));

        expect(error).toMatchObject({ statusCode: 404 });
    });
});

describe('AI endpoints bound to an existing analysis', () => {
    it('resolve keys in the organization its project belongs to', async () => {
        const res = { json: jest.fn() };
        const next = jest.fn();

        await autoFixValidationIssue({ params: { id: 'a-1' }, body: { issueId: 'i-1' }, user: { userId: 'member' } }, res, next);

        expect(next).not.toHaveBeenCalled();
        expect(resolveProviderForUser).toHaveBeenCalledWith('member', { modelName: 'm', organizationId: 'org-1' });
    });
});
