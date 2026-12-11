import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import express from 'express';
import request from 'supertest';

/**
 * The shared knowledge pool: Personal and Pro finalized work may be background context for other
 * people's drafts; Team and Organization work never is. The rules that matter are the ones that
 * keep text private, so most of these assert on the SQL handed to Prisma (the filter is the fix).
 */

const mockAudit = jest.fn().mockResolvedValue(undefined);
const db = {
    user: { findUnique: jest.fn(), update: jest.fn() },
    project: { findUnique: jest.fn() },
    organization: { findFirst: jest.fn(), findUnique: jest.fn() },
    organizationMember: { findFirst: jest.fn() },
    team: { findFirst: jest.fn() },
    teamMember: { findFirst: jest.fn() }
};

jest.unstable_mockModule('../../src/config/prisma.js', () => ({ default: db }));
jest.unstable_mockModule('../../src/middleware/auditLogger.js', () => ({ auditAccountAction: mockAudit }));

const svc = await import('../../src/services/sharedKnowledgeService.js');
const { getSharedKnowledgeSettings, putSharedKnowledgeSettings } = await import('../../src/controllers/settingsController.js');
const { sharedKnowledgeSchema } = await import('../../src/utils/validationSchemas.js');
const { validate } = await import('../../src/middleware/validationMiddleware.js');

const flatten = (strings, values) => {
    let sql = '';
    const out = [];
    for (let i = 0; i < strings.length; i++) {
        sql += strings[i];
        if (i < values.length) {
            const v = values[i];
            if (v && Array.isArray(v.strings)) {
                const n = flatten(v.strings, v.values);
                sql += n.sql;
                out.push(...n.values);
            } else {
                sql += '?';
                out.push(v);
            }
        }
    }
    return { sql: sql.replace(/\s+/g, ' ').trim(), values: out };
};

const author = (over = {}) => ({ plan: 'PERSONAL', indexingProvider: null, contributeToPool: true, deletedAt: null, ...over });

beforeEach(() => {
    jest.resetAllMocks();
    mockAudit.mockResolvedValue(undefined);
    db.user.findUnique.mockResolvedValue(author());
    db.project.findUnique.mockResolvedValue({ teamId: null, organizationId: null });
    db.organization.findFirst.mockResolvedValue(null);
    db.organizationMember.findFirst.mockResolvedValue(null);
    db.team.findFirst.mockResolvedValue(null);
    db.teamMember.findFirst.mockResolvedValue(null);
    db.user.update.mockResolvedValue({});
    db.$queryRaw = jest.fn();
});

describe('decideContribution (write side)', () => {
    const decide = (over = {}) => svc.decideContribution({ authorId: 'a', actorId: 'a', projectId: 'p', ...over });

    it('shares a Personal author\'s finalized work in a personal project', async () => {
        expect(await decide()).toEqual({ shared: true, reason: null });
    });

    it('shares a Pro author who has sharing on', async () => {
        db.user.findUnique.mockResolvedValue(author({ plan: 'PRO', contributeToPool: true }));
        expect((await decide()).shared).toBe(true);
    });

    it('Pro can switch it off', async () => {
        db.user.findUnique.mockResolvedValue(author({ plan: 'PRO', contributeToPool: false }));
        expect(await decide()).toEqual({ shared: false, reason: 'opted_out' });
    });

    it('Personal cannot switch it off: the stored value is ignored', async () => {
        db.user.findUnique.mockResolvedValue(author({ plan: 'PERSONAL', contributeToPool: false }));
        expect((await decide()).shared).toBe(true);
    });

    it('never shares Team plan work', async () => {
        db.user.findUnique.mockResolvedValue(author({ plan: 'TEAM' }));
        expect(await decide()).toEqual({ shared: false, reason: 'plan' });
    });

    it.each([
        ['teamId', { teamId: 't1', organizationId: null }],
        ['organizationId', { teamId: null, organizationId: 'o1' }]
    ])('never shares a document in a project with %s', async (_n, project) => {
        db.project.findUnique.mockResolvedValue(project);
        expect(await decide()).toEqual({ shared: false, reason: 'workspace_project' });
    });

    it('does not share when someone other than the author finalizes', async () => {
        expect(await decide({ actorId: 'someone-else' })).toEqual({ shared: false, reason: 'not_author' });
    });

    it('does not share when the author uses their own indexing key', async () => {
        db.user.findUnique.mockResolvedValue(author({ indexingProvider: 'GEMINI' }));
        expect(await decide()).toEqual({ shared: false, reason: 'own_key_indexing' });
    });

    it.each([
        ['an organization member', () => db.organizationMember.findFirst.mockResolvedValue({ id: 1 })],
        ['an organization owner', () => db.organization.findFirst.mockResolvedValue({ id: 1 })],
        ['a team member', () => db.teamMember.findFirst.mockResolvedValue({ id: 1 })],
        ['a team owner', () => db.team.findFirst.mockResolvedValue({ id: 1 })]
    ])('does not share when the author is %s', async (_n, arrange) => {
        arrange();
        expect(await decide()).toEqual({ shared: false, reason: 'workspace' });
    });

    it('does not share for a deleted account or a missing project', async () => {
        db.user.findUnique.mockResolvedValue(author({ deletedAt: new Date() }));
        expect((await decide()).shared).toBe(false);
        db.user.findUnique.mockResolvedValue(author());
        db.project.findUnique.mockResolvedValue(null);
        expect((await decide()).shared).toBe(false);
    });

    it('fails closed when a lookup throws', async () => {
        db.user.findUnique.mockRejectedValue(new Error('db down'));
        expect(await decide()).toEqual({ shared: false, reason: 'lookup_failed' });
    });

    it('shares an unattached document (no project) for a Personal author', async () => {
        expect((await decide({ projectId: null })).shared).toBe(true);
        expect(db.project.findUnique).not.toHaveBeenCalled();
    });
});

