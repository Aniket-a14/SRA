import { jest, describe, it, expect } from '@jest/globals';

/**
 * Organization owners and members can see a project (projectAccessWhere), directly or through
 * its team, so a change to the project must drop their cached lists too, not only those of the
 * project owner, its members and its team.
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

const { invalidateProjectMembersCaches } = await import('../../src/utils/ownership.js');

const invalidated = () => invalidateAnalysisList.mock.calls.map(([uid]) => uid).sort();

describe('invalidateProjectMembersCaches', () => {
    it('includes the owner and members of the project organization and of its team organization', async () => {
        invalidateAnalysisList.mockClear();
        const db = {
            project: {
                findUnique: jest.fn(async () => ({
                    userId: 'creator',
                    members: [{ userId: 'project-member' }],
                    organization: { ownerId: 'org-owner', members: [{ userId: 'org-admin' }] },
                    team: {
                        ownerId: 'team-owner',
                        members: [{ userId: 'team-member' }],
                        organization: { ownerId: 'team-org-owner', members: [{ userId: 'team-org-auditor' }] }
                    }
                }))
            }
        };

        await invalidateProjectMembersCaches('p1', 'actor', db);

        expect(invalidated()).toEqual([
            'actor', 'creator', 'org-admin', 'org-owner', 'project-member',
            'team-member', 'team-org-auditor', 'team-org-owner', 'team-owner'
        ].sort());
    });

    it('still works for a project with no organization or team', async () => {
        invalidateAnalysisList.mockClear();
        const db = { project: { findUnique: jest.fn(async () => ({ userId: 'creator', members: [], organization: null, team: null })) } };

        await invalidateProjectMembersCaches('p1', null, db);

        expect(invalidated()).toEqual(['creator']);
    });
});
