import { jest, expect, it } from '@jest/globals';

/**
 * A change to a project must drop the cached lists of everyone who can see it. For each project
 * shape (personal, shared, team, organization, team inside an organization, both) with
 * organization members in every role, this evaluates projectAccessWhere itself against the
 * project for every user involved, and checks invalidateProjectMembersCaches covers each one
 * who matches. Pass: no user who can see the project is left with a stale cache.
 */

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: {} }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));
const invalidateAnalysisList = jest.fn(async () => {});
jest.unstable_mockModule('../../src/services/analysisJobState.js', () => ({ invalidateAnalysisList }));
const userCache = await import('../../src/utils/userCache.js');
jest.unstable_mockModule('../../src/utils/userCache.js', () => ({
    ...userCache,
    invalidateVersionedUserCache: jest.fn(async () => {})
}));

const { invalidateProjectMembersCaches, projectAccessWhere } = await import('../../src/utils/ownership.js');

/** Evaluates the subset of Prisma's where syntax that projectAccessWhere uses. */
function matches(obj, where) {
    return Object.entries(where).every(([key, val]) => {
        if (key === 'OR') return val.some((w) => matches(obj, w));
        const field = obj?.[key];
        if (val === null) return field == null;
        if (typeof val === 'object' && 'some' in val) return Array.isArray(field) && field.some((item) => matches(item, val.some));
        if (typeof val === 'object' && 'in' in val) return val.in.includes(field);
        if (typeof val === 'object') return field != null && matches(field, val);
        return field === val;
    });
}

const ROLES = ['OWNER', 'ADMIN', 'STANDARDS_ARCHITECT', 'APPROVER', 'MEMBER', 'AUDITOR'];
const org = (prefix) => ({
    ownerId: `${prefix}-owner`,
    members: ROLES.map((role) => ({ userId: `${prefix}-${role.toLowerCase()}`, role }))
});
const team = (prefix, organization = null) => ({
    ownerId: `${prefix}-owner`,
    members: [{ userId: `${prefix}-member` }],
    organizationId: organization ? 'org' : null,
    organization
});

const shapes = {
    'personal project': { userId: 'creator', teamId: null, organizationId: null, members: [], team: null, organization: null },
    'personal project with collaborators': { userId: 'creator', teamId: null, organizationId: null, members: [{ userId: 'collab' }], team: null, organization: null },
    'team project, no organization': { userId: 'creator', teamId: 't', organizationId: null, members: [], team: team('team'), organization: null },
    'organization project, no team': { userId: 'creator', teamId: null, organizationId: 'o', members: [{ userId: 'collab' }], team: null, organization: org('org') },
    'team project inside an organization': { userId: 'creator', teamId: 't', organizationId: null, members: [], team: team('team', org('torg')), organization: null },
    'organization project with a team in the same organization': { userId: 'creator', teamId: 't', organizationId: 'o', members: [], team: team('team', org('org')), organization: org('org') },
    'organization project with a team in another organization': { userId: 'creator', teamId: 't', organizationId: 'o', members: [], team: team('team', org('torg')), organization: org('org') }
};

const usersIn = (project) => {
    const ids = new Set([project.userId, 'outsider']);
    for (const m of project.members) ids.add(m.userId);
    for (const g of [project.team, project.organization, project.team?.organization]) {
        if (!g) continue;
        ids.add(g.ownerId);
        for (const m of g.members || []) ids.add(m.userId);
    }
    return [...ids];
};

it.each(Object.entries(shapes))('%s: everyone who can see it is invalidated', async (_name, project) => {
    invalidateAnalysisList.mockClear();
    const db = { project: { findUnique: jest.fn(async () => project) } };

    await invalidateProjectMembersCaches('p1', null, db);

    const invalidated = new Set(invalidateAnalysisList.mock.calls.map(([uid]) => uid));
    const canSee = usersIn(project).filter((uid) => matches(project, projectAccessWhere(uid)));
    expect(canSee.length).toBeGreaterThan(0);
    expect(canSee.filter((uid) => !invalidated.has(uid))).toEqual([]);
    expect(invalidated.has('outsider')).toBe(false);
});
