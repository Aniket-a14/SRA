import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { createFakeOrgDb, seedAcme } from '../setup/fakeOrgDb.js';

const db = createFakeOrgDb();
jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: db.prisma }));
jest.unstable_mockModule('../../src/config/redis.js', () => ({ getRedisClient: () => null }));

const {
    projectAccessWhere,
    teamAccessWhere,
    analysisVisibilitySql,
    evaluateProjectAccess,
    resolveTeamAccess,
    computeOrgCapabilities
} = await import('../../src/utils/ownership.js');
const {
    listOrgProjects,
    listOrgDocuments,
    listOrgAuditLogs,
    listOrganizations,
    getOrganization
} = await import('../../src/services/orgService.js');

const evaluatorSees = (projectId, userId) => {
    const shape = {
        include: {
            members: { where: { userId } },
            team: { include: { members: true, organization: { include: { members: true } } } },
            organization: { include: { members: true } }
        }
    };
    return Boolean(evaluateProjectAccess(db.hydrate('project', db.get('project', projectId), shape), userId));
};

let users;
beforeEach(() => {
    users = seedAcme(db);
});

describe('list and search filters agree with the access evaluator', () => {
    it('projectAccessWhere matches exactly the projects evaluateProjectAccess grants, for every role and shape', () => {
        const disagreements = [];
        for (const userId of users) {
            for (const project of db.rows.project) {
                const listed = db.matches('project', project, projectAccessWhere(userId));
                const granted = evaluatorSees(project.id, userId);
                if (listed !== granted) disagreements.push(`${userId} ${project.id}: listed=${listed} granted=${granted}`);
            }
        }
        expect(disagreements).toEqual([]);
    });

    it('hides team projects from an org MEMBER who is not on the team', () => {
        for (const id of ['orgTeamOwned', 'teamLinked']) {
            expect(db.matches('project', db.get('project', id), projectAccessWhere('member'))).toBe(false);
            expect(db.matches('project', db.get('project', id), projectAccessWhere('auditor'))).toBe(true);
            expect(db.matches('project', db.get('project', id), projectAccessWhere('teammate'))).toBe(true);
        }
    });

    it('teamAccessWhere matches exactly the teams resolveTeamAccess grants', async () => {
        const disagreements = [];
        for (const userId of users) {
            for (const team of db.rows.team) {
                const listed = db.matches('team', team, teamAccessWhere(userId));
                const granted = Boolean(await resolveTeamAccess(team.id, userId));
                if (listed !== granted) disagreements.push(`${userId} ${team.id}: listed=${listed} granted=${granted}`);
            }
        }
        expect(disagreements).toEqual([]);
    });

    it('raw SQL predicate restricts the org-wide branch for roles without team oversight', () => {
        const query = analysisVisibilitySql('member');
        const sql = query.sql.replace(/\s+/g, ' ');
        expect(sql).toMatch(/om\.role::text IN \(\?(?:,\?)*\) OR op\."teamId" IS NULL/);
        expect(query.values).toContain('AUDITOR');
        expect(query.values).not.toContain('MEMBER');
    });

    it('listOrgProjects and listOrgDocuments return only what the caller may open', async () => {
        const memberProjects = (await listOrgProjects('member', 'org')).map((p) => p.id).sort();
        expect(memberProjects).toEqual(['orgRoot', 'stale']);
        const memberDocs = (await listOrgDocuments('member', 'org')).map((d) => d.id).sort();
        expect(memberDocs).toEqual(['doc-orgRoot', 'doc-stale']);

        const auditorDocs = (await listOrgDocuments('auditor', 'org')).map((d) => d.id).sort();
        expect(auditorDocs).toEqual(['doc-orgRoot', 'doc-orgTeamOwned', 'doc-stale', 'doc-teamLinked']);
    });

    it('keeps the org audit log, which names team projects and invitee emails, away from plain MEMBERs', async () => {
        db.seed('auditLog', { organizationId: 'org', action: 'ORG_PROJECT_CREATED', metadata: { name: 'Org Team Owned' } });
        expect(computeOrgCapabilities('MEMBER').canViewAuditLogs).toBe(false);
        await expect(listOrgAuditLogs('member', 'org')).rejects.toMatchObject({ statusCode: 403 });
        await expect(listOrgAuditLogs('auditor', 'org')).resolves.toHaveLength(1);
    });
});

describe('organization document counts', () => {
    it('listOrganizations returns _count.analyses scoped to the caller', async () => {
        const [forAuditor] = await listOrganizations('auditor');
        const [forMember] = await listOrganizations('member');
        expect(forAuditor._count.analyses).toBe(4);
        expect(forMember._count.analyses).toBe(2);
    });

    it('getOrganization counts the same documents the list shows', async () => {
        const org = await getOrganization('member', 'org');
        expect(org._count.analyses).toBe(2);
    });
});