describe('canReadSharedPool (read gate)', () => {
    it('is on by default', async () => {
        db.user.findUnique.mockResolvedValue({ usePool: true });
        expect(await svc.canReadSharedPool('u')).toBe(true);
    });

    it('is off when the reader turned it off', async () => {
        db.user.findUnique.mockResolvedValue({ usePool: false });
        expect(await svc.canReadSharedPool('u')).toBe(false);
    });

    it('follows the organization policy when working inside one', async () => {
        db.user.findUnique.mockResolvedValue({ usePool: true });
        db.organization.findUnique.mockResolvedValue({ policies: { allowSharedKnowledge: false } });
        expect(await svc.canReadSharedPool('u', 'o1')).toBe(false);
        db.organization.findUnique.mockResolvedValue({ policies: {} });
        expect(await svc.canReadSharedPool('u', 'o1')).toBe(true);
        db.organization.findUnique.mockResolvedValue(null);
        expect(await svc.canReadSharedPool('u', 'o1')).toBe(false);
    });

    it('fails closed on errors and on a client without user lookups', async () => {
        db.user.findUnique.mockRejectedValue(new Error('x'));
        expect(await svc.canReadSharedPool('u')).toBe(false);
        expect(await svc.canReadSharedPool('u', null, { db: {} })).toBe(false);
        expect(await svc.canReadSharedPool(null)).toBe(false);
    });
});

describe('sharedPoolSql (read side)', () => {
    const { sql, values } = flatten(...(() => { const q = svc.sharedPoolSql('reader-1'); return [q.strings, q.values]; })());

    it('requires the chunk to be flagged and excludes the reader\'s own rows', () => {
        expect(sql).toContain('kc."sharedPool" = true');
        expect(sql).toContain('kc."userId" IS DISTINCT FROM ?');
        expect(values).toContain('reader-1');
    });

    it('re-checks the author now: not deleted, plan, sharing, own-key indexing, workspaces', () => {
        expect(sql).toContain('pu."deletedAt" IS NULL');
        expect(sql).toContain("(pu.plan::text = 'PERSONAL' OR pu.\"contributeToPool\" = true)");
        expect(sql).toContain('pu."indexingProvider" IS NULL');
        expect(sql).toMatch(/pu\.plan::text IN \(\?,\?\)/);
        expect(values).toEqual(expect.arrayContaining(['PERSONAL', 'PRO']));
        expect(values).not.toContain('TEAM');
        for (const t of ['organization_members', 'organizations', 'team_members', 'teams']) {
            expect(sql).toContain(`NOT EXISTS (SELECT 1 FROM "${t}"`);
        }
    });

    it('requires the document to sit outside any team or organization project', () => {
        expect(sql).toContain('sp."teamId" IS NULL AND sp."organizationId" IS NULL');
    });
});

describe('countStillPooled (resume check)', () => {
    it('counts only the chunks the pool predicate still returns, for this reader', async () => {
        db.$queryRaw.mockResolvedValue([{ id: 'c1' }]);
        expect(await svc.countStillPooled(['c1', 'c2'], 'reader')).toBe(1);
        const [strings, ...vals] = db.$queryRaw.mock.calls[0];
        const { sql, values } = flatten(strings, vals);
        expect(sql).toContain('kc."sharedPool" = true');
        expect(sql).toContain('kc."isActive" = true');
        expect(values).toEqual(expect.arrayContaining(['c1', 'c2', 'reader']));
    });

    it('is zero for no ids without querying, and zero when the query fails (fail closed)', async () => {
        expect(await svc.countStillPooled([], 'reader')).toBe(0);
        expect(db.$queryRaw).not.toHaveBeenCalled();
        db.$queryRaw.mockRejectedValue(new Error('db'));
        expect(await svc.countStillPooled(['c1'], 'reader')).toBe(0);
    });
});

describe('settings', () => {
    it('reports Personal as locked on and Pro as switchable', async () => {
        db.user.findUnique.mockResolvedValue({ plan: 'PERSONAL', indexingProvider: null, contributeToPool: false, usePool: true });
        expect(await svc.getSharedKnowledge('u')).toEqual({ contribute: true, contributeLocked: true, use: true, contributeBlockedBy: null });
        db.user.findUnique.mockResolvedValue({ plan: 'PRO', indexingProvider: null, contributeToPool: false, usePool: true });
        expect(await svc.getSharedKnowledge('u')).toMatchObject({ contribute: false, contributeLocked: false });
    });

    it('says why sharing has no effect (Team plan, workspace member, own key)', async () => {
        db.user.findUnique.mockResolvedValue({ plan: 'TEAM', indexingProvider: null, contributeToPool: true, usePool: true });
        expect((await svc.getSharedKnowledge('u')).contributeBlockedBy).toBe('plan');
        db.user.findUnique.mockResolvedValue({ plan: 'PRO', indexingProvider: null, contributeToPool: true, usePool: true });
        db.teamMember.findFirst.mockResolvedValue({ id: 1 });
        expect((await svc.getSharedKnowledge('u')).contributeBlockedBy).toBe('workspace');
        db.teamMember.findFirst.mockResolvedValue(null);
        db.user.findUnique.mockResolvedValue({ plan: 'PRO', indexingProvider: 'GEMINI', contributeToPool: true, usePool: true });
        expect((await svc.getSharedKnowledge('u')).contributeBlockedBy).toBe('own_key_indexing');
    });

    it('Pro turns sharing off: updates the row and audits the change', async () => {
        db.user.findUnique
            .mockResolvedValueOnce({ plan: 'PRO', contributeToPool: true, usePool: true })
            .mockResolvedValueOnce({ plan: 'PRO', indexingProvider: null, contributeToPool: false, usePool: true });
        const out = await svc.setSharedKnowledge('u', { contribute: false });
        expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'u' }, data: { contributeToPool: false } });
        expect(mockAudit).toHaveBeenCalledWith('u', 'SHARED_KNOWLEDGE_CHANGED', expect.objectContaining({
            contribute: { from: true, to: false }
        }));
        expect(out.contribute).toBe(false);
    });

    it('refuses to turn sharing off for Personal, and writes nothing', async () => {
        db.user.findUnique.mockResolvedValue({ plan: 'PERSONAL', contributeToPool: true, usePool: true });
        await expect(svc.setSharedKnowledge('u', { contribute: false })).rejects.toMatchObject({ statusCode: 403, code: 'PLAN_REQUIRED' });
        expect(db.user.update).not.toHaveBeenCalled();
    });

    it('Personal can still turn reading off', async () => {
        db.user.findUnique
            .mockResolvedValueOnce({ plan: 'PERSONAL', contributeToPool: true, usePool: true })
            .mockResolvedValueOnce({ plan: 'PERSONAL', indexingProvider: null, contributeToPool: true, usePool: false });
        await svc.setSharedKnowledge('u', { use: false });
        expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'u' }, data: { usePool: false } });
    });

    it('writes and audits nothing when nothing changes', async () => {
        db.user.findUnique.mockResolvedValue({ plan: 'PRO', indexingProvider: null, contributeToPool: true, usePool: true });
        await svc.setSharedKnowledge('u', { contribute: true, use: true });
        expect(db.user.update).not.toHaveBeenCalled();
        expect(mockAudit).not.toHaveBeenCalled();
    });

    it('404s for a missing account', async () => {
        db.user.findUnique.mockResolvedValue(null);
        await expect(svc.setSharedKnowledge('u', { use: true })).rejects.toMatchObject({ statusCode: 404 });
        await expect(svc.getSharedKnowledge('u')).rejects.toMatchObject({ statusCode: 404 });
    });
});

describe('HTTP', () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { userId: 'u' }; next(); });
    app.get('/s', getSharedKnowledgeSettings);
    app.put('/s', validate(sharedKnowledgeSchema), putSharedKnowledgeSettings);
    app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ code: err.code }));

    it('rejects an empty body and non-boolean values before touching the database', async () => {
        expect((await request(app).put('/s').send({})).status).toBe(400);
        expect((await request(app).put('/s').send({ contribute: 'yes' })).status).toBe(400);
        expect(db.user.update).not.toHaveBeenCalled();
    });

    it('returns 403 PLAN_REQUIRED when Personal tries to stop sharing', async () => {
        db.user.findUnique.mockResolvedValue({ plan: 'PERSONAL', contributeToPool: true, usePool: true });
        const res = await request(app).put('/s').send({ contribute: false });
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('PLAN_REQUIRED');
    });

    it('GET returns the state', async () => {
        db.user.findUnique.mockResolvedValue({ plan: 'PRO', indexingProvider: null, contributeToPool: true, usePool: true });
        const res = await request(app).get('/s');
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ contribute: true, contributeLocked: false, use: true });
    });
});
